// Run: npm run test:emulator
//
// An admin refund undoes the sale (queue item 8).
//
// BH-02: a captured payment settles only while the piece is still this order's
// to buy. Otherwise the order is "paid_conflict", nothing is posted, and the
// money is refunded (Razorpay is a plain function here).

import assert from "node:assert/strict";
import { after, beforeEach, mock, test } from "node:test";
import { abandonPendingOrder, createOrder, markOrderPaid, markOrderRefunded, PaymentConflictError, refundPaymentConflict, type OnSettled, type PaymentCapture, type RefundPayment } from "./checkout.ts";
import { artworkReservationRef } from "./artwork-reservations.ts";
import { approveArtwork, markSoldElsewhere } from "./artist-artworks.ts";
import { artistSalesSoFar } from "./artist-sales.ts";
import { getCurrentOwner, initiateTransfer, listOwnershipEvents, recordSaleTransfer } from "./ownership.ts";
import { getWalletBalance } from "./wallets.ts";
import { advanceOrderStatus, listPaymentConflicts, listReconciliationFlags } from "./admin-orders.ts";
import { createCoupon, setCouponStatus } from "./coupons.ts";
import { getOrder, listArtistOrders } from "./order-listings.ts";
import { Collections, artworkOwnershipEventsCol, orderStatusEventsCol, type OrderDoc } from "./collections.ts";
import { appendArtworkStatus, latestStatusOf } from "./listing-projection.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser, TEST_RATES } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

let seq = 0;
const key = () => `idem-${Date.now()}-${seq++}`;
const upi = (paymentId: string): PaymentCapture => ({ method: "razorpay_upi", providerPaymentId: paymentId });

async function setup() {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const alice = await seedUser(db);
  const bob = await seedUser(db);
  return { artistId, artworkId, alice, bob };
}

const open = async (customer: { uid: string; addressId: string }, artworkId: string) =>
  (await createOrder({ db, customerId: customer.uid, artworkId, addressId: customer.addressId, idempotencyKey: key() })).orderId;

const expireHold = (artworkId: string) => artworkReservationRef(db, artworkId).update({ expiresAt: new Date(Date.now() - 1000) });
const orderDoc = async (orderId: string) => (await db.collection(Collections.orders).doc(orderId).get()).data() as OrderDoc;
const salesOf = async () => (await db.collection(Collections.artistSales).get()).docs.map((d) => d.id);
const ledgerOrders = async () => new Set((await db.collection(Collections.ledgerEntries).get()).docs.map((d) => d.get("relatedOrderId") as string));

/** A refund gateway that remembers what it was asked. */
function gateway(fail = false) {
  const calls: Parameters<RefundPayment>[0][] = [];
  const refund: RefundPayment = async (input) => {
    calls.push(input);
    if (fail) throw new Error("gateway down");
    return { id: `rfnd_${input.providerPaymentId}`, status: "processed" };
  };
  return { calls, refund };
}

async function conflictOf(promise: Promise<unknown>): Promise<PaymentConflictError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof PaymentConflictError, `expected a payment conflict, got ${error}`);
    return error;
  }
  assert.fail("expected a payment conflict, but the payment settled");
}

test("a late payment after another buyer already paid is refunded, not sold twice", async () => {
  const { artworkId, alice, bob } = await setup();
  const aliceOrder = await open(alice, artworkId);
  await expireHold(artworkId);
  const bobOrder = await open(bob, artworkId);
  await markOrderPaid(db, bobOrder, upi("pay_bob"));

  const conflict = await conflictOf(markOrderPaid(db, aliceOrder, upi("pay_alice")));
  const gw = gateway();
  await refundPaymentConflict(db, conflict, gw.refund);

  assert.deepEqual(await salesOf(), [`order:${bobOrder}`], "one sale only");
  assert.deepEqual([...(await ledgerOrders())], [bobOrder], "nothing was posted for the refused payment");
  const order = await orderDoc(aliceOrder);
  assert.equal(order.status, "paid_conflict");
  assert.equal(order.refundStatus, "processed");
  assert.equal(order.providerRefundId, "rfnd_pay_alice");
  assert.equal(gw.calls.length, 1);
  assert.equal(gw.calls[0]!.amountPaise, order.totalPaise);

  // The webhook arrives again: still a conflict, and nobody is refunded twice.
  const replay = await conflictOf(markOrderPaid(db, aliceOrder, upi("pay_alice")));
  assert.equal(replay.refunded, true);
  await refundPaymentConflict(db, replay, gw.refund);
  assert.equal(gw.calls.length, 1);

  assert.equal((await getOrder(db, aliceOrder))!.status, "cancelled", "clients never see a status they do not know");
  assert.deepEqual((await listPaymentConflicts(db)).map((r) => [r.orderId, r.refundStatus]), [[aliceOrder, "processed"]]);
});

test("a late UPI payment after /abandon with no competing buyer settles normally", async () => {
  const { artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  await abandonPendingOrder(db, orderId, alice.uid);

  await markOrderPaid(db, orderId, upi("pay_late"));

  const order = await orderDoc(orderId);
  assert.equal(order.status, "paid");
  assert.ok(order.settledAt);
  assert.equal(await latestStatusOf(db, artworkId), "sold");
  assert.deepEqual(await salesOf(), [`order:${orderId}`]);
  const payments = await db.collection(Collections.payments).where("orderId", "==", orderId).get();
  assert.equal(payments.docs[0]!.get("status"), "captured");
  assert.equal((await db.collection(artworkOwnershipEventsCol(artworkId)).get()).size, 1);
});

test("a piece sold elsewhere and paid late is refunded", async () => {
  const { artistId, artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  await abandonPendingOrder(db, orderId, alice.uid);
  await markSoldElsewhere(db, { artistId, artworkId, rates: TEST_RATES });

  const conflict = await conflictOf(markOrderPaid(db, orderId, upi("pay_late")));
  assert.match(conflict.reason, /sold the artwork elsewhere/);
  assert.equal((await orderDoc(orderId)).status, "paid_conflict");
  assert.deepEqual(await salesOf(), []);
  assert.equal(await latestStatusOf(db, artworkId), "sold_externally");
});

test("a piece at a gallery, or held by another collector, is refused", async () => {
  const { artworkId, alice, bob } = await setup();
  const atGallery = await seedPendingOrder(db, { customerId: alice.uid, artworkId, addressId: alice.addressId });
  await appendArtworkStatus(db, artworkId, { status: "with_aggregator", changedBy: null, reason: "holding:h1" });
  assert.match((await conflictOf(markOrderPaid(db, atGallery.orderId, upi("pay_1")))).reason, /gallery/);

  await appendArtworkStatus(db, artworkId, { status: "marketplace", changedBy: null, reason: null });
  const late = await seedPendingOrder(db, { customerId: alice.uid, artworkId, addressId: alice.addressId });
  await expireHold(artworkId);
  const bobOrder = await open(bob, artworkId); // Bob is on the payment sheet.
  assert.match((await conflictOf(markOrderPaid(db, late.orderId, upi("pay_2")))).reason, /completing checkout/);

  await markOrderPaid(db, bobOrder, upi("pay_bob"));
  assert.equal((await orderDoc(bobOrder)).status, "paid");
});

test("two buyers paying at once: one sale, one refund", async () => {
  const { artworkId, alice, bob } = await setup();
  const a = await seedPendingOrder(db, { customerId: alice.uid, artworkId, addressId: alice.addressId });
  const b = await seedPendingOrder(db, { customerId: bob.uid, artworkId, addressId: bob.addressId });
  await expireHold(artworkId);

  const pay = (orderId: string) => markOrderPaid(db, orderId, upi(`pay_${orderId}`));
  const results = await Promise.allSettled([pay(a.orderId), pay(b.orderId)]);
  // A transaction the emulator aborted is what Razorpay's webhook retry is for.
  for (const [i, r] of results.entries()) {
    if (r.status === "rejected" && !(r.reason instanceof PaymentConflictError)) await pay([a, b][i]!.orderId).catch(() => undefined);
  }

  const statuses = [(await orderDoc(a.orderId)).status, (await orderDoc(b.orderId)).status].sort();
  assert.deepEqual(statuses, ["paid", "paid_conflict"]);
  assert.equal((await salesOf()).length, 1);
});

test("a failed refund is recorded and can be retried", async () => {
  const { artworkId, alice } = await setup();
  const { orderId } = await seedPendingOrder(db, { customerId: alice.uid, artworkId, addressId: alice.addressId });
  await appendArtworkStatus(db, artworkId, { status: "sold", changedBy: null, reason: "order:someone-else" });

  const conflict = await conflictOf(markOrderPaid(db, orderId, upi("pay_1")));
  await refundPaymentConflict(db, conflict, gateway(true).refund);
  assert.equal(conflict.refunded, false);
  assert.equal((await orderDoc(orderId)).refundStatus, "failed");

  const retry = await conflictOf(markOrderPaid(db, orderId, upi("pay_1")));
  await refundPaymentConflict(db, retry, gateway().refund);
  assert.equal((await orderDoc(orderId)).refundStatus, "processed");
});

test("a second payment for a settled order is recorded as an orphan, and a refunded order stays refunded", async () => {
  const { artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  await markOrderPaid(db, orderId, upi("pay_1"));

  const again = await markOrderPaid(db, orderId, upi("pay_2"));
  assert.equal(again.orphanedPaymentId, "pay_2");
  assert.equal((await db.collection(Collections.orphanPayments).doc("pp_pay_2").get()).exists, true);
  assert.equal((await salesOf()).length, 1);

  // An admin refund moves it to "cancelled"; a replayed capture must not bring it back.
  await db.collection(Collections.orders).doc(orderId).update({ status: "cancelled", refundedAt: new Date(), providerRefundId: "rfnd_admin" });
  assert.equal((await conflictOf(markOrderPaid(db, orderId, upi("pay_1")))).refunded, true);
  assert.equal((await orderDoc(orderId)).status, "cancelled");
});

test("verify and the webhook racing give one paid event and one mail", async () => {
  const { artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  const mail = mock.fn<OnSettled>();

  const verify = () => markOrderPaid(db, orderId, upi("pay_1"), mail);
  const webhook = () => markOrderPaid(db, orderId, { ...upi("pay_1"), gatewayFeeActualPaise: 236 }, mail);
  const results = await Promise.allSettled([verify(), webhook()]);
  // A transaction the emulator aborted is what Razorpay's webhook retry is for.
  if (results.some((r) => r.status === "rejected")) await webhook();

  assert.equal(mail.mock.callCount(), 1);
  const events = await db.collection(orderStatusEventsCol(orderId)).where("status", "==", "paid").get();
  assert.equal(events.size, 1, "one paid event");
  assert.deepEqual(await salesOf(), [`order:${orderId}`]);
  assert.equal((await db.collection(artworkOwnershipEventsCol(artworkId)).get()).size, 1);
  // A later webhook still records the fee, and stays quiet.
  await webhook();
  assert.equal(mail.mock.callCount(), 1);
  const payment = await db.collection(Collections.payments).where("orderId", "==", orderId).get();
  assert.equal(payment.docs[0]!.get("gatewayFeeActualPaise"), 236);
});

test("abandoning a settled order, or somebody else's hold, does nothing", async () => {
  const { artworkId, alice, bob } = await setup();
  const aliceOrder = await open(alice, artworkId);
  await expireHold(artworkId);
  const bobOrder = await open(bob, artworkId);

  await abandonPendingOrder(db, aliceOrder, alice.uid);
  assert.equal((await artworkReservationRef(db, artworkId).get()).get("customerId"), bob.uid, "Bob keeps his hold");

  await markOrderPaid(db, bobOrder, upi("pay_bob"));
  assert.deepEqual(await abandonPendingOrder(db, bobOrder, bob.uid), { abandoned: false });
  assert.equal((await orderDoc(bobOrder)).status, "paid");
});

test("an admin cannot set paid_conflict by hand", async () => {
  const { artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  await assert.rejects(advanceOrderStatus(db, orderId, "paid_conflict"), /recorded only by the payment/);
});

test("a coupon redemption that fails after capture is flagged for the admin, and the sale stands", async () => {
  const { artworkId, alice } = await setup();
  const day = 86_400_000;
  await createCoupon(
    db,
    { code: "late10", kind: "flat", value: 10_000, minOrderPaise: null, maxDiscountPaise: null, validFrom: new Date(Date.now() - day), validUntil: new Date(Date.now() + day), usageCap: null, perUserCap: null, scope: "both", artistIds: null },
    "admin-1",
  );
  const { orderId } = await createOrder({ db, customerId: alice.uid, artworkId, addressId: alice.addressId, idempotencyKey: key(), couponCode: "late10", couponDiscountPaise: 10_000 });
  await setCouponStatus(db, "late10", "paused");

  await markOrderPaid(db, orderId, upi("pay_alice"));
  await markOrderPaid(db, orderId, upi("pay_alice")); // a replayed webhook adds nothing

  assert.equal((await orderDoc(orderId)).status, "paid");
  const flags = await listReconciliationFlags(db);
  assert.equal(flags.length, 1);
  assert.equal(flags[0]!.orderId, orderId);
  assert.equal(flags[0]!.couponCode, "late10");
  assert.equal(flags[0]!.discountPaise, 10_000);
});

const owed = async (artistId: string) => (await getWalletBalance(db, "artist_payable", artistId)).balancePaise;
const refundIt = (orderId: string) => markOrderRefunded(db, orderId, { providerRefundId: "rfnd_admin", reason: "buyer asked" });

/** Every ledger account's balance over the entries of one order. */
async function netByAccount(orderId: string): Promise<number[]> {
  const entries = await db.collection(Collections.ledgerEntries).where("relatedOrderId", "==", orderId).get();
  const net = new Map<string, number>();
  for (const e of entries.docs) net.set(e.get("accountId"), (net.get(e.get("accountId")) ?? 0) + e.get("amountPaise"));
  return [...net.values()];
}

test("an admin refund reverses the sale and puts the piece back on sale", async () => {
  const { artistId, artworkId, alice, bob } = await setup();
  const orderId = await open(alice, artworkId);
  await markOrderPaid(db, orderId, upi("pay_alice"));
  const credited = await owed(artistId);
  assert.ok(credited > 0);
  // Alice starts handing the piece on before it has even been collected.
  await seedUser(db, { email: "cara@example.test" });
  await initiateTransfer(db, { artworkId, byUserId: alice.uid, kind: "ownership", toName: "Cara", toEmail: "cara@example.test", givingPricePaise: 100_000 });

  // Two admins at once: one reversal.
  const results = await Promise.allSettled([refundIt(orderId), refundIt(orderId)]);
  assert.ok(results.some((r) => r.status === "fulfilled"));
  await refundIt(orderId);

  assert.equal(await owed(artistId), 0);
  assert.deepEqual((await netByAccount(orderId)).filter((n) => n !== 0), [], "every account is back where it started");
  assert.equal(await artistSalesSoFar(db, artistId), 0, "a refunded sale does not count towards TDS");
  assert.equal((await listArtistOrders(db, artistId))[0]!.artistNetPaise, 0);
  assert.equal((await orderDoc(orderId)).status, "cancelled");
  assert.equal(await latestStatusOf(db, artworkId), "marketplace");
  assert.equal((await db.collection(Collections.artworks).doc(artworkId).get()).get("listing.onMarketplace"), true);
  assert.equal((await getCurrentOwner(db, artworkId)).userId, artistId);
  assert.deepEqual((await listOwnershipEvents(db, artworkId)).map((e) => e.status), ["cancelled", "cancelled"], "kept on the record, not deleted");
  assert.deepEqual(await listReconciliationFlags(db), []);

  // A late settlement follow-up or webhook for the refunded order brings nothing back.
  await recordSaleTransfer(db, { artworkId, orderId, buyerId: alice.uid });
  assert.equal((await conflictOf(markOrderPaid(db, orderId, upi("pay_alice")))).refunded, true);

  const bobOrder = await open(bob, artworkId);
  await markOrderPaid(db, bobOrder, upi("pay_bob"));
  assert.equal(await owed(artistId), credited);
  assert.equal((await getCurrentOwner(db, artworkId)).userId, bob.uid);
});

test("a refund after the courier collected the parcel reverses the money but leaves the piece", async () => {
  const { artistId, artworkId, alice } = await setup();
  const orderId = await open(alice, artworkId);
  await markOrderPaid(db, orderId, upi("pay_alice"));
  await db.collection(Collections.orders).doc(orderId).update({ shiprocketStage: "in_transit" });

  await refundIt(orderId);

  assert.equal(await owed(artistId), 0);
  assert.equal(await latestStatusOf(db, artworkId), "sold");
  assert.equal((await getCurrentOwner(db, artworkId)).userId, alice.uid);
  assert.deepEqual((await listReconciliationFlags(db)).map((f) => [f.kind, f.orderId]), [["refund_not_relisted", orderId]]);
  await assert.rejects(approveArtwork(db, artworkId, "admin-1"), /Illegal Artwork transition/, "approval is no back door onto the marketplace");
});
