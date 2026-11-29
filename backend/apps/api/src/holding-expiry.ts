// Ends aggregator placements when their window runs out (client, 30 Sep 2026:
// "on day 31 in the wallet"). Nothing else ever does it: the window used to
// pass in silence until the aggregator remembered to return the piece.
//
// A timer inside the API process, like ListingBackfill's boot-time job, so
// there is nothing extra to deploy. It runs once at boot and then every 15
// minutes. Multiple Railway instances could sweep at the same wall-clock
// instant; a Firestore-backed lease prevents double-sends (audit 7.1).
// The DB-side returnHolding is idempotent, but emails dedupe only inside
// one process — without the lease, both instances would send the same
// `holding-period-ended` email with different keys (one carries the
// instance pid) so Resend wouldn't dedupe them either.
// Turn the whole thing off with HOLDING_EXPIRY_SWEEP=false.

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { bumpRefundAttempt, completeShipmentBooking, expireDueHoldings, flagDueDay20Reminders, markIntentRefunded, pickDueRefunds, pickDueShipmentBookings, type Db } from "@galleryzone/db";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import { randomUUID } from "node:crypto";
import { DB } from "./db.module.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import { Emails } from "./mail/emails.ts";
import { Razorpay } from "./payments/razorpay.ts";
import { ReadCache } from "./read-cache.ts";
import { bookInboundShipment, bookOutboundAggregatorSaleShipment, bookOutboundOrderShipment, bookReturnShipment } from "./shiprocket-booking.ts";
import { Collections, type AggregatorHoldingDoc, type AggregatorSaleDoc } from "@galleryzone/db";

const EVERY_MS = 15 * 60_000;
const LEASE_TTL_MS = 10 * 60_000; // 10 min — comfortably longer than one sweep
const LEASE_DOC = "holding-expiry-sweep";
const LEASE_COLLECTION = "sweepLocks";

@Injectable()
export class HoldingExpirySweep implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HoldingExpirySweep.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly instanceId = randomUUID();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly cache: ReadCache,
    private readonly emails: Emails,
    private readonly ewayBill: EwayBillService,
    private readonly razorpay: Razorpay,
  ) {}

  /**
   * Try to acquire the Firestore lease. Returns true if we got it,
   * false if another instance currently holds it. The lease auto-
   * expires in LEASE_TTL_MS, so a crashed holder can't deadlock the
   * sweep forever.
   */
  private async acquireLease(): Promise<boolean> {
    const ref = this.db.collection(LEASE_COLLECTION).doc(LEASE_DOC);
    try {
      return await this.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const now = Date.now();
        const existing = snap.data() as
          | { heldBy: string; expiresAt: FirebaseFirestore.Timestamp }
          | undefined;
        if (existing && existing.expiresAt.toMillis() > now && existing.heldBy !== this.instanceId) {
          return false;
        }
        tx.set(ref, {
          heldBy: this.instanceId,
          acquiredAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromMillis(now + LEASE_TTL_MS),
        });
        return true;
      });
    } catch (err) {
      this.logger.warn(`lease acquire failed: ${String(err)}`);
      return false;
    }
  }

  private async releaseLease(): Promise<void> {
    const ref = this.db.collection(LEASE_COLLECTION).doc(LEASE_DOC);
    try {
      await this.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const existing = snap.data() as { heldBy?: string } | undefined;
        if (existing?.heldBy !== this.instanceId) return;
        tx.delete(ref);
      });
    } catch {
      // Lease expiry will clean up anyway.
    }
  }

  /**
   * Drain the shipmentBookingQueue — any Shiprocket booking that
   * failed at reservation / sale time gets re-attempted here. On
   * success, delete the queue entry. On repeat failure, enqueue()
   * handles the attempt-count bump (and giveUpAt stops it after 24h).
   */
  private async retryShipmentBookings(): Promise<void> {
    const due = await pickDueShipmentBookings(this.db);
    if (due.length === 0) return;
    this.logger.log(`retrying ${due.length} queued shipment booking(s)`);
    for (const { id, doc } of due) {
      try {
        if (doc.kind === "inbound") {
          const holdingSnap = await this.db
            .collection(Collections.aggregatorHoldings)
            .doc(doc.subjectId)
            .get();
          const holding = holdingSnap.data() as AggregatorHoldingDoc | undefined;
          if (!holding) {
            // Subject vanished — stale queue entry. Clear it.
            await completeShipmentBooking(this.db, doc.kind, doc.subjectId);
            continue;
          }
          await bookInboundShipment(
            this.db,
            doc.subjectId,
            holding.artworkId,
            holding.aggregatorId,
            this.ewayBill,
          );
        } else if (doc.kind === "return") {
          await bookReturnShipment(this.db, doc.subjectId, this.ewayBill);
        } else if (doc.kind === "outbound_order") {
          await bookOutboundOrderShipment(this.db, doc.subjectId, this.ewayBill);
        } else if (doc.kind === "outbound_sale") {
          const saleSnap = await this.db
            .collection(Collections.aggregatorSales)
            .doc(doc.subjectId)
            .get();
          if (!saleSnap.exists) {
            await completeShipmentBooking(this.db, doc.kind, doc.subjectId);
            continue;
          }
          await bookOutboundAggregatorSaleShipment(this.db, doc.subjectId);
        }
        await completeShipmentBooking(this.db, doc.kind, doc.subjectId);
        this.logger.log(`retry OK: ${id}`);
      } catch (err) {
        // enqueue() bumps attempts + lastError on a re-enqueue call.
        this.logger.warn(`retry failed: ${id} → ${String(err)}`);
        const { enqueueShipmentBooking } = await import("@galleryzone/db");
        await enqueueShipmentBooking(this.db, {
          kind: doc.kind,
          subjectId: doc.subjectId,
          error: String(err),
        }).catch(() => {});
      }
    }
  }

  /** Drain any reservation intents stuck in needs_refund — a sweep
   *  companion to the inline refund call in the verify controller.
   *  Skips intents past refundGiveUpAt (the admin has to finish those
   *  by hand). Audit 1.7. */
  private async retryNeedsRefundIntents(): Promise<void> {
    if (!this.razorpay.enabled) return;
    const due = await pickDueRefunds(this.db);
    if (due.length === 0) return;
    this.logger.log(`retrying ${due.length} stuck refund(s)`);
    for (const intent of due) {
      if (!intent.providerPaymentId) continue;
      try {
        await bumpRefundAttempt(this.db, intent.id);
        const refund = await this.razorpay.createRefund({
          providerPaymentId: intent.providerPaymentId,
          amountPaise: intent.totalPayablePaise,
          receipt: `refund-${intent.id}`.slice(0, 40),
          notes: { gzIntentId: intent.id, reason: "sweep-retry" },
        });
        await markIntentRefunded(this.db, intent.id, refund.id);
        void this.emails.reservationRefunded(intent.id).catch(this.emails.swallow("reservation refunded mail"));
        this.logger.log(`refund OK via sweep: intent ${intent.id}`);
      } catch (err) {
        this.logger.warn(`sweep refund retry failed for intent ${intent.id}: ${String(err)}`);
      }
    }
  }

  onApplicationBootstrap(): void {
    if (process.env.HOLDING_EXPIRY_SWEEP === "false") return;
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    if (this.running) return;
    this.running = true;
    // Try to grab the cross-instance lease before doing any real work.
    // If another Railway instance holds it, this tick is a no-op.
    const leased = await this.acquireLease();
    if (!leased) {
      this.running = false;
      return;
    }
    try {
      // Shipment-booking retries first — a queued booking means the
      // holding/sale is already real but the courier never got called.
      // The sooner we retry the smaller the courier's "you booked late"
      // window. Audit 6.1.
      await this.retryShipmentBookings();

      // Reservation-intent refund retries (audit 1.7): buyer paid,
      // allocation was lost, the inline refund call failed. Retry
      // every sweep tick until success or giveUpAt (24h), after
      // which admin has to call Razorpay by hand.
      await this.retryNeedsRefundIntents();

      // Day-20 reminders — these only READ + stamp an
      // idempotency marker, never close a holding. Safe to run
      // before the end-of-window pass.
      const day20 = await flagDueDay20Reminders(this.db);
      if (day20.length) {
        this.logger.log(`flagged ${day20.length} placement(s) at day 20`);
        for (const d of day20) {
          void this.emails.holdingDisplayDay20(d).catch(this.emails.swallow("day-20 reminder mail"));
        }
      }

      const { expired, failed } = await expireDueHoldings(this.db);
      for (const f of failed) this.logger.error(`could not end holding ${f.holdingId}: ${f.error}`);
      if (!expired.length) return;
      this.logger.log(`ended ${expired.length} placement(s) whose window ran out`);
      // The pieces are back on the marketplace and open to the next aggregator.
      this.cache.clear();
      for (const e of expired) {
        void this.emails.holdingPeriodEnded(e).catch(this.emails.swallow("holding period ended mail"));
      }
    } catch (error) {
      this.logger.error(`holding expiry sweep failed: ${String(error)}`);
    } finally {
      await this.releaseLease();
      this.running = false;
    }
  }
}
