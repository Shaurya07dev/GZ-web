// Run: npm run test:emulator
//
// BH-01: a pending order that is resumed (a second createOrder for the same
// piece, or a payment session opened later) goes through the same for-sale
// and hold checks as a new one, and two quick taps open one order, not two.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { CheckoutError, createOrder, reclaimPendingOrder } from "./checkout.ts";
import { artworkReservationRef, type ArtworkReservationDoc } from "./artwork-reservations.ts";
import { Collections } from "./collections.ts";
import { appendArtworkStatus } from "./listing-projection.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedUser } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

let keySeq = 0;
const key = () => `idem-${Date.now()}-${keySeq++}`;

async function setup() {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const alice = await seedUser(db);
  const bob = await seedUser(db);
  return { artworkId, alice, bob };
}

const order = (customer: { uid: string; addressId: string }, artworkId: string) =>
  createOrder({ db, customerId: customer.uid, artworkId, addressId: customer.addressId, idempotencyKey: key() });

async function pendingOrdersFor(customerId: string, artworkId: string) {
  const snap = await db
    .collection(Collections.orders)
    .where("customerId", "==", customerId)
    .where("artworkId", "==", artworkId)
    .where("status", "==", "pending")
    .get();
  return snap.docs.map((d) => d.id);
}

async function expireHold(artworkId: string) {
  await artworkReservationRef(db, artworkId).update({ expiresAt: new Date(Date.now() - 1000) });
}

test("resuming a pending order after the piece sold to another buyer is refused", async () => {
  const { artworkId, alice } = await setup();
  const { orderId } = await order(alice, artworkId);

  // Another collector bought it in the meantime (markOrderPaid's own status write).
  await appendArtworkStatus(db, artworkId, { status: "sold", changedBy: null, reason: "order:someone-else" });

  await assert.rejects(order(alice, artworkId), (e) => e instanceof CheckoutError && /not available/.test(e.message), "createOrder's resume path re-checks");
  await assert.rejects(reclaimPendingOrder(db, orderId, alice.uid), (e) => e instanceof CheckoutError && /not available/.test(e.message), "the payment session re-checks");
});

test("resuming while another collector holds the piece is refused", async () => {
  const { artworkId, alice, bob } = await setup();
  const { orderId } = await order(alice, artworkId);

  // Alice's hold runs out and Bob reaches checkout.
  await expireHold(artworkId);
  await order(bob, artworkId);

  await assert.rejects(order(alice, artworkId), (e) => e instanceof CheckoutError && /Another collector/.test(e.message));
  await assert.rejects(reclaimPendingOrder(db, orderId, alice.uid), (e) => e instanceof CheckoutError && /Another collector/.test(e.message));
  const hold = (await artworkReservationRef(db, artworkId).get()).data() as ArtworkReservationDoc;
  assert.equal(hold.customerId, bob.uid, "Bob keeps his hold");
});

test("a resumed order renews the buyer's own lapsed hold", async () => {
  const { artworkId, alice } = await setup();
  const first = await order(alice, artworkId);
  await expireHold(artworkId);

  await reclaimPendingOrder(db, first.orderId, alice.uid);
  const hold = (await artworkReservationRef(db, artworkId).get()).data() as ArtworkReservationDoc;
  assert.equal(hold.customerId, alice.uid);
  assert.ok(hold.expiresAt.toMillis() > Date.now(), "the hold is live again");

  const again = await order(alice, artworkId);
  assert.equal(again.orderId, first.orderId, "the same pending order comes back");
});

test("two concurrent createOrder calls give one pending order", async () => {
  const { artworkId, alice } = await setup();

  const results = await Promise.allSettled([order(alice, artworkId), order(alice, artworkId)]);

  // The second tap may be told to try again (the emulator sometimes aborts a
  // contended transaction). What it must never do is open a second order.
  const opened = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.orderId] : []));
  assert.ok(opened.length >= 1, "at least one tap gets an order");
  for (const r of results) {
    if (r.status === "fulfilled") continue;
    const contention = r.reason instanceof CheckoutError || r.reason?.code === 10 || r.reason?.code === 3;
    assert.ok(contention, `unexpected failure: ${r.reason}`);
  }
  const pending = await pendingOrdersFor(alice.uid, artworkId);
  assert.equal(pending.length, 1, "exactly one pending order exists");
  assert.ok(opened.every((id) => id === pending[0]), "every successful tap lands on that order");
});
