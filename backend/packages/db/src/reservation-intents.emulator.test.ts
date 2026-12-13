// Run: npm run test:emulator
//
// BH-03: an aggregator's reservation and a buyer's checkout share one hold on
// the piece, so exactly one of them gets it.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createReservationIntent, finalizeReservationIntent, markIntentCancelled, ReservationIntentError } from "./reservation-intents.ts";
import { CheckoutError, createOrder, markOrderPaid, PaymentConflictError } from "./checkout.ts";
import { artworkReservationRef } from "./artwork-reservations.ts";
import { reserveHolding } from "./aggregator-flow.ts";
import { createWalletTopup, markTopupPaid } from "./wallet-topups.ts";
import { getWalletBalance } from "./wallets.ts";
import { Collections } from "./collections.ts";
import { latestStatusOf } from "./listing-projection.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("a paid reservation finalizes with its holding and ledger", async () => {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId, listingType: "marketplace_and_aggregator" });
  const gallery = await seedUser(db, { role: "aggregator" });
  const { intent } = await createReservationIntent(db, { aggregatorId: gallery.uid, artworkId, idempotencyKey: "idem-1" });

  const outcome = await finalizeReservationIntent(db, { intentId: intent.id, aggregatorId: gallery.uid, providerPaymentId: "pay_1" });

  assert.equal(outcome.kind, "finalized");
  assert.equal(await latestStatusOf(db, artworkId), "with_aggregator");
  // One account per type and owner, and the whole payment set aside in "held".
  const accounts = await db.collection(Collections.ledgerAccounts).where("ownerId", "==", gallery.uid).get();
  assert.deepEqual(accounts.docs.map((d) => d.get("type")).sort(), ["aggregator_held", "aggregator_payable"]);
  assert.equal((await getWalletBalance(db, "aggregator_held", gallery.uid)).balancePaise, intent.totalPayablePaise);
  assert.equal((await getWalletBalance(db, "aggregator_payable", gallery.uid)).balancePaise, 0);
});

async function setup() {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId, listingType: "marketplace_and_aggregator" });
  const buyer = await seedUser(db);
  const gallery = await seedUser(db, { role: "aggregator" });
  return { artworkId, buyer, gallery };
}

let seq = 0;
const key = () => `idem-${Date.now()}-${seq++}`;
const reserve = (aggregatorId: string, artworkId: string) => createReservationIntent(db, { aggregatorId, artworkId, idempotencyKey: key() });
const buy = (customer: { uid: string; addressId: string }, artworkId: string) =>
  createOrder({ db, customerId: customer.uid, artworkId, addressId: customer.addressId, idempotencyKey: key() });
const finalize = (intentId: string, aggregatorId: string) => finalizeReservationIntent(db, { intentId, aggregatorId, providerPaymentId: `pay_${intentId}` });
const holder = async (artworkId: string) => (await artworkReservationRef(db, artworkId).get()).get("customerId") as string | undefined;
const lapseHold = (artworkId: string) => artworkReservationRef(db, artworkId).update({ expiresAt: new Date(Date.now() - 1000) });

test("an aggregator reserve and a buyer checkout racing give exactly one winner", async () => {
  const { artworkId, buyer, gallery } = await setup();

  const [reserved, bought] = await Promise.allSettled([reserve(gallery.uid, artworkId), buy(buyer, artworkId)]);

  assert.equal([reserved, bought].filter((r) => r.status === "fulfilled").length, 1, "exactly one of them holds the piece");
  assert.equal(await holder(artworkId), reserved.status === "fulfilled" ? gallery.uid : buyer.uid);
});

test("a gallery that has paid takes the piece; buyers are refused and their late money refunded", async () => {
  const { artworkId, buyer, gallery } = await setup();
  const stale = await seedPendingOrder(db, { customerId: buyer.uid, artworkId, addressId: buyer.addressId });
  await artworkReservationRef(db, artworkId).delete();
  const { intent } = await reserve(gallery.uid, artworkId);
  await assert.rejects(buy(buyer, artworkId), (e) => e instanceof CheckoutError && /Another collector/.test(e.message));

  assert.equal((await finalize(intent.id, gallery.uid)).kind, "finalized");
  assert.equal(await holder(artworkId), undefined, "the holding replaces the hold");
  await assert.rejects(markOrderPaid(db, stale.orderId, { method: "razorpay_upi", providerPaymentId: "pay_late" }), PaymentConflictError);
});

test("a gallery payment that lands while a buyer holds the piece is refunded", async () => {
  const { artworkId, buyer, gallery } = await setup();
  const { intent } = await reserve(gallery.uid, artworkId);
  await lapseHold(artworkId);
  await buy(buyer, artworkId);

  assert.equal((await finalize(intent.id, gallery.uid)).kind, "needs_refund");
  assert.equal(await latestStatusOf(db, artworkId), "marketplace");
  assert.equal((await db.collection(Collections.aggregatorHoldings).get()).size, 0);
  assert.equal(await holder(artworkId), buyer.uid);
});

test("a refunded gallery payment releases the gallery's hold", async () => {
  const { artworkId, buyer, gallery } = await setup();
  const { intent } = await reserve(gallery.uid, artworkId);
  await db.collection(Collections.artworks).doc(artworkId).update({ listingType: "marketplace_only" });

  assert.equal((await finalize(intent.id, gallery.uid)).kind, "needs_refund");
  await buy(buyer, artworkId);
});

test("reserving is refused while a buyer holds the piece, and cancelling frees it", async () => {
  const { artworkId, buyer, gallery } = await setup();
  await buy(buyer, artworkId);
  await assert.rejects(reserve(gallery.uid, artworkId), ReservationIntentError);

  await lapseHold(artworkId);
  const { intent } = await reserve(gallery.uid, artworkId);
  await markIntentCancelled(db, intent.id, "closed the payment sheet");
  await buy(buyer, artworkId);
});

test("the wallet-balance reserve refuses a held piece too", async () => {
  const { artworkId, buyer, gallery } = await setup();
  const { topupId } = await createWalletTopup(db, { userId: gallery.uid, amountPaise: 50_000_000 });
  await markTopupPaid(db, topupId, { method: "simulated", providerPaymentId: null });
  await buy(buyer, artworkId);
  await assert.rejects(reserveHolding({ db, aggregatorId: gallery.uid, artworkId }), /completing checkout/);

  await lapseHold(artworkId);
  await reserveHolding({ db, aggregatorId: gallery.uid, artworkId });
  assert.equal(await latestStatusOf(db, artworkId), "with_aggregator");
  await assert.rejects(buy(buyer, artworkId), /not available/);
});
