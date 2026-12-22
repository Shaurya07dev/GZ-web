import type { Order } from "@/types/order";
import { http, isApiError } from "@/lib/api";
import { toOrder, type OrderDto } from "@/lib/api-mappers";
import { PaymentDismissedError, openRazorpayCheckout, type RazorpaySession } from "@/lib/razorpay-checkout";

/** Poll /payment/verify up to 10 times (≈20s with 2s backoff) while the
 *  server reports "processing" — i.e. Razorpay has an authorized payment
 *  but hasn't flipped the order to "paid" yet. This is the UPI
 *  pre-capture window; without a poll the client used to hear
 *  "attempted" once and abandon the order, bouncing the buyer back to
 *  checkout even though their payment had captured on Razorpay's side
 *  (client-reported 22 Dec 2026). "paid" and any other status exit
 *  immediately; only "processing" keeps us waiting. */
async function verifyWithPolling(base: string, body: unknown): Promise<{ status: string }> {
  let last: { status: string } = { status: "pending" };
  for (let i = 0; i < 10; i++) {
    last = await http.post<{ status: string }>(`${base}/payment/verify`, body);
    if (last.status !== "processing") return last;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return last;
}

// Real checkout against the API. Money is computed server-side from the
// artwork's pricing doc and the active rate config (packages/domain) — the
// order record the customer sees is exactly what the ledger was posted
// from, so the review-step preview (lib/pricing.ts) and the receipt agree
// by construction as long as the two engines share their constants.

export interface CreateOrderPayload {
  artworkId: string;
  addressId: string;
  /** Optional discount code the buyer entered; the API re-validates. */
  couponCode?: string;
}

export interface CouponApplyResult {
  code: string;
  discountPaise: number;
  kind: "percent" | "flat";
  value: number;
}

export const couponService = {
  apply: (input: { code: string; artworkId: string }): Promise<CouponApplyResult> =>
    http.post<CouponApplyResult>("/v1/coupons/apply", input),
};

export const orderService = {
  list: async (): Promise<Order[]> => {
    const orders = await http.get<OrderDto[]>("/v1/orders");
    return orders.map(toOrder).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  get: async (id: string): Promise<Order | undefined> => {
    try {
      return toOrder(await http.get<OrderDto>(`/v1/orders/${encodeURIComponent(id)}`));
    } catch (error) {
      if (isApiError(error, 404)) return undefined;
      throw error;
    }
  },

  // 1. create the order (pending)  2. ask the API for a payment session
  // 3a. Razorpay: run the payment flow, then ask the API to confirm. The API
  //     re-reads the order from Razorpay and marks it paid only if Razorpay
  //     itself says paid for the right amount — the signed payload we forward
  //     is checked too, but it is never sufficient on its own (the webhook
  //     does the same independently, idempotently)
  // 3b. simulated (PAYMENTS_MODE=simulated on the API): the customer's own
  //     simulate-payment call — no money moves
  create: async (payload: CreateOrderPayload): Promise<Order> => {
    const { orderId } = await http.post<{ orderId: string; totalPaise: number }>("/v1/orders", {
      artworkId: payload.artworkId,
      addressId: payload.addressId,
      // One key per checkout attempt: a double-tap or retried request can't
      // create two orders (the API enforces uniqueness).
      idempotencyKey: crypto.randomUUID(),
      ...(payload.couponCode ? { couponCode: payload.couponCode } : {}),
    });
    const base = `/v1/orders/${encodeURIComponent(orderId)}`;
    const session = await http.post<{ mode: "simulated" } | RazorpaySession>(`${base}/payment/session`);
    if (session.mode === "razorpay") {
      const outcome = await openRazorpayCheckout(session);
      // Verified even when the modal was dismissed or reported a failure: it
      // can still have taken the payment (a UPI app completing out of band),
      // and the API's answer comes from Razorpay rather than from this browser.
      // Poll while the gateway is still finalising the capture (UPI's pre-
      // capture "authorized" window) — the 22 Dec 2026 bounce-back-to-checkout
      // bug was this call reading "attempted" once and giving up.
      const confirmed = await verifyWithPolling(base, outcome.success ?? undefined);
      if (confirmed.status !== "paid") {
        // Not paid, and the gateway said so. Abandon the pending order (so
        // the artwork bounces back to the buyer's cart instead of lingering
        // in their orders history) and raise PaymentDismissed. Client flag
        // 14 Nov 2026: pending orders are confusing dead weight. If a late
        // capture does land, the Razorpay webhook will still settle the
        // order — it just goes paid directly from the abandoned state.
        await http.post(`${base}/abandon`).catch(() => undefined);
        if (outcome.dismissed) throw new PaymentDismissedError();
        throw new Error(outcome.failureMessage ?? "The payment did not go through. Nothing was charged.");
      }
    } else {
      await http.post(`${base}/simulate-payment`);
    }
    const order = await orderService.get(orderId);
    if (!order) throw new Error("Order was created but could not be read back");
    if (order.status !== "paid") {
      await http.post(`${base}/abandon`).catch(() => undefined);
      throw new PaymentDismissedError();
    }
    return order;
  },

  /**
   * Resume a previously-created pending order's payment. Same flow as
   * create() minus the POST /v1/orders step — the order already exists,
   * we just re-open its Razorpay session and verify. Added 5 Nov 2026
   * after live QA found that a user who dismissed Razorpay had no way
   * to try paying again — the order sat in /account/orders forever.
   */
  resumePayment: async (orderId: string): Promise<Order> => {
    const base = `/v1/orders/${encodeURIComponent(orderId)}`;
    const session = await http.post<{ mode: "simulated" } | RazorpaySession>(`${base}/payment/session`);
    if (session.mode === "razorpay") {
      const outcome = await openRazorpayCheckout(session);
      const confirmed = await verifyWithPolling(base, outcome.success ?? undefined);
      if (confirmed.status !== "paid") {
        await http.post(`${base}/abandon`).catch(() => undefined);
        if (outcome.dismissed) throw new PaymentDismissedError();
        throw new Error(outcome.failureMessage ?? "The payment did not go through. Nothing was charged.");
      }
    } else {
      await http.post(`${base}/simulate-payment`);
    }
    const order = await orderService.get(orderId);
    if (!order) throw new Error("Order could not be re-read after payment");
    if (order.status !== "paid") {
      await http.post(`${base}/abandon`).catch(() => undefined);
      throw new PaymentDismissedError();
    }
    return order;
  },
};
