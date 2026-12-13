// Run: npm run test:emulator
//
// BH-15: an admin refund calls off the courier before any money goes back, and
// refuses once the parcel is collected. ShipRocket and Razorpay are faked.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fakeShiprocket } from "./testing/fake-shiprocket.ts";
import "./testing/nest-loader.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-refund";
const shiprocket = fakeShiprocket();
const { ArtistFulfilmentController } = await import("./artist-fulfilment.controller.ts");
const { AdminOrdersController } = await import("./admin-orders.controller.ts");
const { getTestDb, resetDb } = await import("@galleryzone/db/src/testing/emulator.ts");
const { seedMarketplaceOrder } = await import("./testing/seed-fulfilment.ts");

const db = getTestDb();
const mails: Array<{ status: string }> = [];
const emails = {
  orderStatus: async (input: { status: string }) => void mails.push(input),
  courierBookingFailed: async () => undefined,
  swallow: () => () => undefined,
};
/** Each entry is a refund, with the ShipRocket paths requested before it. */
const refunds: string[][] = [];
let gatewayDown = false;
const razorpay = {
  createRefund: async () => {
    if (gatewayDown) throw new Error("gateway down");
    refunds.push(shiprocket.calls.map(([path]) => path));
    return { id: "rfnd_1", status: "processed" };
  },
};
const artist = new ArtistFulfilmentController(db, emails as never, null as never, null as never, null as never);
const admin = new AdminOrdersController(db, emails as never, razorpay as never, null as never);

beforeEach(async () => {
  await resetDb();
  shiprocket.reset();
  refunds.length = 0;
  mails.length = 0;
  gatewayDown = false;
});
after(() => db.terminate());

const as = (uid: string) => ({ authUser: { uid, role: "admin" } }) as unknown as AuthenticatedRequest;
const packing = { weightKg: 4, lengthCm: 90, breadthCm: 70, heightCm: 12, photoUrls: ["https://cdn.example.test/packed.jpg"] };
const orderRef = (id: string) => db.collection("orders").doc(id);
const orderDoc = async (id: string) => (await orderRef(id).get()).data()!;
const code = (expected: string) => (error: unknown) => (error as { response?: { code?: string } }).response?.code === expected;
const refund = (orderId: string, extra: { shipmentCancelledByHand?: boolean } = {}) => admin.refund(as("admin1"), orderId, { reason: "buyer asked", ...extra });

async function paidOrder(order: Record<string, unknown> = {}) {
  const seeded = await seedMarketplaceOrder(db, order);
  // The order already has its payment record (seeded pending): capture that one.
  // A second record made the refund's lookup pick either, at random.
  const payments = await db.collection("payments").where("orderId", "==", seeded.orderId).get();
  await Promise.all(payments.docs.map((doc) => doc.ref.update({ status: "captured", providerPaymentId: "pay_1" })));
  return seeded;
}

/** Paid, confirmed and Ready to ship: the courier is booked. */
async function bookedOrder() {
  const seeded = await paidOrder({ status: "confirmed" });
  assert.equal((await artist.readyToShip(as(seeded.artistId), seeded.orderId, packing)).booked, true);
  shiprocket.calls.length = 0;
  mails.length = 0;
  return seeded;
}

test("a refund before pickup cancels the shipment first, then refunds, cancels and mails", async () => {
  const { orderId } = await bookedOrder();
  const { shiprocketOrderId } = await orderDoc(orderId);
  assert.equal((await refund(orderId)).providerRefundId, "rfnd_1");

  assert.deepEqual(shiprocket.calls, [["/orders/cancel", { ids: [shiprocketOrderId] }]]);
  assert.deepEqual(refunds, [["/orders/cancel"]]);
  const order = await orderDoc(orderId);
  assert.deepEqual([order.status, order.providerRefundId, order.bookingClaimedUntil], ["cancelled", "rfnd_1", null]);
  assert.ok(order.shiprocketCancelledAt);
  assert.deepEqual(mails.map((m) => m.status), ["cancelled"]);
});

test("nothing is refunded when ShipRocket refuses the cancel, unless the admin did it", async () => {
  const { orderId } = await bookedOrder();
  shiprocket.reply("/orders/cancel", 200, { status_code: 400, message: "Cannot cancel" });
  await assert.rejects(refund(orderId), code("shipment_cancel_failed"));
  assert.equal(refunds.length, 0);
  const order = await orderDoc(orderId);
  assert.deepEqual([order.status, order.bookingClaimedUntil, order.shiprocketCancelledAt], ["packed", null, undefined]);

  await refund(orderId, { shipmentCancelledByHand: true });
  assert.equal(refunds.length, 1);
});

test("a failed refund leaves the courier called off: nothing rebooks it, and the retry refunds", async () => {
  const { orderId, artistId } = await bookedOrder();
  gatewayDown = true;
  await assert.rejects(refund(orderId), /gateway down/);
  const order = await orderDoc(orderId);
  assert.deepEqual([order.status, order.courierPending, order.bookingClaimedUntil], ["packed", true, null]);
  assert.equal((await artist.readyToShip(as(artistId), orderId, packing)).booked, false);
  await assert.rejects(admin.retryBooking(as("admin1"), orderId), code("nothing_to_book"));
  assert.deepEqual(shiprocket.calls.map(([path]) => path), ["/orders/cancel"]);

  gatewayDown = false;
  await refund(orderId);
  assert.equal(shiprocket.count("/orders/cancel"), 1);
  assert.equal(refunds.length, 1);
});

test("a courier booked by hand has to be called off by hand", async () => {
  const { orderId } = await paidOrder({ status: "packed" });
  await admin.manualBooking(as("admin1"), orderId, { awb: "HAND-1", carrier: "Blue Dart" });
  await assert.rejects(refund(orderId), code("shipment_needs_manual_cancel"));
  assert.equal(refunds.length, 0);
  await refund(orderId, { shipmentCancelledByHand: true });
  assert.equal((await orderDoc(orderId)).status, "cancelled");
  assert.equal(shiprocket.calls.length, 0);
});

test("a collected parcel is not refunded, whatever the order status says", async () => {
  const { orderId } = await bookedOrder();
  for (const patch of [{ shiprocketStage: "in_transit" }, { shiprocketStage: "pickup", fulfilmentException: "lost" }, { fulfilmentException: null, status: "transit" }]) {
    await orderRef(orderId).update(patch);
    await assert.rejects(refund(orderId, { shipmentCancelledByHand: true }), code("parcel_collected"));
  }
  assert.equal(refunds.length, 0);
  assert.equal(shiprocket.calls.length, 0);
});

test("no refund while a booking is running; none of ShipRocket before one exists", async () => {
  const { orderId } = await paidOrder();
  await orderRef(orderId).update({ bookingClaimedUntil: new Date(Date.now() + 60_000) });
  await assert.rejects(refund(orderId), /booking or refund is running/);
  assert.equal(refunds.length, 0);

  await orderRef(orderId).update({ bookingClaimedUntil: null });
  await refund(orderId);
  assert.equal(shiprocket.calls.length, 0);
  assert.equal(refunds.length, 1);
});

test("finishing a revived order books no courier", async () => {
  const { orderId } = await paidOrder();
  await admin.finishRevived(orderId);
  assert.equal(shiprocket.calls.length, 0);
});
