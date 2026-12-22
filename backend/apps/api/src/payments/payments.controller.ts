// Gateway checkout for an order, on Razorpay.
//
//   POST /v1/orders/:id/payment/session   customer (own order)
//        → { mode: "simulated" }  while PAYMENTS_MODE=simulated
//        → { mode: "razorpay", keyId, razorpayOrderId, amountPaise, currency, name, description, prefill }
//   POST /v1/orders/:id/payment/verify    customer — called when the buyer returns
//        optional body { razorpayOrderId, razorpayPaymentId, signature } from Checkout.js;
//        the order is then RE-READ from Razorpay and marked paid only if it is paid
//   POST /v1/payments/razorpay/webhook    public — Razorpay's server → ours
//        payment.captured / order.paid → paid; payment.failed → recorded
//
// Aggregator reservation payments use the same hardened gateway path. The
// legacy wallet routes remain for older web/mobile clients, while current
// clients call /reservation-payments and never expose a prepaid wallet.
//
// An aggregator's legacy wallet top-up is the same shape:
//   POST /v1/aggregator/wallet/topups             aggregator — { amountPaise } → the same session shape
//   POST /v1/aggregator/wallet/topups/:id/verify  aggregator — re-read, then credit the wallet
//   POST /v1/aggregator/wallet/topups/:id/simulate  aggregator — PAYMENTS_MODE=simulated only
// The webhook routes a payment to a top-up by the gzTopupId note on its order.
//
// Payments came back to Razorpay on 5 Oct 2026 (client decision; Cashfree now
// does Aadhaar/GSTIN verification only). The provider reverted but four rules
// introduced while the gateway was Cashfree did NOT, because none of them were
// Cashfree-specific and all four are stronger than what Razorpay had before:
//
//   1. Nothing the browser says is SUFFICIENT to settle money. Razorpay does
//      hand the client a signed payload, and that signature is still checked —
//      but it only proves the payload came from Razorpay, not that it is
//      current or for the amount we asked. So verify also re-reads the order
//      over our own authenticated connection, and that read is what decides.
//   2. The amount is re-checked against our own order before anything is
//      marked paid — on the webhook path AND the re-read path. A paid order
//      for the wrong amount is refused, not settled.
//   3. The webhook is the source of truth (it arrives even if the buyer closes
//      the tab); the verify call only makes the success screen instant. Both
//      funnel into markOrderPaid, which is idempotent, so whichever arrives
//      second is a no-op.
//   4. The webhook gate answers an unsigned probe with 200 and processes
//      nothing, so the endpoint can be registered, while a WRONG signature is
//      a loud 400.

import { BadRequestException, Body, Controller, ForbiddenException, Headers, HttpCode, Inject, NotFoundException, Param, Post, Req, ServiceUnavailableException } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import { z } from "zod";
import {
  CheckoutError,
  type PaymentCapture,
  WalletTopupError,
  AggregatorRemittanceError,
  attachProviderOrder,
  attachRemittanceProviderOrder,
  attachTopupProviderOrder,
  repricePendingOrder,
  markTransferFeePaid,
  transferIdForProviderOrder,
  OwnershipConflictError,
  OwnershipNotFoundError,
  createRemittance,
  createWalletTopup,
  getCurrentUser,
  getOrder,
  getRemittance,
  getWalletTopup,
  markOrderPaid,
  markPaymentFailed,
  markRemittanceFailed,
  markRemittancePaid,
  markTopupFailed,
  markTopupPaid,
  orderIdForProviderOrder,
  providerOrderIdForOrder,
  reclaimPendingOrder,
  remittanceIdForProviderOrder,
  topupIdForProviderOrder,
  finalizeReservationIntent,
  getReservationIntent,
  intentIdForProviderOrder,
  markIntentRefunded,
  ReservationIntentError,
  Collections,
  enqueueShipmentBooking,
  recordOrphanPayment,
  refundPaymentConflict,
  PaymentConflictError,
  CHECKOUT_TIMEOUT_SECONDS,
  type Db,
  type ArtworkDoc,
} from "@galleryzone/db";
import { bookInboundShipment } from "../shiprocket-booking.ts";
import { EwayBillService } from "../eway-bill/eway-bill.ts";
import { resolveShippingQuote } from "../shipping-quote.ts";
import { startWalletTopupInputSchema, type StartWalletTopupInput } from "@galleryzone/contracts";
import type { AppEnv } from "@galleryzone/config";
import { Public, Roles } from "../auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "../auth/roles.guard.ts";
import { DB, ENV } from "../db.module.ts";
import { Emails } from "../mail/emails.ts";
import { ReadCache } from "../read-cache.ts";
import { ZodValidationPipe } from "../zod-validation.pipe.ts";
import { Razorpay, type RazorpayOrder } from "./razorpay.ts";
import { classifyWebhook, invalidSignature } from "./webhook-signature.ts";

/**
 * The Checkout.js success payload, OPTIONAL on purpose.
 *
 * When the browser sends it the HMAC is checked and a mismatch is refused — a
 * cheap extra signal, and a wrong one means something is genuinely off. But
 * the flow must also work without it: a UPI app or a bank's 3-D Secure page
 * can complete the payment out of band, leaving the modal with no payload to
 * hand back. Requiring it would strand exactly those buyers, who HAVE paid.
 */
const verifySchema = z.preprocess(
  // A POST with no body reaches us as `{}`, not `undefined`, because express's
  // JSON parser fills it in. Without this, `.optional()` would reject the
  // body-less call — which is precisely the call a buyer makes after paying in
  // a UPI app out of band, i.e. the one person here who HAS paid. They would
  // get a 400 instead of their order.
  (value) => (value !== null && typeof value === "object" && Object.keys(value).length === 0 ? undefined : value),
  z
    .object({
      razorpayOrderId: z.string().min(1).max(100),
      razorpayPaymentId: z.string().min(1).max(100),
      signature: z.string().min(1).max(200),
    })
    .strict()
    .optional(),
);
type VerifyBody = z.infer<typeof verifySchema>;

const notFound = () => new NotFoundException({ type: "about:blank", title: "Order not found", status: 404, code: "not_found" });

const notStarted = (what: string) =>
  new BadRequestException({ type: "about:blank", title: `No payment has been started for this ${what}`, status: 409, code: "payment_not_started" });

const badSignature = () => new BadRequestException({ type: "about:blank", title: "Payment signature does not match", status: 400, code: "bad_signature" });

interface WebhookEvent {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        method?: string;
        amount?: number;
        notes?: Record<string, string>;
        /** Razorpay's actual gateway fee for this payment, in paise. Varies by instrument + plan. */
        fee?: number;
        /** GST on that fee, in paise. */
        tax?: number;
      };
    };
    order?: { entity?: { id?: string; receipt?: string; amount?: number; notes?: Record<string, string> } };
  };
}

@Controller("v1")
export class PaymentsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: AppEnv,
    private readonly razorpay: Razorpay,
    private readonly emails: Emails,
    private readonly cache: ReadCache,
    private readonly ewayBill: EwayBillService,
  ) {}

  private async ownOrder(req: AuthenticatedRequest, id: string) {
    const order = await getOrder(this.db, id);
    // 404, not 403: don't confirm to a stranger that the order id exists.
    if (!order || order.customerId !== req.authUser.uid) throw notFound();
    return order;
  }

  private async refundConflict(conflict: PaymentConflictError): Promise<void> {
    if (conflict.refunded) return;
    await refundPaymentConflict(this.db, conflict, (input) => this.razorpay.createRefund(input));
    void this.emails.paidConflict(conflict.orderId).catch(this.emails.swallow("paid conflict mail"));
  }

  /**
   * Verify and the webhook both come through here. markOrderPaid runs the mails
   * for only the one that settles.
   *
   * No courier is booked at payment: booking moved to the artist's "Ready to
   * ship" step (BH-12), which ships in the Shiprocket PR. Deploy the two
   * together, or paid orders get no pickup.
   */
  private async settle(orderId: string, capture: PaymentCapture) {
    let result;
    try {
      result = await markOrderPaid(this.db, orderId, capture, (sale) => {
        void this.emails
          .orderPaid({ orderId, customerId: sale.customerId, artistId: sale.artistId, title: sale.artworkTitle, totalPaise: sale.totalPaise, artistNetPaise: sale.artistNetPaise })
          .catch(this.emails.swallow("order mail"));
        void this.emails.newSale({ orderId, title: sale.artworkTitle, totalPaise: sale.totalPaise }).catch(this.emails.swallow("new sale mail"));
      });
    } catch (error) {
      if (error instanceof PaymentConflictError) await this.refundConflict(error);
      throw error;
    }
    this.cache.clear();
    if (result.orphanedPaymentId) {
      void this.emails
        .orphanPaymentDetected({ orderId, customerId: result.customerId, artworkId: result.artworkId, amountPaise: result.totalPaise, providerPaymentId: result.orphanedPaymentId, secondPayment: true })
        .catch(this.emails.swallow("orphan payment alert"));
    }
    return result;
  }

  @Roles("customer")
  @Post("orders/:id/payment/session")
  async session(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const order = await this.ownOrder(req, id);
    if (order.status !== "pending") {
      throw new BadRequestException({ type: "about:blank", title: `Order is already ${order.status}`, status: 409, code: "order_not_pending" });
    }
    // A pending order can be resumed long after it was opened. Before any
    // payment sheet opens, the piece must still be for sale and not held by
    // another collector, and this buyer's hold is renewed so it covers the
    // session (BH-01). Checked in both modes: a simulated payment settles the
    // same way a real one does.
    try {
      await reclaimPendingOrder(this.db, id, req.authUser.uid);
    } catch (error) {
      if (error instanceof CheckoutError) throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "checkout_rejected" });
      throw error;
    }
    if (this.env.paymentsMode !== "razorpay") return { mode: "simulated" as const };

    // Re-price before opening a fresh Razorpay order. Pending orders that
    // lingered through a pricing-rule change (e.g. the 12 Nov fee-includes-
    // delivery rewrite, or a day when Shiprocket was returning the flat
    // fallback) carry a frozen totalPaise that no longer matches what the
    // review step would quote today. Paying such a stale amount — which
    // Razorpay would show as e.g. ₹164 while the review screen showed ₹286 —
    // is exactly the "silly reason" the client flagged on 13 Nov 2026.
    // repricePendingOrder is idempotent: same total in, same total out,
    // no-op write. Only touches the order doc when the number actually moved.
    const quote = await resolveShippingQuote(this.db, {
      artworkId: order.artworkId,
      addressId: order.addressId,
      customerId: req.authUser.uid,
    }).catch(() => ({ quote: undefined, reason: undefined }));
    const { totalPaise } = await repricePendingOrder({
      db: this.db,
      orderId: id,
      ...(quote.quote ? { deliveryQuote: quote.quote } : {}),
    });

    const [user, artworkSnap] = await Promise.all([
      getCurrentUser(this.db, req.authUser.uid, { touchLogin: false }),
      this.db.collection(Collections.artworks).doc(order.artworkId).get(),
    ]);
    const artwork = artworkSnap.data() as ArtworkDoc | undefined;
    const gateway = await this.razorpay.createOrder({ orderId: id, amountPaise: totalPaise, customerId: req.authUser.uid });
    await attachProviderOrder(this.db, id, gateway.id);
    // The key id is public by design — it identifies the merchant to
    // Checkout.js. The secret never leaves this process.
    return {
      mode: "razorpay" as const,
      keyId: this.razorpay.keyId,
      razorpayOrderId: gateway.id,
      amountPaise: totalPaise,
      currency: "INR",
      /** Pass to Checkout.js as `timeout` (seconds). */
      timeout: CHECKOUT_TIMEOUT_SECONDS,
      name: "GalleryZone",
      description: artwork ? `${artwork.title} (${artwork.productCode})` : `Order ${id}`,
      // Hints only — Razorpay lets the buyer correct them, so an incomplete
      // profile does not block checkout.
      prefill: { name: user?.name ?? "", email: user?.email ?? "", contact: user?.phone ?? "" },
    };
  }

  /**
   * Called when the buyer lands back on the site. The body is optional; what
   * settles the order is Razorpay's own answer for it, plus the amount we
   * expected.
   */
  @Roles("customer")
  @Post("orders/:id/payment/verify")
  async verify(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body(new ZodValidationPipe(verifySchema)) body: VerifyBody) {
    const order = await this.ownOrder(req, id);
    if (order.status === "paid") return { status: "paid" as const };

    // Which gateway order to ask about is OUR record, not the browser's claim.
    const ours = await providerOrderIdForOrder(this.db, id);
    const gatewayOrderId = ours ?? body?.razorpayOrderId ?? null;
    if (!gatewayOrderId) throw notStarted("order");

    // A payload naming a different gateway order, or one whose signature does
    // not check out, is refused before anything is read.
    if (body) {
      const belongsToThisOrder = ours ? body.razorpayOrderId === ours : (await orderIdForProviderOrder(this.db, body.razorpayOrderId)) === id;
      if (!belongsToThisOrder || !this.razorpay.verifyCheckoutSignature(body)) throw badSignature();
    }

    const gateway = await this.razorpay.fetchOrder(gatewayOrderId);
    const guard = this.amountGuard(gateway, order.totalPaise, gatewayOrderId);
    if (guard) throw guard;

    // Fetch payments FIRST, so a captured payment can settle the order
    // even when Razorpay's order status is still showing "attempted" —
    // client-reported 22 Dec 2026: "paid on Razorpay but thrown back to
    // checkout". Root cause is the same race the /abandon endpoint's
    // 14 Nov comment calls out: Razorpay's order-status is eventually
    // consistent against their capture pipeline (~2-10s for UPI). A
    // captured payment is the ground truth that money's ours; the order
    // status just catches up. Previously this only looked at payments
    // when gateway.status was already "paid", so a verify that landed
    // in that lag window returned "attempted" and the client abandoned.
    const payments = await this.razorpay.fetchPayments(gatewayOrderId);
    const captured = payments.find((p) => p.status === "captured");

    if (!captured) {
      // No capture yet. If a payment is authorized (UPI's brief
      // pre-capture state) tell the client to wait rather than abandon;
      // the webhook will settle within seconds. Otherwise return the
      // gateway's own status.
      if (gateway.status === "paid") {
        // Razorpay says order is fully paid but no captured payment
        // entity — reconciliation glitch (client-reported 5 Nov 2026
        // "closed Razorpay without paying — order shows bought").
        console.error(
          JSON.stringify({ event: "payments.verify.no_captured_payment", gatewayOrderId, orderId: id, gatewayStatus: gateway.status }),
        );
      }
      const authorized = payments.find((p) => p.status === "authorized");
      if (authorized) return { status: "processing" as const };
      return { status: gateway.status };
    }

    // Captured payment in hand — settle regardless of gateway.status.
    try {
      const result = await this.settle(id, {
        method: captured.method ? `razorpay_${captured.method}` : "razorpay",
        providerPaymentId: captured.id ?? body?.razorpayPaymentId ?? null,
      });
      return { status: "paid" as const, transactionId: result.transactionId };
    } catch (error) {
      if (error instanceof PaymentConflictError) throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "paid_conflict" });
      if (error instanceof CheckoutError) throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "checkout_rejected" });
      throw error;
    }
  }

  /**
   * Admin "Reconcile with Razorpay" for a pending order. Same flow as the
   * buyer's /verify endpoint but open to admin on ANY pending order -- used
   * when a payment captured on Razorpay but our webhook never settled the
   * order (CSP misconfig swallowed the browser success callback, webhook
   * signature rejected, Razorpay webhook temporarily unreachable, etc).
   *
   * Reads the ACTUAL state from Razorpay, not any local flag. If any payment
   * on the order is captured for the right amount, the order gets marked
   * paid through the same markOrderPaid path the webhook uses (idempotent,
   * emails fire, settlement runs). If no capture is found, admin is told
   * exactly that so they can safely cancel instead.
   *
   * Idempotent: running this twice on an already-paid order returns {paid}
   * without a second settlement because markOrderPaid itself no-ops.
   */
  @Roles("admin")
  @Post("admin/orders/:id/reconcile-razorpay")
  async reconcileWithRazorpay(@Param("id") id: string) {
    const order = await getOrder(this.db, id);
    if (!order) throw new NotFoundException({ type: "about:blank", title: "Order not found", status: 404, code: "not_found" });
    if (order.status === "paid") return { status: "paid" as const, action: "already_paid" as const };
    if (order.status !== "pending") {
      throw new BadRequestException({
        type: "about:blank",
        title: `Order is "${order.status}", not "pending" -- reconcile only moves pending -> paid`,
        status: 409,
        code: "wrong_status",
      });
    }
    const gatewayOrderId = await providerOrderIdForOrder(this.db, id);
    if (!gatewayOrderId) {
      return {
        status: "pending" as const,
        action: "no_gateway_order" as const,
        message: "This order never opened a Razorpay session. Safe to cancel.",
      };
    }
    const gateway = await this.razorpay.fetchOrder(gatewayOrderId);
    const guard = this.amountGuard(gateway, order.totalPaise, gatewayOrderId);
    if (guard) throw guard;
    const captured = (await this.razorpay.fetchPayments(gatewayOrderId)).find((p) => p.status === "captured");
    if (!captured) {
      return {
        status: "pending" as const,
        action: "no_capture" as const,
        gatewayOrderId,
        gatewayStatus: gateway.status,
        message: "No captured payment on this Razorpay order. Nothing to settle -- safe to cancel.",
      };
    }
    try {
      const result = await this.settle(id, {
        method: captured.method ? `razorpay_${captured.method}` : "razorpay",
        providerPaymentId: captured.id ?? null,
      });
      return {
        status: "paid" as const,
        action: "settled" as const,
        transactionId: result.transactionId,
        providerPaymentId: captured.id,
      };
    } catch (error) {
      if (error instanceof PaymentConflictError) throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "paid_conflict" });
      if (error instanceof CheckoutError) throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "checkout_rejected" });
      throw error;
    }
  }

  /**
   * A paid order whose amount is not the amount we asked for never settles.
   * This is the check that makes trusting the gateway's status safe.
   *
   * Both sides are paise integers, so this is an exact comparison with no
   * rounding to reason about — the one thing Razorpay makes genuinely easier
   * than Cashfree, whose rupee decimals needed a dedicated module.
   *
   * `amount` is what we asked for and `amount_paid` is what was captured;
   * both have to agree with our own total, so a partial capture is refused
   * rather than settled as if it were the full price.
   */
  private amountGuard(gateway: RazorpayOrder, expectedPaise: number, gatewayOrderId: string): BadRequestException | null {
    if (gateway.status !== "paid") return null;
    if (gateway.amount === expectedPaise && gateway.amount_paid === expectedPaise) return null;
    // Loud on purpose: this is either a tampered order or a unit bug, and both need a human.
    console.error(
      JSON.stringify({
        event: "payments.amount_mismatch",
        gatewayOrderId,
        expectedPaise,
        reportedAmount: gateway.amount,
        reportedAmountPaid: gateway.amount_paid,
      }),
    );
    return new BadRequestException({ type: "about:blank", title: "Paid amount does not match the order", status: 409, code: "amount_mismatch" });
  }

  private async ownTopup(req: AuthenticatedRequest, id: string) {
    const topup = await getWalletTopup(this.db, id);
    // 404, not 403: don't confirm to a stranger that the id exists.
    if (!topup || topup.userId !== req.authUser.uid) throw new NotFoundException({ type: "about:blank", title: "Top-up not found", status: 404, code: "not_found" });
    return topup;
  }

  private async startAggregatorPayment(
    req: AuthenticatedRequest,
    amountPaise: number,
    kind: "topup" | "reservation",
  ) {
    const { topupId } = await createWalletTopup(this.db, {
      userId: req.authUser.uid,
      amountPaise,
    });
    const publicId = kind === "reservation" ? { paymentId: topupId } : { topupId };
    if (this.env.paymentsMode !== "razorpay") {
      return { mode: "simulated" as const, ...publicId, amountPaise };
    }

    const [user, gateway] = await Promise.all([
      getCurrentUser(this.db, req.authUser.uid, { touchLogin: false }),
      this.razorpay.createTopupOrder({ topupId, amountPaise, userId: req.authUser.uid }),
    ]);
    await attachTopupProviderOrder(this.db, topupId, gateway.id);
    return {
      mode: "razorpay" as const,
      ...publicId,
      keyId: this.razorpay.keyId,
      razorpayOrderId: gateway.id,
      amountPaise,
      currency: "INR",
      name: "GalleryZone",
      description:
        kind === "reservation"
          ? "Artwork reservation deposit and delivery"
          : "Add funds to your GalleryZone wallet",
      prefill: {
        name: user?.name ?? "",
        email: user?.email ?? "",
        contact: user?.phone ?? "",
      },
    };
  }

  private async verifyAggregatorPayment(
    req: AuthenticatedRequest,
    id: string,
    body: VerifyBody,
  ) {
    const topup = await this.ownTopup(req, id);
    if (topup.status === "paid") {
      return { status: "paid" as const, amountPaise: topup.amountPaise };
    }

    const gatewayOrderId = topup.providerOrderId ?? body?.razorpayOrderId ?? null;
    if (!gatewayOrderId) throw notStarted("reservation payment");
    if (
      body &&
      (body.razorpayOrderId !== gatewayOrderId ||
        !this.razorpay.verifyCheckoutSignature(body))
    ) {
      throw badSignature();
    }

    const gateway = await this.razorpay.fetchOrder(gatewayOrderId);
    const guard = this.amountGuard(gateway, topup.amountPaise, gatewayOrderId);
    if (guard) throw guard;
    if (gateway.status !== "paid") return { status: gateway.status };

    const payment = (await this.razorpay.fetchPayments(gatewayOrderId)).find(
      (candidate) => candidate.status === "captured",
    );
    const result = await markTopupPaid(this.db, id, {
      method: payment?.method ? `razorpay_${payment.method}` : "razorpay",
      providerPaymentId: payment?.id ?? body?.razorpayPaymentId ?? null,
    });
    void this.emails.walletTopupReceived(id).catch(this.emails.swallow("top-up receipt mail"));
    return { status: "paid" as const, amountPaise: result.amountPaise };
  }

  private async simulateAggregatorPayment(req: AuthenticatedRequest, id: string) {
    if (this.env.paymentsMode !== "simulated") {
      throw new ForbiddenException({
        type: "about:blank",
        title: "Simulated payment is disabled",
        status: 403,
        code: "payments_not_simulated",
      });
    }
    await this.ownTopup(req, id);
    const result = await markTopupPaid(this.db, id, {
      method: "simulated",
      providerPaymentId: null,
    });
    void this.emails.walletTopupReceived(id).catch(this.emails.swallow("top-up receipt mail"));
    return { status: "paid" as const, amountPaise: result.amountPaise };
  }

  @Roles("aggregator")
  @Post("aggregator/reservation-payments")
  async startReservationPayment(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(startWalletTopupInputSchema)) body: StartWalletTopupInput,
  ) {
    return this.startAggregatorPayment(req, body.amountPaise, "reservation");
  }

  @Roles("aggregator")
  @Post("aggregator/reservation-payments/:id/verify")
  verifyReservationPayment(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(verifySchema)) body: VerifyBody,
  ) {
    return this.verifyAggregatorPayment(req, id, body);
  }

  @Roles("aggregator")
  @Post("aggregator/reservation-payments/:id/simulate")
  simulateReservationPayment(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
  ) {
    return this.simulateAggregatorPayment(req, id);
  }

  // --- Remittance (cash-sale pay-in through Razorpay) ------------------------
  //
  // One remittance covers 1..N cash sales; `createRemittance` validates
  // ownership + payment route + unremitted state inside a transaction before
  // any gateway call. The flow mirrors reservation/topup payments: start →
  // Razorpay checkout → verify (or webhook) → markRemittancePaid. The verify
  // path trusts only our own re-read of the gateway order, and the amount
  // must match the remittance's own total paise.

  private async ownRemittance(req: AuthenticatedRequest, id: string) {
    const rem = await getRemittance(this.db, id);
    if (!rem || rem.aggregatorId !== req.authUser.uid) {
      throw new NotFoundException({ type: "about:blank", title: "Remittance not found", status: 404, code: "not_found" });
    }
    return rem;
  }

  @Roles("aggregator")
  @Post("aggregator/sales/remittance-payments")
  async startRemittance(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(z.object({ saleIds: z.array(z.string().min(1).max(60)).min(1).max(20) }).strict())) body: { saleIds: string[] },
  ) {
    try {
      const { remittanceId, amountPaise } = await createRemittance(this.db, { aggregatorId: req.authUser.uid, saleIds: body.saleIds });
      if (this.env.paymentsMode !== "razorpay") {
        return { mode: "simulated" as const, remittanceId, amountPaise };
      }
      const [user, gateway] = await Promise.all([
        getCurrentUser(this.db, req.authUser.uid, { touchLogin: false }),
        this.razorpay.createRemittanceOrder({ remittanceId, amountPaise, aggregatorId: req.authUser.uid }),
      ]);
      await attachRemittanceProviderOrder(this.db, remittanceId, gateway.id);
      return {
        mode: "razorpay" as const,
        remittanceId,
        keyId: this.razorpay.keyId,
        razorpayOrderId: gateway.id,
        amountPaise,
        currency: "INR",
        name: "GalleryZone",
        description: `Cash remittance (${body.saleIds.length} sale${body.saleIds.length > 1 ? "s" : ""})`,
        prefill: { name: user?.name ?? "", email: user?.email ?? "", contact: user?.phone ?? "" },
      };
    } catch (error) {
      if (error instanceof AggregatorRemittanceError) {
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 409, code: "remittance_rejected" });
      }
      throw error;
    }
  }

  @Roles("aggregator")
  @Post("aggregator/sales/remittance-payments/:id/verify")
  async verifyRemittance(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(verifySchema)) body: VerifyBody,
  ) {
    const rem = await this.ownRemittance(req, id);
    if (rem.status === "paid") return { status: "paid" as const, amountPaise: rem.amountPaise };

    const gatewayOrderId = rem.providerOrderId ?? body?.razorpayOrderId ?? null;
    if (!gatewayOrderId) throw notStarted("remittance");
    if (body && (body.razorpayOrderId !== gatewayOrderId || !this.razorpay.verifyCheckoutSignature(body))) {
      throw badSignature();
    }

    const gateway = await this.razorpay.fetchOrder(gatewayOrderId);
    const guard = this.amountGuard(gateway, rem.amountPaise, gatewayOrderId);
    if (guard) throw guard;
    if (gateway.status !== "paid") return { status: gateway.status };

    const payment = (await this.razorpay.fetchPayments(gatewayOrderId)).find((p) => p.status === "captured");
    const result = await markRemittancePaid(this.db, id, {
      method: payment?.method ? `razorpay_${payment.method}` : "razorpay",
      providerPaymentId: payment?.id ?? body?.razorpayPaymentId ?? null,
    });
    void this.emails.remittanceReceived(id).catch(this.emails.swallow("remittance receipt mail"));
    return { status: "paid" as const, amountPaise: result.amountPaise };
  }

  @Roles("aggregator")
  @Post("aggregator/sales/remittance-payments/:id/simulate")
  async simulateRemittance(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    if (this.env.paymentsMode !== "simulated") {
      throw new ForbiddenException({ type: "about:blank", title: "Simulated payment is disabled", status: 403, code: "payments_not_simulated" });
    }
    await this.ownRemittance(req, id);
    const result = await markRemittancePaid(this.db, id, { method: "simulated", providerPaymentId: null });
    void this.emails.remittanceReceived(id).catch(this.emails.swallow("remittance receipt mail"));
    return { status: "paid" as const, amountPaise: result.amountPaise };
  }

  // Wallet top-up endpoints were removed 28 Nov 2026 (audit 1.10) —
  // client killed the per-wallet pay flow on 18 Oct 2026 in favour of
  // per-reservation Razorpay payments (createReservationIntent). The
  // controller methods, zod schema, and public UI are all gone. The
  // webhook capture branch below (handleWalletTopupCapture) is retained
  // ONLY to drain any in-flight pending top-ups that may still have a
  // captured Razorpay payment arrive — once no pending top-ups remain
  // (check Firestore: no walletTopups doc with status=pending), that
  // branch + the db-layer createWalletTopup/getWalletTopup can be
  // removed too.

  /**
   * Razorpay → us. Always 200 once the signature checks out, so Razorpay stops
   * retrying; unknown events are acknowledged and ignored.
   *
   * The signature covers the RAW body, so the raw bytes are required —
   * re-serialised JSON will not match.
   */
  @Public()
  @SkipThrottle()
  @Post("payments/razorpay/webhook")
  @HttpCode(200)
  async webhook(@Req() req: Request & { rawBody?: Buffer }, @Headers("x-razorpay-signature") signature: string | undefined) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const check = classifyWebhook({
      source: "payments",
      rawBody: raw,
      // Razorpay signs the body alone — there is no timestamp header to pass.
      timestamp: undefined,
      signature,
      verify: (b, _t, s) => this.razorpay.verifyWebhookSignature(b, s),
    });
    // An unsigned probe is acknowledged and nothing is read from it; a wrong
    // signature is refused.
    if (check === "probe") return { received: true, matched: false };
    if (check === "rejected") throw invalidSignature();

    const event = req.body as WebhookEvent;
    const payment = event.payload?.payment?.entity;
    const orderEntity = event.payload?.order?.entity;
    const providerOrderId = payment?.order_id ?? orderEntity?.id ?? null;
    // The reported amount is checked against our own record before anything
    // settles. The order's own amount is preferred over the payment's, because
    // a partial capture reports less on the payment and must not settle.
    const reportedAmount = orderEntity?.amount ?? payment?.amount ?? null;

    // A wallet top-up is told apart from an artwork order by its note (or its gateway order id).
    const topupId =
      payment?.notes?.gzTopupId ?? orderEntity?.notes?.gzTopupId ?? (providerOrderId ? await topupIdForProviderOrder(this.db, providerOrderId) : null);
    if (topupId) return this.topupWebhook(event.event, topupId, { payment, reportedAmount, providerOrderId });

    // A cash-remittance payment carries its own note (gzRemittanceId). Same
    // idempotency rule as top-ups — a late webhook after verify already won
    // is a no-op inside markRemittancePaid.
    const remittanceId =
      payment?.notes?.gzRemittanceId ?? orderEntity?.notes?.gzRemittanceId ?? (providerOrderId ? await remittanceIdForProviderOrder(this.db, providerOrderId) : null);
    if (remittanceId) return this.remittanceWebhook(event.event, remittanceId, { payment, reportedAmount, providerOrderId });

    // A resale-ownership transfer fee carries gzTransferId. markTransferFeePaid
    // is idempotent on (transferId, paymentId) and no-ops when the verify
    // path already finalised it.
    const transferId =
      payment?.notes?.gzTransferId ?? orderEntity?.notes?.gzTransferId ?? (providerOrderId ? await transferIdForProviderOrder(this.db, providerOrderId) : null);
    if (transferId) return this.transferFeeWebhook(event.event, transferId, { payment, reportedAmount, providerOrderId });

    // An Oeuvre registration fee carries gzOeuvreArtworkId. Idempotent
    // on both the verify path and the webhook; marks the piece
    // fee-paid so the owner's "Submit for review" button unblocks.
    const oeuvreArtworkId =
      payment?.notes?.gzOeuvreArtworkId ?? orderEntity?.notes?.gzOeuvreArtworkId ?? null;
    if (oeuvreArtworkId) {
      if (event.event === "payment.captured" || event.event === "order.paid") {
        try {
          const { markOeuvreFeePaid } = await import("@galleryzone/db");
          await markOeuvreFeePaid(this.db, oeuvreArtworkId, payment?.id ?? "unknown");
          return { received: true, matched: true };
        } catch (error) {
          console.warn(`oeuvre fee webhook failed for ${oeuvreArtworkId}: ${String(error)}`);
        }
      }
      return { received: true, matched: true };
    }

    // An Oeuvre RESALE transfer fee carries gzOeuvreTransferId. markOeuvre
    // TransferFeePaid is idempotent on transferId and writes the one-row
    // OeuvreSettlement ledger entry inside the same transaction; a webhook
    // racing with the browser verify will no-op the second time.
    //
    // Also fire the oeuvreTransferFeePaid email dispatcher — on the webhook
    // path (late capture, browser closed) this is the ONLY way the recipient
    // gets told they can accept now. Keyed idempotency in deliver() means
    // a verify+webhook race won't double-send.
    const oeuvreTransferId =
      payment?.notes?.gzOeuvreTransferId ?? orderEntity?.notes?.gzOeuvreTransferId ?? null;
    if (oeuvreTransferId) {
      if (event.event === "payment.captured" || event.event === "order.paid") {
        try {
          const { markOeuvreTransferFeePaid } = await import("@galleryzone/db");
          await markOeuvreTransferFeePaid(this.db, oeuvreTransferId, payment?.id ?? "unknown");
          void this.emails
            .oeuvreTransferFeePaid({ transferId: oeuvreTransferId })
            .catch(this.emails.swallow("oeuvre transfer fee paid mail (webhook)"));
          return { received: true, matched: true };
        } catch (error) {
          console.warn(`oeuvre transfer fee webhook failed for ${oeuvreTransferId}: ${String(error)}`);
        }
      }
      return { received: true, matched: true };
    }

    // An aggregator-reservation payment intent (notes.gzIntentId). The finalize
    // transaction is idempotent — a late webhook after the browser already
    // verified safely becomes a no-op.
    const intentId =
      payment?.notes?.gzIntentId ?? orderEntity?.notes?.gzIntentId ?? (providerOrderId ? await intentIdForProviderOrder(this.db, providerOrderId) : null);
    if (intentId) return this.intentWebhook(event.event, intentId, { payment, reportedAmount });

    const noteOrderId = payment?.notes?.gzOrderId ?? orderEntity?.notes?.gzOrderId ?? null;
    const orderId = noteOrderId ?? (providerOrderId ? await orderIdForProviderOrder(this.db, providerOrderId) : null);
    if (!orderId) return { received: true, matched: false };

    switch (event.event) {
      case "payment.captured":
      case "order.paid": {
        const order = await getOrder(this.db, orderId);
        if (!order) return { received: true, matched: false };
        if (reportedAmount !== null && reportedAmount !== order.totalPaise) {
          console.error(
            JSON.stringify({ event: "payments.amount_mismatch", source: "webhook", providerOrderId, expectedPaise: order.totalPaise, reportedAmount }),
          );
          return { received: true, matched: false };
        }
        try {
          await this.settle(orderId, {
            method: payment?.method ? `razorpay_${payment.method}` : "razorpay",
            providerPaymentId: payment?.id ?? null,
            rawWebhookPayload: event,
            // Razorpay reports the actual fee + GST on the payment entity
            // (paise). This is the only place these numbers reach us —
            // /verify runs before the fee is finalized. See
            // `docs/audit/audit-report-30oct2026.md` item #4.
            gatewayFeeActualPaise: typeof payment?.fee === "number" ? payment.fee : null,
            gatewayFeeGstActualPaise: typeof payment?.tax === "number" ? payment.tax : null,
          });
        } catch (error) {
          // A cancelled order that later gets a capture is money sitting
          // in Razorpay escrow with no paid order to match it to -- the
          // /abandon or sweep path raced the webhook. Record an orphan
          // payment row so admin reconciles rather than finding it by
          // grepping logs, and send an alert mail. Idempotent on
          // providerPaymentId: a Razorpay webhook retry writes the same
          // row, not a second one. Client incident: 11 Dec 2026 am,
          // ₹292.22 UPI from Y.SAI PAWAN for "The devine ocean" sat
          // unmatched until the client noticed by hand.
          if (error instanceof PaymentConflictError) {
            // Recorded and handled. A refund that failed answers 503 so Razorpay retries it.
            if (!error.refunded && error.providerPaymentId) {
              throw new ServiceUnavailableException({ type: "about:blank", title: "Refund pending", status: 503, code: "refund_failed" });
            }
            break;
          }
          if (!(error instanceof CheckoutError)) throw error;
          console.error(
            JSON.stringify({
              event: "payments.orphan_capture",
              orderId,
              providerOrderId,
              providerPaymentId: payment?.id ?? null,
              amountPaise: reportedAmount,
              reason: String(error),
            }),
          );
          try {
            await recordOrphanPayment(this.db, {
              orderId,
              customerId: order.customerId,
              artworkId: order.artworkId,
              providerOrderId,
              providerPaymentId: payment?.id ?? null,
              amountPaise: reportedAmount ?? order.totalPaise,
              method: payment?.method ? `razorpay_${payment.method}` : "razorpay",
              rawPayload: event,
            });
          } catch (recordErr) {
            console.error(
              JSON.stringify({
                event: "payments.orphan_capture.record_failed",
                orderId,
                error: String(recordErr),
              }),
            );
          }
          void this.emails
            .orphanPaymentDetected({
              orderId,
              customerId: order.customerId,
              artworkId: order.artworkId,
              amountPaise: reportedAmount ?? order.totalPaise,
              providerPaymentId: payment?.id ?? null,
            })
            .catch(this.emails.swallow("orphan payment alert"));
        }
        break;
      }
      case "payment.failed": {
        await markPaymentFailed(this.db, orderId, { providerPaymentId: payment?.id ?? null, rawWebhookPayload: event });
        // The buyer reached the gateway and it declined. Saying nothing means
        // the cart simply dies; they often don't realise it didn't go through.
        const failed = await getOrder(this.db, orderId);
        if (failed) {
          void this.emails
            .paymentFailed({ orderId, customerId: failed.customerId, title: failed.artwork?.title ?? "your artwork", totalPaise: failed.totalPaise })
            .catch(this.emails.swallow("payment failed mail"));
        }
        break;
      }
      default:
        break;
    }
    return { received: true, matched: true };
  }

  private async intentWebhook(
    event: string,
    intentId: string,
    ctx: { payment: { id?: string; method?: string } | undefined; reportedAmount: number | null },
  ) {
    try {
      if (event !== "payment.captured" && event !== "order.paid") {
        // payment.failed etc — nothing to do. The intent either sits in
        // `created` (buyer never paid; TTL expires it) or is already settled.
        return { received: true, matched: true };
      }
      const intent = await getReservationIntent(this.db, intentId);
      if (!intent) return { received: true, matched: false };
      if (intent.status === "finalized" || intent.status === "refunded") {
        // Browser verify already won the race. Nothing to do.
        return { received: true, matched: true };
      }
      if (ctx.reportedAmount !== null && ctx.reportedAmount !== intent.totalPayablePaise) {
        console.error(JSON.stringify({ event: "payments.amount_mismatch", source: "webhook_intent", intentId, expectedPaise: intent.totalPayablePaise, reportedAmount: ctx.reportedAmount }));
        return { received: true, matched: false };
      }
      const providerPaymentId = ctx.payment?.id ?? null;
      if (!providerPaymentId) return { received: true, matched: false };
      const outcome = await finalizeReservationIntent(this.db, {
        intentId,
        aggregatorId: intent.aggregatorId,
        providerPaymentId,
      });
      if (outcome.kind === "needs_refund") {
        try {
          const refund = await this.razorpay.createRefund({
            providerPaymentId,
            amountPaise: intent.totalPayablePaise,
            receipt: `refund-${intentId}`.slice(0, 40),
            notes: { gzIntentId: intentId, reason: outcome.reason.slice(0, 200), source: "webhook" },
          });
          await markIntentRefunded(this.db, intentId, refund.id);
          void this.emails.reservationRefunded(intentId).catch(this.emails.swallow("reservation refunded mail"));
        } catch (error) {
          // They have paid and have nothing: a person has to finish this. The webhook still fails, so Razorpay retries it.
          void this.emails.refundFailed(intentId, String(error)).catch(this.emails.swallow("refund failed mail"));
          throw error;
        }
      } else if (outcome.kind === "finalized") {
        void this.emails.holdingReservedById(outcome.holdingId).catch(this.emails.swallow("holding reserved mail"));
        void bookInboundShipment(this.db, outcome.holdingId, intent.artworkId, intent.aggregatorId, this.ewayBill).catch(async (err) => {
          console.error(JSON.stringify({ event: "shiprocket.inbound.failed", holdingId: outcome.holdingId, error: String(err) }));
          await enqueueShipmentBooking(this.db, {
            kind: "inbound",
            subjectId: outcome.holdingId,
            error: String(err),
          }).catch(() => {});
        });
      }
    } catch (error) {
      if (!(error instanceof ReservationIntentError)) throw error;
    }
    return { received: true, matched: true };
  }

  private async remittanceWebhook(
    event: string,
    remittanceId: string,
    ctx: { payment: { id?: string; method?: string } | undefined; reportedAmount: number | null; providerOrderId: string | null },
  ) {
    try {
      if (event === "payment.captured" || event === "order.paid") {
        const rem = await getRemittance(this.db, remittanceId);
        if (!rem) return { received: true, matched: false };
        if (ctx.reportedAmount !== null && ctx.reportedAmount !== rem.amountPaise) {
          console.error(
            JSON.stringify({
              event: "payments.amount_mismatch",
              source: "webhook_remittance",
              providerOrderId: ctx.providerOrderId,
              expectedPaise: rem.amountPaise,
              reportedAmount: ctx.reportedAmount,
            }),
          );
          return { received: true, matched: false };
        }
        await markRemittancePaid(this.db, remittanceId, {
          method: ctx.payment?.method ? `razorpay_${ctx.payment.method}` : "razorpay",
          providerPaymentId: ctx.payment?.id ?? null,
        });
        void this.emails.remittanceReceived(remittanceId).catch(this.emails.swallow("remittance receipt mail"));
      } else if (event === "payment.failed") {
        await markRemittanceFailed(this.db, remittanceId, { providerPaymentId: ctx.payment?.id ?? null });
      }
    } catch (error) {
      // An unknown remittance id is an operator problem, not a retry loop.
      if (!(error instanceof AggregatorRemittanceError)) throw error;
    }
    return { received: true, matched: true };
  }

  private async transferFeeWebhook(
    event: string,
    transferId: string,
    ctx: { payment: { id?: string; method?: string } | undefined; reportedAmount: number | null; providerOrderId: string | null },
  ) {
    try {
      if (event !== "payment.captured" && event !== "order.paid") {
        // payment.failed: the state machine leaves the transfer in
        // awaiting_payment; the sender can retry from the pay screen.
        return { received: true, matched: true };
      }
      if (!ctx.payment?.id) return { received: true, matched: false };
      await markTransferFeePaid(this.db, {
        transferId,
        providerPaymentId: ctx.payment.id,
        reportedAmountPaise: ctx.reportedAmount,
      });
      this.cache.clear();
    } catch (error) {
      // An unknown transfer id, a wrong amount, or an already-accepted
      // transfer — anything that is an operator / replay case, not a
      // retry loop. The webhook stays 200.
      if (!(error instanceof OwnershipNotFoundError) && !(error instanceof OwnershipConflictError)) throw error;
    }
    return { received: true, matched: true };
  }

  private async topupWebhook(
    event: string,
    topupId: string,
    ctx: { payment: { id?: string; method?: string } | undefined; reportedAmount: number | null; providerOrderId: string | null },
  ) {
    try {
      if (event === "payment.captured" || event === "order.paid") {
        const topup = await getWalletTopup(this.db, topupId);
        if (!topup) return { received: true, matched: false };
        if (ctx.reportedAmount !== null && ctx.reportedAmount !== topup.amountPaise) {
          console.error(
            JSON.stringify({
              event: "payments.amount_mismatch",
              source: "webhook_topup",
              providerOrderId: ctx.providerOrderId,
              expectedPaise: topup.amountPaise,
              reportedAmount: ctx.reportedAmount,
            }),
          );
          return { received: true, matched: false };
        }
        await markTopupPaid(this.db, topupId, {
          method: ctx.payment?.method ? `razorpay_${ctx.payment.method}` : "razorpay",
          providerPaymentId: ctx.payment?.id ?? null,
        });
        void this.emails.walletTopupReceived(topupId).catch(this.emails.swallow("top-up receipt mail"));
      } else if (event === "payment.failed") {
        await markTopupFailed(this.db, topupId, { providerPaymentId: ctx.payment?.id ?? null });
      }
    } catch (error) {
      // An unknown top-up id is an operator problem, not a retry loop.
      if (!(error instanceof WalletTopupError)) throw error;
    }
    return { received: true, matched: true };
  }
}
