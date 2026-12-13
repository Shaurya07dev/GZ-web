import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { abandonPendingOrder, extendHoldForPayment, listCustomerOrders, listPaymentConflicts, listReconciliationFlags, getOrder, providerOrderIdForOrder, repricePendingOrder, sweepStalePendingOrders, type Db } from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Razorpay } from "./payments/razorpay.ts";
import { resolveShippingQuote } from "./shipping-quote.ts";

@Controller("v1")
export class OrderListingsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly razorpay: Razorpay,
  ) {}

  /**
   * Payments captured for a piece the order could no longer have, with how each
   * refund stands (BH-02). Lives here because this controller is registered
   * before AdminOrdersController, whose "admin/orders/:id" would otherwise
   * take the path.
   */
  @Roles("admin")
  @Get("admin/orders/conflicts")
  conflicts() {
    return listPaymentConflicts(this.db);
  }

  /** Sales whose follow-up bookkeeping failed, such as a coupon redemption after capture (BH-19). */
  @Roles("admin")
  @Get("admin/reconciliation-flags")
  reconciliationFlags() {
    return listReconciliationFlags(this.db);
  }

  @Roles("customer")
  @Get("orders")
  async listMine(@Req() req: AuthenticatedRequest) {
    // Lazy cleanup: sweep stale pending orders into abandoned+back-to-cart
    // on every list fetch. Pre-check each order with Razorpay before
    // abandoning — client incident 14 Nov 2026 pm had a stale pending row
    // whose money was already captured on Razorpay's side; the old sweep
    // raced the webhook and cancelled the order while the money sat.
    await sweepStalePendingOrders(this.db, req.authUser.uid, {
      hasCapturedPayment: async (providerOrderId: string) => {
        const payments = await this.razorpay.fetchPayments(providerOrderId);
        // Include "authorized" alongside "captured" -- UPI payments pass
        // through authorized for a handful of seconds before the state
        // flips, and treating authorized as abandoned is what caused
        // the 11 Dec 2026 orphan payment. See /abandon's own note.
        return payments.some((p) => p.status === "captured" || p.status === "authorized");
      },
    }).catch(() => undefined);
    return listCustomerOrders(this.db, req.authUser.uid);
  }

  @Roles("customer")
  @Get("orders/:id")
  async get(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const order = await getOrder(this.db, id);
    // 404 rather than 403, like the payment routes: a stranger must not be
    // able to tell an order id apart from one that does not exist. The order
    // carries the buyer's addressId and what they paid, so this read has to
    // be scoped to its own customer.
    if (!order || order.customerId !== req.authUser.uid) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }

    // Re-price pending orders on view so the detail page shows what the
    // buyer will ACTUALLY be charged when they click "Complete payment",
    // not a snapshot frozen the day the order was created. Client flag
    // 14 Nov 2026: an 8-Nov pending order showed ₹165.50 (old flat-₹25
    // delivery + old fee formula) in the detail page's price-breakdown
    // but /payment/session re-priced on resume and opened Razorpay at
    // the current amount — breadcrumb mismatch.
    //
    // repricePendingOrder is idempotent (same inputs → no write) and
    // trusts the order's stored shippingQuote when present. For old
    // orders with a null snapshot (pre-Shiprocket), we pass a fresh
    // quote so the displayed number reflects live reality.
    // NOTE: pending orders are no longer visible in the orders list (see
    // listCustomerOrders filter). But a direct link to the detail page still
    // works for the checkout retry UX — if the buyer somehow lands here with
    // a pending order, the re-price below ensures the number they see is
    // the number /payment/session will charge.
    if (order.status === "pending") {
      const fresh = order.shippingQuote
        ? { quote: undefined, reason: undefined }
        : await resolveShippingQuote(this.db, {
            artworkId: order.artworkId,
            addressId: order.addressId,
            customerId: req.authUser.uid,
          }).catch(() => ({ quote: undefined, reason: undefined }));
      await repricePendingOrder({
        db: this.db,
        orderId: id,
        ...(fresh.quote ? { deliveryQuote: fresh.quote } : {}),
      }).catch(() => undefined);
      // Re-read with the (possibly updated) numbers so the response
      // matches what /payment/session will charge.
      const refreshed = await getOrder(this.db, id);
      return refreshed ?? order;
    }
    return order;
  }

  /**
   * Called by the web + mobile clients when the buyer closes Razorpay
   * without paying. Cancels the pending order and drops the artwork back
   * into the buyer's cart, so the orders history stays a list of real
   * purchases rather than a graveyard of abandoned checkouts (client flag
   * 14 Nov 2026).
   *
   * CRITICAL (client flag 14 Nov 2026 pm): the client wrote in after a real
   * payment was captured by Razorpay but the order showed as "cancelled"
   * in the UI. Root cause: the mobile/web client called /abandon right
   * after /payment/verify returned a non-"paid" status — but Razorpay's
   * order-status is eventually consistent on their side; a successful
   * capture can read back as "attempted" for up to a few seconds before
   * flipping to "paid". Our abandon then raced the webhook, we cancelled,
   * the real webhook arrived to a cancelled order, state machine refused
   * cancelled → paid, money captured by Razorpay sat with no paid order.
   *
   * Hard rule: before we cancel, DOUBLE-CHECK with Razorpay. If any
   * payment under the order is captured, refuse to abandon and let the
   * webhook settle. Idempotent + silent on non-pending orders stays.
   */
  @Roles("customer")
  @HttpCode(204)
  @Post("orders/:id/abandon")
  async abandon(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const providerOrderId = await providerOrderIdForOrder(this.db, id);
    if (providerOrderId) {
      try {
        const payments = await this.razorpay.fetchPayments(providerOrderId);
        // "captured" means money is in our escrow -- obvious no-cancel.
        // "authorized" is the state a UPI payment sits in for a few
        // seconds BEFORE the capture flips the state (PhonePe success
        // screen is visible to the buyer well before Razorpay propagates
        // the capture). Treating "authorized" as cancellable was the
        // 11 Dec 2026 "The devine ocean" orphan-payment root cause --
        // our abandon happened at authorized time and the webhook
        // arrived against a now-cancelled order. Keep it conservative.
        const committed = payments.find((p) => p.status === "captured" || p.status === "authorized");
        if (committed) {
          // Payment is captured OR authorized. Do NOT abandon -- the
          // webhook will settle this into "paid" within seconds.
          // Returning 204 silently so the client flow doesn't spin on an
          // error; the buyer sees "paid" on the next order list fetch.
          // Meanwhile keep the piece held for them (BH-02).
          const order = await getOrder(this.db, id);
          if (order && order.customerId === req.authUser.uid && order.status === "pending") {
            await extendHoldForPayment(this.db, order.artworkId, order.customerId);
          }
          console.warn(
            JSON.stringify({
              event: "orders.abandon.refused_payment_committed",
              orderId: id,
              providerOrderId,
              razorpayPaymentId: committed.id,
              razorpayStatus: committed.status,
            }),
          );
          return;
        }
      } catch (error) {
        // If Razorpay is unreachable, be conservative: do NOT abandon.
        // Better a pending order the sweeper picks up in 30 min than a
        // cancelled one with real money sitting in Razorpay.
        console.error(
          JSON.stringify({
            event: "orders.abandon.razorpay_check_failed",
            orderId: id,
            error: String(error),
          }),
        );
        return;
      }
    }
    await abandonPendingOrder(this.db, id, req.authUser.uid);
  }
}
