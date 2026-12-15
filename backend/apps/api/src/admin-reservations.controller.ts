// Admin console for aggregator reservations.
//
// Replaces the "admin has zero information regarding artwork reservation,
// amount booked, delivery being charged on admin portal, how much amount
// moved the escrow" client-flagged gap (28 Nov 2026). Shows every active
// reservation in one view with the full money flow visible.
//
// Routes:
//   GET  /v1/admin/reservations                     — table of active reservations
//   POST /v1/admin/reservations/:id/force-return    — unwind a reservation
//                                                     the piece never moved on
//   POST /v1/admin/reservations/:id/retry-pickup    — ask Shiprocket to
//                                                     re-dispatch a courier
//                                                     for the inbound leg

import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import {
  AggregatorReadError,
  Collections,
  HoldingLifecycleError,
  returnHolding,
  type AggregatorHoldingDoc,
  type ArtworkDoc,
  type Db,
  type ReservationIntentDoc,
  type UserDoc,
} from "@galleryzone/db";
import { IllegalTransitionError, type HoldingStatus } from "@galleryzone/domain";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { Emails } from "./mail/emails.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";
import { retryShiprocketPickup } from "./shiprocket.ts";

const HOLDING_STATUSES: readonly HoldingStatus[] = [
  "reserved",
  "sold_pending_settlement",
  "returned",
];
function isHoldingStatus(s: string): s is HoldingStatus {
  return (HOLDING_STATUSES as readonly string[]).includes(s);
}

export interface AdminReservationRow {
  holdingId: string;
  aggregatorId: string;
  aggregatorName: string;
  artistName: string;
  artworkId: string;
  artworkTitle: string;
  status: AggregatorHoldingDoc["status"];
  cycleMonth: number;
  advancePaise: number;
  deliveryDepositPaise: number;
  displayPricePaise: number;
  /** Total money sitting in escrow against this reservation. */
  escrowedPaise: number;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  assignedAt: string;
  expiresAt: string;
  daysLeft: number;
  /** Whether the inbound shipment has a stored Shiprocket shipment id —
   *  controls whether the admin "Retry Pickup" button is active for
   *  this row. Legacy holdings booked before 15 Dec 2026 have null
   *  here and need the Shiprocket-ticket route for re-pickup. */
  canRetryInboundPickup: boolean;
  inboundShiprocketStage: string | null;
}

const forceReturnBodySchema = z
  .object({
    // What drove the admin to unwind this. Shown in audit and later in
    // the aggregator-facing email — must be non-empty so the record
    // explains itself months later without digging through Slack.
    reason: z.string().trim().min(5).max(500),
  })
  .strict();
type ForceReturnBody = z.infer<typeof forceReturnBodySchema>;

const retryPickupBodySchema = z
  .object({
    // Which leg to retry. Defaults to "inbound".
    leg: z.enum(["inbound", "return"]).optional(),
  })
  .strict();
type RetryPickupBody = z.infer<typeof retryPickupBodySchema>;

@Controller("v1/admin/reservations")
export class AdminReservationsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  @Roles("admin")
  @Get()
  async list(@Query("status") statusParam?: string): Promise<{ rows: AdminReservationRow[] }> {
    // Default: active reservations (reserved + sold_pending_settlement).
    // Pass ?status=returned to see cancelled / returned history — admin
    // needs this to pull a challan for a reservation that was refunded
    // and shipped back (a cancelled aggregator leg still has a stamped
    // Rule 55 challan the courier needs on the return trip).
    // ?status=all shows everything.
    const requested =
      statusParam === "all"
        ? HOLDING_STATUSES
        : statusParam && isHoldingStatus(statusParam)
          ? [statusParam]
          : (["reserved", "sold_pending_settlement"] as const);

    const holdingsSnap = await this.db
      .collection(Collections.aggregatorHoldings)
      .where("status", "in", requested as HoldingStatus[])
      .get();
    if (holdingsSnap.empty) return { rows: [] };

    // Batch-fetch the related docs. Admin page typically shows ≤ a few
    // dozen rows at a time; individual reads are fine at that scale.
    const rows = await Promise.all(
      holdingsSnap.docs.map(async (hDoc) => {
        const holding = hDoc.data() as AggregatorHoldingDoc;
        const [artworkSnap, aggregatorSnap, intentSnap] = await Promise.all([
          this.db.collection(Collections.artworks).doc(holding.artworkId).get(),
          this.db.collection(Collections.users).doc(holding.aggregatorId).get(),
          this.db
            .collection(Collections.reservationIntents)
            .where("holdingId", "==", hDoc.id)
            .limit(1)
            .get(),
        ]);
        const artwork = artworkSnap.data() as ArtworkDoc | undefined;
        const aggregator = aggregatorSnap.data() as UserDoc | undefined;
        const intent = intentSnap.docs[0]?.data() as
          | ReservationIntentDoc
          | undefined;

        // Artist name: artwork.artistId → users doc. Separate fetch
        // since we only want it when the artwork exists.
        let artistName = "Unknown artist";
        if (artwork?.artistId) {
          const artistSnap = await this.db
            .collection(Collections.users)
            .doc(artwork.artistId)
            .get();
          artistName = (artistSnap.data() as UserDoc | undefined)?.name ?? artistName;
        }

        const deliveryDeposit = holding.deliveryDepositPaise ?? 0;
        const escrowed = holding.advanceAmountPaise + deliveryDeposit;
        const expiresMs = holding.expiresAt.toDate().getTime();
        const daysLeft = Math.max(
          0,
          Math.ceil((expiresMs - Date.now()) / 86_400_000),
        );

        return {
          holdingId: hDoc.id,
          aggregatorId: holding.aggregatorId,
          aggregatorName: aggregator?.name ?? "Unknown aggregator",
          artistName,
          artworkId: holding.artworkId,
          artworkTitle: artwork?.title ?? "(artwork missing)",
          status: holding.status,
          cycleMonth: holding.cycleMonth,
          advancePaise: holding.advanceAmountPaise,
          deliveryDepositPaise: deliveryDeposit,
          displayPricePaise: holding.displayPricePaise,
          escrowedPaise: escrowed,
          providerPaymentId: intent?.providerPaymentId ?? null,
          providerOrderId: intent?.providerOrderId ?? null,
          assignedAt: holding.assignedAt.toDate().toISOString(),
          expiresAt: holding.expiresAt.toDate().toISOString(),
          daysLeft,
          canRetryInboundPickup: Boolean(holding.inboundShiprocketShipmentId),
          inboundShiprocketStage: holding.inboundShiprocketStage ?? null,
        } satisfies AdminReservationRow;
      }),
    );

    // Newest first — the admin usually wants to see what JUST happened.
    rows.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
    return { rows };
  }

  // Unwind a reservation the aggregator never physically received — e.g.
  // Shiprocket pickup failed, Razorpay was refunded off-platform, and the
  // piece is still at the artist's studio. The regular aggregator return
  // flow (POST /v1/aggregator/holdings/:id/return) books a Shiprocket
  // return leg, which we DON'T want here because no outbound pickup
  // happened in the first place. This endpoint reverses the ledger,
  // flips the holding to "returned", and sends the piece back to the
  // marketplace WITHOUT touching Shiprocket.
  //
  // The underlying ledger postings are idempotent on
  // `holding:{id}:return`, so retrying is safe.
  @Roles("admin")
  @HttpCode(200)
  @Post(":id/force-return")
  async forceReturn(
    @Req() req: AuthenticatedRequest,
    @Param("id") holdingId: string,
    @Body(new ZodValidationPipe(forceReturnBodySchema)) body: ForceReturnBody,
  ): Promise<{ holdingId: string; refundedPaise: number }> {
    const ref = this.db.collection(Collections.aggregatorHoldings).doc(holdingId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No holding ${holdingId}`, status: 404, code: "not_found" });
    }
    const holding = snap.data() as AggregatorHoldingDoc;
    if (holding.status !== "reserved") {
      // Returning a sold piece is a different problem entirely (reverse a
      // completed sale needs refund postings on the sale leg, not the
      // reservation leg). Keep this endpoint to the one case it's for.
      throw new BadRequestException({
        type: "about:blank",
        title: `Holding ${holdingId} is ${holding.status}, not reserved — only a reserved holding can be force-returned.`,
        status: 400,
        code: "invalid_state",
      });
    }

    try {
      await returnHolding(this.db, holding.aggregatorId, holdingId, { allowUnlocked: true });
    } catch (error) {
      if (error instanceof AggregatorReadError || error instanceof HoldingLifecycleError) {
        throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "conflict" });
      }
      if (error instanceof IllegalTransitionError) {
        throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "illegal_transition" });
      }
      throw error;
    }

    const refundedPaise = holding.advanceAmountPaise + (holding.deliveryDepositPaise ?? 0);

    await this.db.collection(Collections.auditLog).add({
      adminId: req.authUser.uid,
      action: "holding.force_returned",
      entityType: "holding",
      entityId: holdingId,
      entityLabel: null,
      detail: {
        aggregatorId: holding.aggregatorId,
        artworkId: holding.artworkId,
        reason: body.reason,
        refundedPaise,
      },
      createdAt: new Date(),
    });

    // Re-uses the standard "piece was returned" template — the aggregator
    // sees "advance refunded" which is accurate (the ledger did refund).
    // Admin's reason is in the audit log, not the aggregator mail.
    void this.emails.holdingReturned(holdingId).catch(this.emails.swallow("holding force-returned mail"));

    return { holdingId, refundedPaise };
  }

  // Ask Shiprocket to dispatch a pickup again for a stuck shipment.
  // Fires when a courier marked "pickup not ready" or the pickup
  // address was unverified at the time of the first attempt — standing
  // in for admin having to log into Shiprocket's dashboard and raise
  // a ticket by hand.
  //
  // Requires inbound/returnShiprocketShipmentId to be stored on the
  // holding — set at book time since 15 Dec 2026. Holdings booked
  // before that date have no stored shipmentId; those still need the
  // manual Shiprocket-ticket route.
  @Roles("admin")
  @HttpCode(200)
  @Post(":id/retry-pickup")
  async retryPickup(
    @Req() req: AuthenticatedRequest,
    @Param("id") holdingId: string,
    @Body(new ZodValidationPipe(retryPickupBodySchema)) body: RetryPickupBody,
  ): Promise<{ holdingId: string; leg: "inbound" | "return"; pickupScheduledDate: string | null }> {
    const leg: "inbound" | "return" = body.leg ?? "inbound";
    const snap = await this.db.collection(Collections.aggregatorHoldings).doc(holdingId).get();
    if (!snap.exists) {
      throw new NotFoundException({ type: "about:blank", title: `No holding ${holdingId}`, status: 404, code: "not_found" });
    }
    const holding = snap.data() as AggregatorHoldingDoc;
    const shipmentId = leg === "inbound" ? holding.inboundShiprocketShipmentId : holding.returnShiprocketShipmentId;
    if (!shipmentId) {
      throw new BadRequestException({
        type: "about:blank",
        title: `Holding ${holdingId} has no stored Shiprocket shipment id for its ${leg} leg — raise a ticket on Shiprocket to re-attempt pickup, or wait for the next sweep`,
        status: 400,
        code: "no_shipment_id",
      });
    }

    let pickupScheduledDate: string | null = null;
    try {
      pickupScheduledDate = await retryShiprocketPickup(shipmentId);
    } catch (error) {
      // Shiprocket surfaced a real error; tell the admin so they can
      // switch to the ticket flow if needed. Don't 500 — this is an
      // operations endpoint, not a user request.
      throw new BadRequestException({
        type: "about:blank",
        title: error instanceof Error ? error.message : "Shiprocket re-pickup failed",
        status: 400,
        code: "shiprocket_retry_failed",
      });
    }

    await this.db.collection(Collections.auditLog).add({
      adminId: req.authUser.uid,
      action: "holding.pickup_retried",
      entityType: "holding",
      entityId: holdingId,
      entityLabel: null,
      detail: { leg, shipmentId, pickupScheduledDate },
      createdAt: new Date(),
    });

    return { holdingId, leg, pickupScheduledDate };
  }
}
