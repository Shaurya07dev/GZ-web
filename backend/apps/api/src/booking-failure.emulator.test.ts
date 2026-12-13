// Run: npm run test:emulator
//
// BH-13: a booking that fails is queued and the admins are told; the existing
// sweep retries it, and after 24 h an admin retries or enters an AWB. ShipRocket
// is faked.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fakeShiprocket } from "./testing/fake-shiprocket.ts";
import "./testing/nest-loader.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-booking-failure";
const shiprocket = fakeShiprocket();
const { ArtistFulfilmentController } = await import("./artist-fulfilment.controller.ts");
const { AdminOrdersController } = await import("./admin-orders.controller.ts");
const { HoldingExpirySweep } = await import("./holding-expiry.ts");
const { applyShiprocketWebhook } = await import("./shiprocket-webhook.ts");
const { getTestDb, resetDb } = await import("@galleryzone/db/src/testing/emulator.ts");
const { seedMarketplaceOrder } = await import("./testing/seed-fulfilment.ts");

const db = getTestDb();
const alerts: Array<{ orderId: string }> = [];
const emails = {
  orderStatus: async () => undefined,
  courierBookingFailed: async (input: { orderId: string }) => void alerts.push(input),
  swallow: () => () => undefined,
};
const artist = new ArtistFulfilmentController(db, emails as never, null as never, null as never, null as never);
const admin = new AdminOrdersController(db, emails as never, null as never, null as never);
// The real sweep, to prove it picks `outbound_order` up.
const sweep = new HoldingExpirySweep(db, { clear: () => undefined } as never, emails as never, null as never, { enabled: false } as never);

beforeEach(async () => {
  await resetDb();
  shiprocket.reset();
  alerts.length = 0;
});
after(() => db.terminate());

const as = (uid: string) => ({ authUser: { uid, role: "artist" } }) as unknown as AuthenticatedRequest;
const packing = { weightKg: 4, lengthCm: 90, breadthCm: 70, heightCm: 12, photoUrls: ["https://cdn.example.test/packed.jpg"] };
const orderDoc = async (id: string) => (await db.collection("orders").doc(id).get()).data()!;
const queueDoc = async (id: string) => (await db.collection("shipmentBookingQueue").doc(`outbound_order:${id}`).get()).data();
const code = (expected: string) => (error: unknown) => (error as { response?: { code?: string } }).response?.code === expected;

/** An order whose booking failed at Ready to ship. */
async function failedBooking(): Promise<string> {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  shiprocket.reply("/orders/create/adhoc", 500, {});
  const result = await artist.readyToShip(as(artistId), orderId, packing);
  assert.equal(result.booked, false);
  return orderId;
}

const giveUp = (orderId: string) => db.collection("shipmentBookingQueue").doc(`outbound_order:${orderId}`).update({ giveUpAt: new Date(Date.now() - 1000) });

test("a failure queues one retry and alerts once, and the sweep books it", async () => {
  const orderId = await failedBooking();
  assert.equal((await queueDoc(orderId))!.attempts, 1);
  assert.equal(alerts.length, 1);

  shiprocket.reset();
  await sweep.sweep();
  const order = await orderDoc(orderId);
  assert.ok(order.shiprocketOrderId);
  assert.equal(order.bookingFailed, false);
  assert.equal(await queueDoc(orderId), undefined);
  assert.equal(alerts.length, 1);
});

test("after 24 h the order is flagged, and the admin's retry clears it", async () => {
  const orderId = await failedBooking();
  await giveUp(orderId);
  shiprocket.reset();
  await sweep.sweep();
  assert.equal((await orderDoc(orderId)).bookingFailed, true);
  assert.equal((await queueDoc(orderId))!.flagged, true);
  assert.equal(shiprocket.calls.length, 0, "the sweep has given up");

  shiprocket.reply("/orders/create/adhoc", 500, {});
  await assert.rejects(admin.retryBooking(as("admin1"), orderId), code("booking_failed"));
  shiprocket.reset();
  assert.deepEqual(await admin.retryBooking(as("admin1"), orderId), { orderId, booked: true });
  assert.equal((await orderDoc(orderId)).bookingFailed, false);
  assert.equal(await queueDoc(orderId), undefined);
  await assert.rejects(admin.retryBooking(as("admin1"), orderId), code("nothing_to_book"));
});

test("an AWB entered by hand stops every retry", async () => {
  const orderId = await failedBooking();
  shiprocket.reset();
  await admin.manualBooking(as("admin1"), orderId, { awb: "HAND-1", carrier: "Blue Dart" });
  const order = await orderDoc(orderId);
  assert.deepEqual([order.shiprocketTrackingId, order.shiprocketCarrier, order.shiprocketStage, order.bookingFailed], ["HAND-1", "Blue Dart", "pickup", false]);
  assert.equal(await queueDoc(orderId), undefined);
  await sweep.sweep();
  assert.equal(shiprocket.calls.length, 0);
  await assert.rejects(admin.manualBooking(as("admin1"), orderId, { awb: "HAND-2", carrier: "Blue Dart" }), /already has AWB/);
});

for (const [step, path, assigns] of [
  ["assigning the courier", "/courier/assign/awb", 2],
  ["requesting the pickup", "/courier/generate/pickup", 1],
] as const) {
  test(`a retry after a failure ${step} carries on, without a second ShipRocket order`, async () => {
    const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
    shiprocket.reply(path, 500, {});
    const result = await artist.readyToShip(as(artistId), orderId, packing);
    assert.equal(result.booked, false);
    let order = await orderDoc(orderId);
    const { shiprocketOrderId } = order;
    assert.ok(shiprocketOrderId);
    assert.deepEqual([order.courierPending, order.shiprocketStage], [true, undefined]);
    assert.equal((await queueDoc(orderId))!.attempts, 1);
    assert.equal(alerts.length, 1);

    const created = shiprocket.count("/orders/create/adhoc");
    shiprocket.reply(path, 200, path === "/courier/assign/awb" ? { response: { data: { awb_code: "AWB-RETRY", courier_name: "Delhivery Surface" } } } : {});
    await sweep.sweep();
    order = await orderDoc(orderId);
    assert.equal(shiprocket.count("/orders/create/adhoc"), created, "no second order");
    assert.equal(order.shiprocketOrderId, shiprocketOrderId);
    assert.equal(shiprocket.count("/courier/assign/awb"), assigns, "an AWB already assigned is kept");
    assert.deepEqual([order.courierPending, order.shiprocketStage, Boolean(order.shiprocketTrackingId)], [false, "pickup", true]);
    assert.equal(await queueDoc(orderId), undefined);
  });
}

for (const [status, message] of [[400, "Already in Pickup Queue."], [500, "Duplicate request for pickup generation"]] as const) {
  test(`"${message}" counts as a requested pickup`, async () => {
    const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
    shiprocket.reply("/courier/generate/pickup", status, { message });
    assert.equal((await artist.readyToShip(as(artistId), orderId, packing)).booked, true);
    assert.equal(alerts.length, 0);
  });
}

test("the AWB scan leaves a pending courier pending; a pickup scan settles it", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  shiprocket.reply("/courier/generate/pickup", 500, {});
  await artist.readyToShip(as(artistId), orderId, packing);
  const scan = (current_status: string, at: string) =>
    applyShiprocketWebhook(db, { order_id: `order-${orderId}`, awb: "AWB5001", current_status, current_timestamp: at }, () => undefined, { warn: () => undefined });

  await scan("AWB Assigned", "13 12 2026 10:00:00");
  assert.equal((await orderDoc(orderId)).courierPending, true);
  await scan("Pickup Scheduled", "13 12 2026 10:05:00");
  assert.equal((await orderDoc(orderId)).courierPending, false);
  shiprocket.reset();
  await sweep.sweep();
  assert.equal(shiprocket.calls.length, 0);
  assert.equal(await queueDoc(orderId), undefined);
});

test("a given-up order that no longer needs a courier is dropped, not flagged", async () => {
  const orderId = await failedBooking();
  await db.collection("orders").doc(orderId).update({ status: "cancelled" });
  await giveUp(orderId);
  await sweep.sweep();
  assert.equal((await orderDoc(orderId)).bookingFailed, undefined);
  assert.equal(await queueDoc(orderId), undefined);
});
