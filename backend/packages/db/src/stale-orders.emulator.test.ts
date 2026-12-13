// BH-01 item 4: the sweep cancels unpaid checkouts and never one that may hold money.
// Razorpay is a stub here; nothing calls the real gateway.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import { artworkReservationRef, RESERVATION_WINDOW_MS } from "./artwork-reservations.ts";
import { Collections } from "./collections.ts";
import { cancelStalePendingOrders, STALE_ORDER_GRACE_MS, type PaymentGatewayReader } from "./stale-orders.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

const STALE_MS = RESERVATION_WINDOW_MS + STALE_ORDER_GRACE_MS + 60_000;

/** A pending order `ageMs` old whose hold has lapsed, optionally with a Razorpay order opened for it. */
async function pendingOrder(opts: { ageMs?: number; providerOrderId?: string } = {}) {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const buyer = await seedUser(db);
  const { orderId, idempotencyKey } = await seedPendingOrder(db, { customerId: buyer.uid, artworkId, addressId: buyer.addressId });
  await db.collection(Collections.orders).doc(orderId).update({ createdAt: Timestamp.fromMillis(Date.now() - (opts.ageMs ?? STALE_MS)) });
  await artworkReservationRef(db, artworkId).update({ expiresAt: new Date(Date.now() - 1000) });
  if (opts.providerOrderId) await db.collection(Collections.payments).doc(idempotencyKey).update({ providerOrderId: opts.providerOrderId });
  return { orderId, artworkId, buyer };
}

const statusOf = async (orderId: string) => (await db.collection(Collections.orders).doc(orderId).get()).data()!.status as string;

type Stub = { order: string; payments: string[] } | "down";
function gateway(stubs: Record<string, Stub>): PaymentGatewayReader {
  return {
    // Like the real client: a failed payments read is [], a failed order read throws.
    async fetchPayments(id) {
      const stub = stubs[id]!;
      return stub === "down" ? [] : stub.payments.map((status) => ({ status }));
    },
    async fetchOrder(id) {
      const stub = stubs[id]!;
      if (stub === "down") throw new Error("gateway unavailable");
      return { status: stub.order };
    },
  };
}

test("cancels unpaid orders older than the hold, and returns the piece to the cart", async () => {
  const neverOpened = await pendingOrder();
  const closedSheet = await pendingOrder({ providerOrderId: "order_created" });
  const failedPayment = await pendingOrder({ providerOrderId: "order_failed" });
  const fresh = await pendingOrder({ ageMs: RESERVATION_WINDOW_MS + 60_000 });

  const cancelled = await cancelStalePendingOrders(
    db,
    gateway({ order_created: { order: "created", payments: [] }, order_failed: { order: "attempted", payments: ["failed"] } }),
  );

  assert.equal(cancelled, 3);
  for (const { orderId } of [neverOpened, closedSheet, failedPayment]) assert.equal(await statusOf(orderId), "cancelled");
  assert.equal(await statusOf(fresh.orderId), "pending", "inside the grace period");
  const cart = await db.collection(Collections.carts).doc(neverOpened.buyer.uid).get();
  assert.deepEqual(cart.data()!.artworkIds, [neverOpened.artworkId]);
});

test("leaves every order that may hold money, or that it cannot check", async () => {
  const cases: Record<string, Stub> = {
    order_authorized: { order: "attempted", payments: ["failed", "authorized"] },
    order_captured: { order: "paid", payments: ["captured"] },
    order_paid_but_unlisted: { order: "paid", payments: [] },
    order_attempted_but_unlisted: { order: "attempted", payments: [] },
    order_unreachable: "down",
  };
  const orders = [];
  for (const providerOrderId of Object.keys(cases)) orders.push(await pendingOrder({ providerOrderId }));

  assert.equal(await cancelStalePendingOrders(db, gateway(cases)), 0);
  for (const { orderId } of orders) assert.equal(await statusOf(orderId), "pending");
});

test("waits while the piece has a live hold, and leaves that hold in place", async () => {
  const resumed = await pendingOrder();
  const heldByOther = await pendingOrder();
  const other = await seedUser(db);
  const live = new Date(Date.now() + 60_000);
  await artworkReservationRef(db, resumed.artworkId).update({ expiresAt: live });
  await artworkReservationRef(db, heldByOther.artworkId).update({ customerId: other.uid, expiresAt: live });

  assert.equal(await cancelStalePendingOrders(db, gateway({})), 0);
  assert.equal(await statusOf(resumed.orderId), "pending");
  assert.equal(await statusOf(heldByOther.orderId), "pending");
  assert.equal((await artworkReservationRef(db, heldByOther.artworkId).get()).data()!.customerId, other.uid);
});
