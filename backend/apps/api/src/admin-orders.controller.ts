import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Inject, NotFoundException, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import { orderStatusValues } from "@galleryzone/contracts";
import {
  Collections,
  FirestoreRateConfigStore,
  advanceOrderStatus,
  artworkPricingCol,
  assertNfcDispatchAllowed,
  claimForRefund,
  completeShipmentBooking,
  getAddressAdmin,
  getOrder,
  getOrderAdmin,
  hasShipment,
  listOrdersAdmin,
  markOrderRefunded,
  postArtistSale,
  settlementPricingOf,
  providerPaymentIdForOrder,
  recordManualBooking,
  recordNotifications,
  recordShipmentCancelled,
  refundRefusal,
  releaseRefundClaim,
  type ArtworkPricingDoc,
  type Db,
  type OrderDoc,
  type UserDoc,
} from "@galleryzone/db";
import { marketplaceCheckoutPostings } from "@galleryzone/domain";
import { FieldValue } from "firebase-admin/firestore";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { Emails } from "./mail/emails.ts";
import { EwayBillService } from "./eway-bill/eway-bill.ts";
import { BookingInProgressError, bookOutboundOrderShipment } from "./shiprocket-booking.ts";
import { cancelShiprocketOrder } from "./shiprocket.ts";
import { DB } from "./db.module.ts";
import { Razorpay } from "./payments/razorpay.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const statusPatchSchema = z
  .object({
    to: z.enum([...orderStatusValues]),
    /** Opt-in override for advancing to `delivered` when Shiprocket's
     *  own tracker is NOT reporting the parcel as delivered. Without
     *  this flag the admin-orders controller refuses the patch — it
     *  stops an accidental "Mark delivered" click from flipping an
     *  order that's actually still in transit (observed on order
     *  fZSH5H5jc16HmhJOx9p0 which went to status=delivered while
     *  Shiprocket stage stayed in_transit with no trackingId). */
    force: z.boolean().optional(),
  })
  .strict();
type StatusPatchBody = z.infer<typeof statusPatchSchema>;

const refundSchema = z
  .object({
    reason: z.string().min(1, "Give a short reason — it is logged on the audit trail.").max(500),
    /** The admin called the courier off themselves; needed when the API can't. */
    shipmentCancelledByHand: z.boolean().optional(),
  })
  .strict();
type RefundBody = z.infer<typeof refundSchema>;

const manualBookingSchema = z
  .object({
    awb: z.string().trim().min(3).max(60),
    carrier: z.string().trim().min(1).max(80),
  })
  .strict();
type ManualBookingBody = z.infer<typeof manualBookingSchema>;

@Controller("v1/admin")
export class AdminOrdersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
    private readonly razorpay: Razorpay,
    private readonly ewayBill: EwayBillService,
  ) {}

  /** Default page = 100 rows (audit 9.5). Admin can bump via ?limit=
   *  for large sweeps; the xlsx export path passes Infinity. */
  @Roles("admin")
  @Get("orders")
  list(@Query("limit") limit?: string) {
    const parsed = limit ? Number(limit) : undefined;
    return listOrdersAdmin(this.db, parsed && parsed > 0 ? { limit: parsed } : {});
  }

  @Roles("admin")
  @Get("orders/:id")
  get(@Param("id") id: string) {
    return getOrderAdmin(this.db, id);
  }

  @Roles("admin")
  @Get("addresses/:id")
  getAddress(@Param("id") id: string) {
    return getAddressAdmin(this.db, id);
  }

  @Roles("admin")
  @Patch("orders/:id/status")
  async advanceStatus(@Param("id") id: string, @Body(new ZodValidationPipe(statusPatchSchema)) body: StatusPatchBody) {
    // Delivered-without-courier-confirmation guard. Marking an order
    // delivered while Shiprocket still shows in_transit (or worse: no
    // trackingId at all) is almost always a misclick — the parcel is
    // still at the courier. Refuse unless admin explicitly passed
    // `force: true` (meaning "I verified physical delivery out of
    // band"). The UI pops a confirmation dialog that sets force=true
    // when the admin ticks "I've confirmed delivery personally."
    if (body.to === "delivered" && !body.force) {
      const current = await this.db.collection(Collections.orders).doc(id).get();
      const existing = current.data() as { shiprocketStage?: string | null; shiprocketTrackingId?: string | null } | undefined;
      const courierSaysDelivered = existing?.shiprocketStage === "delivered";
      if (!courierSaysDelivered) {
        const stageLabel = existing?.shiprocketStage ?? "not booked";
        const trackingLabel = existing?.shiprocketTrackingId ? `AWB ${existing.shiprocketTrackingId}` : "no AWB recorded";
        throw new ConflictException({
          type: "about:blank",
          title: "Shiprocket has not confirmed delivery",
          status: 409,
          code: "shiprocket_not_delivered",
          detail: `Shiprocket stage: ${stageLabel} (${trackingLabel}). If the parcel really did arrive, tick "I've confirmed delivery personally" and try again.`,
        });
      }
    }
    // Two admins clicking at once: only the one that moved the order mails.
    const { changed } = await advanceOrderStatus(this.db, id, body.to);
    // Until now a buyer heard nothing between paying and the parcel arriving.
    // Read back rather than trust the patch: the order carries who to tell,
    // and the decorated view already resolves the artwork's artist.
    const order = changed ? await getOrder(this.db, id) : null;
    if (order) {
      void this.emails
        .orderStatus({
          orderId: id,
          customerId: order.customerId,
          artistId: order.artwork?.artistId ?? null,
          title: order.artwork?.title ?? "your artwork",
          status: body.to,
        })
        .catch(this.emails.swallow("order status mail"));
    }
    return { orderId: id, status: body.to };
  }

  /**
   * Admin-approved refund. Calls off the courier (BH-15), issues the Razorpay
   * refund against the captured payment, marks the order cancelled with a
   * `refundedAt` stamp, writes an audit-log entry under the admin's uid and
   * mails the buyer and the artist.
   *
   * Guard rails:
   *  - Order must exist, must be paid/confirmed/packed (not pending or
   *    already cancelled), and the courier must not have collected it. A
   *    refund then would leave the piece in transit with no order behind it.
   *  - A captured provider payment id must exist. Simulated orders
   *    (PAYMENTS_MODE=simulated) have no real payment to refund — those
   *    get a clear 409 instead of a silent no-op.
   *
   * Added 8 Nov 2026 — customer refund requests were landing as support
   * tickets and being processed manually inside the Razorpay dashboard.
   * This endpoint makes the process a one-click admin action with an
   * audit trail and the amount captured against the right fields.
   */
  @Roles("admin")
  @Post("orders/:id/refund")
  async refund(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(refundSchema)) body: RefundBody,
  ) {
    const order = await getOrder(this.db, id);
    if (!order) {
      throw new NotFoundException({ type: "about:blank", title: "Order not found", status: 404, code: "not_found" });
    }
    const refusal = refundRefusal(order);
    if (refusal === "collected") {
      throw new ConflictException({
        type: "about:blank",
        title: "The courier already has this parcel, so it can't be refunded here. Returns (RTO) are handled by hand for now.",
        status: 409,
        code: "parcel_collected",
      });
    }
    if (refusal) {
      throw new ConflictException({
        type: "about:blank",
        title: `Order cannot be refunded in status "${order.status}"`,
        status: 409,
        code: "order_not_refundable",
      });
    }

    const providerPaymentId = await providerPaymentIdForOrder(this.db, id);
    if (!providerPaymentId) {
      throw new BadRequestException({
        type: "about:blank",
        title: "This order has no captured Razorpay payment to refund (simulated or pre-gateway).",
        status: 400,
        code: "no_captured_payment",
      });
    }

    // The claim keeps a booking from starting between here and the cancelled order.
    const claimed = await claimForRefund(this.db, id);
    let refund: { id: string; status: string };
    try {
      await this.cancelShipment(req.authUser.uid, id, claimed, body.shipmentCancelledByHand === true);
      refund = await this.razorpay.createRefund({
        providerPaymentId,
        amountPaise: order.totalPaise,
        receipt: `refund-${id}`.slice(0, 40),
        notes: { gzOrderId: id, reason: body.reason.slice(0, 200), approvedBy: req.authUser.uid },
        // If markOrderRefunded below throws (DB write fails), an admin
        // retry would call createRefund again. The idempotency key tells
        // Razorpay this is the SAME refund and returns the original
        // result rather than firing a second one. Issue #85.
        idempotencyKey: `refund-${id}`,
      });
      await markOrderRefunded(this.db, id, { providerRefundId: refund.id, reason: body.reason });
    } finally {
      await releaseRefundClaim(this.db, id).catch(() => undefined);
    }

    // Audit log matches the shape admin-artworks.ts writes.
    await this.db.collection(Collections.auditLog).add({
      adminId: req.authUser.uid,
      action: "order.refunded",
      entityType: "order",
      entityId: id,
      entityLabel: null,
      detail: { providerRefundId: refund.id, amountPaise: order.totalPaise, reason: body.reason },
      createdAt: FieldValue.serverTimestamp(),
    });

    void this.emails
      .orderStatus({
        orderId: id,
        customerId: order.customerId,
        artistId: order.artwork?.artistId ?? null,
        title: order.artwork?.title ?? "your artwork",
        status: "cancelled",
      })
      .catch(this.emails.swallow("order refunded mail"));

    return { orderId: id, providerRefundId: refund.id, status: refund.status };
  }

  /**
   * No money goes back while a courier may still collect the piece (BH-15).
   * ShipRocket bookings are cancelled through their API. A courier booked
   * outside it, or a cancel they refuse, needs the admin to say it is done.
   */
  private async cancelShipment(adminId: string, orderId: string, order: OrderDoc, cancelledByHand: boolean): Promise<void> {
    // Nothing booked, or called off by an earlier attempt whose refund then failed.
    if (!hasShipment(order) || (order.shiprocketCancelledAt && order.courierPending)) return;
    if ((!order.shiprocketOrderId || order.courierBookedByHand) && !cancelledByHand) {
      throw new ConflictException({
        type: "about:blank",
        title: "Cancel this courier yourself first, then refund with shipmentCancelledByHand",
        status: 409,
        code: "shipment_needs_manual_cancel",
        detail: `It was not booked through the API: AWB ${order.shiprocketTrackingId ?? "unknown"}, ${order.shiprocketCarrier ?? "courier unknown"}.`,
      });
    }
    if (order.shiprocketOrderId) {
      try {
        await cancelShiprocketOrder(order.shiprocketOrderId);
      } catch (error) {
        if (!cancelledByHand) {
          throw new BadGatewayException({
            type: "about:blank",
            title: "The courier could not be cancelled, so nothing was refunded. Cancel it in ShipRocket, then refund with shipmentCancelledByHand",
            status: 502,
            code: "shipment_cancel_failed",
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    await recordShipmentCancelled(this.db, orderId);
    await this.audit(adminId, "order.shipment_cancelled", orderId, {
      shiprocketOrderId: order.shiprocketOrderId ?? null,
      awb: order.shiprocketTrackingId ?? null,
      byHand: cancelledByHand,
    });
  }

  /** Book the courier again for a packed order whose booking failed (BH-13). */
  @Roles("admin")
  @Post("orders/:id/booking/retry")
  async retryBooking(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    await this.assertDispatchAllowed(id);
    let booked: boolean;
    try {
      booked = await bookOutboundOrderShipment(this.db, id, this.ewayBill);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (error instanceof BookingInProgressError) {
        throw new ConflictException({ type: "about:blank", title: "A booking is already running for this order", status: 409, code: "booking_in_progress" });
      }
      throw new BadGatewayException({ type: "about:blank", title: "The courier could not be booked", status: 502, code: "booking_failed", detail });
    }
    if (!booked) {
      throw new ConflictException({ type: "about:blank", title: "This order has nothing left to book", status: 409, code: "nothing_to_book" });
    }
    await this.audit(req.authUser.uid, "order.courier_booking_retried", id, {});
    return { orderId: id, booked: true };
  }

  /** The admin booked a courier outside the API and enters its AWB (BH-13). */
  @Roles("admin")
  @Post("orders/:id/booking/manual")
  async manualBooking(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(manualBookingSchema)) body: ManualBookingBody) {
    await this.assertDispatchAllowed(id);
    await recordManualBooking(this.db, id, body);
    await completeShipmentBooking(this.db, "outbound_order", id);
    await this.audit(req.authUser.uid, "order.courier_booked_manually", id, body);
    return { orderId: id, trackingId: body.awb, carrier: body.carrier };
  }

  /** Booking a courier is dispatching the piece, so the NFC gate applies. */
  private async assertDispatchAllowed(orderId: string): Promise<void> {
    const order = (await this.db.collection(Collections.orders).doc(orderId).get()).data() as OrderDoc | undefined;
    if (!order) throw new NotFoundException({ type: "about:blank", title: "Order not found", status: 404, code: "not_found" });
    await assertNfcDispatchAllowed(this.db, order.artworkId, { channel: "marketplace", refId: orderId });
  }

  private async audit(adminId: string, action: string, orderId: string, detail: Record<string, unknown>): Promise<void> {
    await this.db.collection(Collections.auditLog).add({
      adminId,
      action,
      entityType: "order",
      entityId: orderId,
      entityLabel: null,
      detail,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  /**
   * Run the paid-side effects (settlement, notifications,
   * emails) on an order that is already in "paid" state but had those
   * effects skipped. Used after the scripts/revive-order-direct.ts fallback,
   * which writes paid state directly to Firestore and deliberately skips
   * all the downstream wiring because it lives outside the Nest app.
   *
   * Each sub-step is idempotent-ish:
   *   - postArtistSale uses saleKey so a repeat is a no-op
   *   - recordNotifications uses the email idempotency key, so a second
   *     call never creates a duplicate bell
   *   - emails.orderPaid has its own idempotency key under the hood
   *
   * Only works on orders in "paid" state — paid+shipped and later can't
   * benefit from re-running these; refunded/cancelled would be wrong to
   * run on. Admin-only; added 16 Nov 2026 for the ₹260.21 revival incident.
   */
  @Roles("admin")
  @Post("orders/:id/finish-revived")
  async finishRevived(@Param("id") id: string) {
    const orderSnap = await this.db.collection(Collections.orders).doc(id).get();
    if (!orderSnap.exists) {
      throw new NotFoundException({ type: "about:blank", title: "Order not found", status: 404, code: "not_found" });
    }
    const order = orderSnap.data() as OrderDoc;
    if (order.status !== "paid") {
      throw new ConflictException({
        type: "about:blank",
        title: `Order is "${order.status}", not "paid". Only paid orders can be finished-revived.`,
        status: 409,
        code: "wrong_status",
      });
    }

    const results: Record<string, string> = {};

    // 1. Settlement
    try {
      const pricingSnap = await this.db
        .collection(artworkPricingCol(order.artworkId))
        .doc("data")
        .get();
      if (!pricingSnap.exists) throw new Error(`No pricing doc for ${order.artworkId}`);
      // The price frozen when the buyer's total was fixed, and their coupon,
      // exactly as markOrderPaid settles: not the live price, which the artist
      // may have changed since.
      const pricing = settlementPricingOf(order, pricingSnap.data() as ArtworkPricingDoc);
      const rateStore = new FirestoreRateConfigStore(this.db);
      const version = await rateStore.getActiveVersion(order.createdAt.toDate());
      if (!version) throw new Error("No active rate config");
      const { transactionId } = await postArtistSale(this.db, {
        artistId: pricing.artistId,
        artistPricePaise: pricing.artistPricePaise,
        channel: "marketplace",
        rates: version.rates,
        saleKey: `order:${id}`,
        orderId: id,
        build: (tdsApplies) =>
          marketplaceCheckoutPostings({
            artistId: pricing.artistId,
            artistPricePaise: pricing.artistPricePaise,
            rates: version.rates,
            tdsApplies,
            couponDiscountPaise: order.couponDiscountPaise ?? 0,
          }),
      });
      results.settlement = `ok:${transactionId}`;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // ALREADY_EXISTS on the artistSales doc means the settlement was
      // already posted by a previous Finish-revived run. That's the
      // desired idempotent outcome, not an error — surface it as such so
      // the admin toast doesn't look like a half-failure.
      if (msg.includes("ALREADY_EXISTS")) {
        results.settlement = "already posted (idempotent)";
      } else {
        results.settlement = `skipped: ${msg}`;
      }
    }

    // The courier is not booked here: that happens when the artist marks the
    // order Ready to ship (BH-12).
    results.shiprocket = "not booked: the courier is booked when the artist marks it Ready to ship";

    // 2. In-app notifications + emails (one call, handles both)
    try {
      const [buyerSnap, artistSnap, artworkSnap] = await Promise.all([
        this.db.collection(Collections.users).doc(order.customerId).get(),
        this.db.collection(Collections.users).doc(order.artistId ?? "").get(),
        this.db.collection(Collections.artworks).doc(order.artworkId).get(),
      ]);
      const buyer = buyerSnap.data() as UserDoc | undefined;
      const artist = artistSnap.data() as UserDoc | undefined;
      const title = (artworkSnap.data() as { title?: string } | undefined)?.title ?? "your artwork";
      await this.emails.orderPaid({
        orderId: id,
        customerId: order.customerId,
        artistId: order.artistId ?? "",
        title,
        totalPaise: order.totalPaise,
        artistNetPaise: 0,
      });
      results.notifications = `ok: buyer=${buyer?.email ?? "?"} artist=${artist?.email ?? "?"}`;
    } catch (error) {
      results.notifications = `failed: ${error instanceof Error ? error.message : String(error)}`;
    }

    // Audit trail
    await this.db.collection(Collections.auditLog).add({
      action: "order.finish_revived",
      entityType: "order",
      entityId: id,
      entityLabel: null,
      detail: results,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { orderId: id, ...results };
  }

  // Silence unused-import warnings in strict TS: these are only touched via
  // the finishRevived path. Removing the imports breaks the barrel re-export
  // chain elsewhere.
  private _unused = { recordNotifications };
}
