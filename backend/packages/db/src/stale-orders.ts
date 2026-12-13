// Cancels checkouts that were started and never paid (BH-01 item 4).
//
// The order list already sweeps a customer's own pending orders, but only when
// that customer opens it; one who never comes back keeps a pending order for
// ever, and it blocks the artist. This covers everybody.
//
// Cancelling a paid order loses a buyer their money, so it happens only when
// the gateway positively says no payment holds any.

import type { Firestore } from "firebase-admin/firestore";
import { readActiveReservation, RESERVATION_WINDOW_MS } from "./artwork-reservations.ts";
import { abandonPendingOrder, providerOrderIdForOrder } from "./checkout.ts";
import { Collections, type OrderDoc } from "./collections.ts";

/** How long past the checkout hold a pending order is left alone. */
export const STALE_ORDER_GRACE_MS = 15 * 60_000;

/** The two Razorpay reads the sweep makes. apps/api's Razorpay client fits. */
export interface PaymentGatewayReader {
  fetchPayments(providerOrderId: string): Promise<{ status: string }[]>;
  fetchOrder(providerOrderId: string): Promise<{ status: string }>;
}

async function mayHoldMoney(gateway: PaymentGatewayReader, providerOrderId: string): Promise<boolean> {
  const payments = await gateway.fetchPayments(providerOrderId);
  // The /abandon rule: "authorized" is a UPI payment a few seconds before capture.
  if (payments.some((p) => p.status === "captured" || p.status === "authorized")) return true;
  if (payments.length > 0) return false;
  // fetchPayments also answers [] when the request failed. fetchOrder throws then,
  // and "created" means nobody ever tried to pay.
  return (await gateway.fetchOrder(providerOrderId)).status !== "created";
}

/** Returns how many orders were cancelled. */
export async function cancelStalePendingOrders(db: Firestore, gateway: PaymentGatewayReader): Promise<number> {
  const cutoff = Date.now() - RESERVATION_WINDOW_MS - STALE_ORDER_GRACE_MS;
  // Status only, filtered here, so no new index: this sweep is what keeps the set small.
  const pending = await db.collection(Collections.orders).where("status", "==", "pending").get();
  let cancelled = 0;
  for (const doc of pending.docs) {
    const order = doc.data() as OrderDoc;
    if ((order.createdAt?.toMillis() ?? 0) > cutoff) continue;
    try {
      const providerOrderId = await providerOrderIdForOrder(db, doc.id);
      if (providerOrderId && (await mayHoldMoney(gateway, providerOrderId))) {
        console.warn(JSON.stringify({ event: "orders.sweep.refused_payment_committed", orderId: doc.id, providerOrderId }));
        continue;
      }
      // A live hold means this buyer is back in checkout (a payment session
      // renews it), or another collector holds the piece and cancelling would
      // drop their hold along with this order. Either way, a later tick.
      if (await readActiveReservation(db, order.artworkId)) continue;
      if ((await abandonPendingOrder(db, doc.id, order.customerId)).abandoned) cancelled += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "orders.sweep.failed", orderId: doc.id, error: String(error) }));
    }
  }
  return cancelled;
}
