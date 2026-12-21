// Withdrawal requests. @galleryzone/db's requestWithdrawal/approveWithdrawal/
// rejectWithdrawal do the real work (real ledger-balance check, real
// payout postings) — verified directly in withdrawals.check.ts against
// real Postgres.

import { Body, ConflictException, Controller, Inject, Logger, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { z } from "zod";
import {
  Collections,
  requestWithdrawal,
  approveWithdrawal,
  attachPayoutId,
  cacheRazorpayxIds,
  getBankDetailsForPayout,
  markWithdrawalFailed,
  markWithdrawalProcessing,
  rejectWithdrawal,
  retryFailedWithdrawal,
  withdrawalAccountType,
  FirestoreRateConfigStore,
  WithdrawalError,
  type Db,
  type WithdrawalRequestDoc,
} from "@galleryzone/db";
import { IllegalTransitionError } from "@galleryzone/domain";
import { loadActiveRates } from "@galleryzone/config";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import { RazorpayX } from "./payments/razorpayx.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const requestSchema = z.object({ amountPaise: z.number().int().positive() }).strict();
type RequestBody = z.infer<typeof requestSchema>;

// These errors are the two an artist actually hits — below the minimum, and
// more than the balance — and both used to fall through the filter as a 500,
// so the form showed a generic failure instead of the reason.
function rethrow(error: unknown): never {
  if (error instanceof WithdrawalError) {
    if (error.message.startsWith("No withdrawal request")) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "withdrawal_rejected" });
  }
  if (error instanceof IllegalTransitionError) {
    throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "illegal_transition" });
  }
  throw error;
}

@Controller("v1/artist/withdrawals")
export class WithdrawalsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  @Roles("artist")
  @Post()
  async request(@Req() req: AuthenticatedRequest, @Body(new ZodValidationPipe(requestSchema)) body: RequestBody) {
    const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
    let result: { withdrawalId: string };
    try {
      result = await requestWithdrawal({ db: this.db, userId: req.authUser.uid, accountType: "artist_payable", amountPaise: body.amountPaise, rates });
    } catch (error) {
      rethrow(error);
    }
    void this.emails.withdrawalRequested({ withdrawalId: result.withdrawalId, userId: req.authUser.uid, amountPaise: body.amountPaise }).catch(this.emails.swallow("withdrawal mail"));
    return result;
  }
}

@Controller("v1/admin/withdrawals")
export class AdminWithdrawalsController {
  private readonly logger = new Logger(AdminWithdrawalsController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
    private readonly razorpayx: RazorpayX,
  ) {}

  @Roles("admin")
  @Post(":id/approve")
  async approve(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    // Read the accountType off the request itself so the admin console
    // doesn't have to carry it. Supports both marketplace artist payouts
    // (artist_payable, the only variant pre-18 Dec 2026) and Oeuvre
    // resale royalties (oeuvre_artist_payable) through the same URL.
    const accountType = await withdrawalAccountType(this.db, id);
    if (!accountType) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    const request = await this.withdrawalOf(id);
    if (!request) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }

    // Oeuvre payouts go through RazorpayX when it's configured. The
    // marketplace artist payouts stay on the existing manual path (admin
    // transfers money from the dashboard) — that migration is a separate
    // decision and not blocking anything today.
    const useAutomation = accountType === "oeuvre_artist_payable" && this.razorpayx.enabled;
    if (useAutomation) {
      return this.approveAutomated(id, accountType, request, req.authUser.uid);
    }
    return this.approveManual(id, accountType, request, req.authUser.uid);
  }

  /**
   * Legacy / marketplace path: ledger discharged + row flipped to
   * "completed" in one transaction. Admin does the bank transfer out of
   * band. Also the fallback when RazorpayX credentials aren't set — a
   * missing env should degrade gracefully, not block payouts.
   */
  private async approveManual(
    id: string,
    accountType: Awaited<ReturnType<typeof withdrawalAccountType>> & {},
    request: WithdrawalRequestDoc,
    adminId: string,
  ) {
    let result: { transactionId: string };
    try {
      result = await approveWithdrawal(this.db, id, accountType, adminId);
    } catch (error) {
      rethrow(error);
    }
    this.sendApprovalEmail(id, accountType, request, /*approved*/ true, /*utr*/ null);
    return result;
  }

  /**
   * Automated path: ledger discharged + row moved to "processing", THEN
   * RazorpayX is called OUTSIDE the transaction. Failure modes:
   *   - RazorpayX returns the payout → write providerPayoutId. Webhook
   *     drives the row to completed/failed later. "Processed" email with
   *     UTR fires from the webhook.
   *   - RazorpayX refuses (insufficient balance / invalid fund account /
   *     network error) → markWithdrawalFailed reverses the ledger.
   *     Admin sees the failure reason in /admin/oeuvre/withdrawals and
   *     can retry after fixing the fund account.
   *
   * Idempotency: both markWithdrawalProcessing (postLedgerEntriesInTx
   * keyed by withdrawalId) and createPayout (X-Payout-Idempotency keyed
   * by withdrawalId) are safe to re-run, so a double-click on Approve
   * just returns the original result.
   */
  private async approveAutomated(
    id: string,
    accountType: "oeuvre_artist_payable",
    request: WithdrawalRequestDoc,
    adminId: string,
  ) {
    const bank = await getBankDetailsForPayout(this.db, request.userId);
    if (!bank) {
      throw new ConflictException({
        type: "about:blank",
        title: "The user hasn't completed their bank account — can't send a payout.",
        status: 409,
        code: "bank_missing",
      });
    }
    const user = (await this.db.collection(Collections.users).doc(request.userId).get()).data() as { name: string; email: string; phone?: string } | undefined;

    // Step 1: discharge the ledger + move to "processing" transactionally.
    let moved: { transactionId: string; userId: string; amountPaise: number };
    try {
      moved = await markWithdrawalProcessing(this.db, id, accountType, adminId);
    } catch (error) {
      rethrow(error);
    }

    // Step 2: RazorpayX contact + fund account (idempotent, cached on
    // the profile). Any failure here reverses the ledger via
    // markWithdrawalFailed — otherwise we'd leave a row stuck in
    // processing with no payout id to recover with.
    try {
      const contact = bank.razorpayxContactId
        ? { id: bank.razorpayxContactId }
        : await this.razorpayx.upsertContact({
            userId: moved.userId,
            name: bank.holderName,
            email: user?.email ?? null,
            phone: user?.phone ?? null,
          });
      const fundAccount = bank.razorpayxFundAccountId
        ? { id: bank.razorpayxFundAccountId }
        : await this.razorpayx.createFundAccount({
            contactId: contact.id,
            accountHolderName: bank.holderName,
            accountNumber: bank.accountNumber,
            ifsc: bank.ifsc,
          });
      if (!bank.razorpayxContactId || !bank.razorpayxFundAccountId) {
        await cacheRazorpayxIds(this.db, moved.userId, {
          contactId: contact.id,
          fundAccountId: fundAccount.id,
        });
      }

      // Step 3: the payout itself.
      const payout = await this.razorpayx.createPayout({
        fundAccountId: fundAccount.id,
        amountPaise: moved.amountPaise,
        withdrawalId: id,
        purpose: "payout",
        narration: "GZ Oeuvre royalty",
      });

      await attachPayoutId(this.db, id, {
        providerPayoutId: payout.id,
        providerContactId: contact.id,
        providerFundAccountId: fundAccount.id,
      });

      return { transactionId: moved.transactionId, providerPayoutId: payout.id, status: payout.status };
    } catch (error) {
      // Reverse the ledger — put the money back in the user's payable
      // account so a retry has the balance to draw from. The admin UI
      // will show status: failed with the reason.
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`RazorpayX payout failed for withdrawal ${id}: ${reason}`);
      try {
        await markWithdrawalFailed(this.db, id, reason);
      } catch (reversalError) {
        // A reversal failure is a page-the-humans event — the row is
        // stuck "processing" with no money moved. Logged here; admin
        // UI's "stale processing" row flags it.
        this.logger.error(`CRITICAL: ledger reversal ALSO failed for ${id}: ${reversalError}`);
      }
      this.sendApprovalEmail(id, accountType, request, /*approved*/ false, /*utr*/ null);
      throw new ConflictException({
        type: "about:blank",
        title: `Automated payout refused by RazorpayX: ${reason}`,
        status: 409,
        code: "payout_failed",
      });
    }
  }

  private sendApprovalEmail(
    withdrawalId: string,
    accountType: Awaited<ReturnType<typeof withdrawalAccountType>>,
    request: WithdrawalRequestDoc,
    approved: boolean,
    _utr: string | null,
  ) {
    if (accountType === "oeuvre_artist_payable") {
      void this.emails
        .oeuvreWithdrawalDecided({ withdrawalId, userId: request.userId, amountPaise: request.amountPaise, approved })
        .catch(this.emails.swallow("oeuvre withdrawal mail"));
    } else {
      void this.emails
        .withdrawalDecided({ withdrawalId, userId: request.userId, amountPaise: request.amountPaise, approved })
        .catch(this.emails.swallow("withdrawal mail"));
    }
  }

  @Roles("admin")
  @Post(":id/reject")
  async reject(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    const accountType = await withdrawalAccountType(this.db, id);
    const request = await this.withdrawalOf(id);
    try {
      await rejectWithdrawal(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
    if (request) {
      if (accountType === "oeuvre_artist_payable") {
        void this.emails
          .oeuvreWithdrawalDecided({ withdrawalId: id, userId: request.userId, amountPaise: request.amountPaise, approved: false })
          .catch(this.emails.swallow("oeuvre withdrawal mail"));
      } else {
        void this.emails
          .withdrawalDecided({ withdrawalId: id, userId: request.userId, amountPaise: request.amountPaise, approved: false })
          .catch(this.emails.swallow("withdrawal mail"));
      }
    }
    return { status: "rejected" };
  }

  /**
   * Move a failed automated payout back to pending so Approve can
   * re-trigger RazorpayX against the (presumably-fixed) fund account.
   * Does NOT touch the ledger — markWithdrawalFailed already reversed
   * the discharge, so the balance is intact and the retry draws from
   * the real available amount.
   */
  @Roles("admin")
  @Post(":id/retry")
  async retry(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    try {
      await retryFailedWithdrawal(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
    return { status: "pending" };
  }

  private async withdrawalOf(id: string): Promise<WithdrawalRequestDoc | null> {
    const snap = await this.db.collection(Collections.withdrawalRequests).doc(id).get();
    return (snap.data() as WithdrawalRequestDoc | undefined) ?? null;
  }
}
