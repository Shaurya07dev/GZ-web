// RazorpayX webhook — dedicated endpoint, separate signing secret, separate
// event shapes from the regular Razorpay (collection) webhook. Tells us when
// an in-flight payout processes, reverses, or fails so the admin UI reflects
// the real-world state without anyone having to click refresh.
//
// Idempotent on every path: markWithdrawalProcessed / markWithdrawalFailed
// no-op on a row that's already at the target state, so a RazorpayX retry
// doesn't double-settle.

import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { SkipThrottle, ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";
import { Collections, findWithdrawalByPayoutId, markWithdrawalFailed, markWithdrawalProcessed, type Db } from "@galleryzone/db";
import { Public } from "../auth/roles.decorator.ts";
import { DB } from "../db.module.ts";
import { Emails } from "../mail/emails.ts";
import { RazorpayX } from "./razorpayx.ts";
import { classifyWebhook, invalidSignature } from "./webhook-signature.ts";

/** Subset of RazorpayX's webhook payload we actually inspect. */
interface RazorpayxWebhookEvent {
  /**
   * The event name — RazorpayX sends e.g. "payout.processed",
   * "payout.failed", "payout.reversed", "payout.rejected",
   * "payout.updated", "payout.pending", "payout.queued".
   */
  event?: string;
  payload?: {
    payout?: {
      entity?: {
        id?: string;
        status?: string;
        utr?: string | null;
        failure_reason?: string | null;
        reference_id?: string | null;
      };
    };
  };
}

@UseGuards(ThrottlerGuard)
@Controller("v1")
export class RazorpayxWebhookController {
  private readonly logger = new Logger(RazorpayxWebhookController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly razorpayx: RazorpayX,
    private readonly emails: Emails,
  ) {}

  @Public()
  @SkipThrottle()
  @Post("payments/razorpayx/webhook")
  @HttpCode(200)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers("x-razorpay-signature") signature: string | undefined,
  ): Promise<{ received: true; matched: boolean }> {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const check = classifyWebhook({
      source: "razorpayx",
      rawBody: raw,
      timestamp: undefined,
      signature,
      verify: (b, _t, s) => this.razorpayx.verifyWebhookSignature(b, s),
    });
    // Probe (unsigned health check) — acknowledge without reading the body.
    if (check === "probe") return { received: true, matched: false };
    // Wrong signature — refuse. Never read the body.
    if (check === "rejected") throw invalidSignature();

    const event = req.body as RazorpayxWebhookEvent;
    const payout = event.payload?.payout?.entity;
    const payoutId = payout?.id;
    if (!payoutId) {
      this.logger.warn(`RazorpayX webhook with no payout.id: event=${event.event}`);
      return { received: true, matched: false };
    }

    const match = await findWithdrawalByPayoutId(this.db, payoutId);
    if (!match) {
      // The reference_id we sent on create is always "gz-withdrawal-<id>",
      // so fall back to that pattern if the providerPayoutId index hasn't
      // caught up yet (webhook racing with attachPayoutId's write).
      const ref = payout.reference_id ?? "";
      const inferred = ref.startsWith("gz-withdrawal-") ? ref.replace("gz-withdrawal-", "") : null;
      if (!inferred) {
        this.logger.warn(`RazorpayX payout ${payoutId} has no matching withdrawal`);
        return { received: true, matched: false };
      }
      return this.dispatch(inferred, payout, event.event);
    }
    return this.dispatch(match.id, payout, event.event);
  }

  private async dispatch(
    withdrawalId: string,
    payout: NonNullable<NonNullable<RazorpayxWebhookEvent["payload"]>["payout"]>["entity"] & {},
    eventName: string | undefined,
  ): Promise<{ received: true; matched: boolean }> {
    const status = payout.status ?? "";
    // Status is the authoritative signal; the event name is for logging.
    try {
      if (status === "processed") {
        const utr = payout.utr ?? "";
        if (!utr) {
          this.logger.warn(`RazorpayX processed webhook for ${withdrawalId} with no UTR; recording empty`);
        }
        await markWithdrawalProcessed(this.db, withdrawalId, utr);
        await this.sendCompletionEmail(withdrawalId, utr);
        return { received: true, matched: true };
      }
      if (status === "reversed" || status === "failed" || status === "rejected" || status === "cancelled") {
        const reason =
          payout.failure_reason?.trim() || `RazorpayX reported status: ${status}`;
        await markWithdrawalFailed(this.db, withdrawalId, reason);
        await this.sendFailureEmail(withdrawalId, reason);
        return { received: true, matched: true };
      }
      // Transit states (queued/pending/processing/scheduled): ignore.
      // Row is already "processing"; the terminal event will drive it.
      this.logger.log(`RazorpayX ${eventName ?? status} transit event for ${withdrawalId} — noop`);
      return { received: true, matched: true };
    } catch (error) {
      this.logger.error(`RazorpayX dispatch failed for ${withdrawalId}: ${error}`);
      // Returning 500 would trigger a RazorpayX retry; we WANT that for
      // transient errors. Idempotency in the mark* functions means the
      // replay is safe.
      throw error instanceof BadRequestException ? error : new BadRequestException("Webhook processing failed");
    }
  }

  private async sendCompletionEmail(withdrawalId: string, utr: string): Promise<void> {
    const snap = await this.db.collection(Collections.withdrawalRequests).doc(withdrawalId).get();
    const doc = snap.data() as import("@galleryzone/db").WithdrawalRequestDoc | undefined;
    if (!doc) return;
    const accountType = (doc.accountType ?? "artist_payable") as import("@galleryzone/db").WithdrawalRequestDoc["accountType"];
    try {
      if (accountType === "oeuvre_artist_payable") {
        await this.emails.oeuvreWithdrawalPaid({
          withdrawalId,
          userId: doc.userId,
          amountPaise: doc.amountPaise,
          utr,
        });
      } else {
        // Other account types aren't on the automated path today;
        // when they move, mirror the oeuvre path here.
      }
    } catch (error) {
      this.logger.error(`Could not send payout completion email for ${withdrawalId}: ${error}`);
    }
  }

  private async sendFailureEmail(withdrawalId: string, reason: string): Promise<void> {
    const snap = await this.db.collection(Collections.withdrawalRequests).doc(withdrawalId).get();
    const doc = snap.data() as import("@galleryzone/db").WithdrawalRequestDoc | undefined;
    if (!doc) return;
    const accountType = (doc.accountType ?? "artist_payable") as import("@galleryzone/db").WithdrawalRequestDoc["accountType"];
    try {
      if (accountType === "oeuvre_artist_payable") {
        await this.emails.oeuvreWithdrawalFailed({
          withdrawalId,
          userId: doc.userId,
          amountPaise: doc.amountPaise,
          reason,
        });
      }
    } catch (error) {
      this.logger.error(`Could not send payout failure email for ${withdrawalId}: ${error}`);
    }
  }
}
