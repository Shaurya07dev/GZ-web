// Run: npm run test:emulator
//
// BH-07 booking guard: one order makes at most one ShipRocket shipment, however
// many callers ask and however a booking fails. ShipRocket is faked.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fakeShiprocket } from "./testing/fake-shiprocket.ts";
import "./testing/nest-loader.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-booking";
const shiprocket = fakeShiprocket();
const { bookOutboundOrderShipment } = await import("./shiprocket-booking.ts");
const { getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser } = await import("@galleryzone/db/src/testing/emulator.ts");

const db = getTestDb();
beforeEach(async () => {
  await resetDb();
  shiprocket.reset();
});
after(() => db.terminate());

/** A paid-for order, packed, from an artist with a pickup address. */
async function seedPackedOrder(extra: Record<string, unknown> = {}): Promise<string> {
  const artist = await seedArtist(db);
  await db.collection(`users/${artist.uid}/profile`).doc("data").set({ pickupLine1: "1 Studio Road", pickupCity: "Mumbai", pickupState: "Maharashtra", pickupPincode: "400001" });
  const buyer = await seedUser(db);
  const { artworkId } = await seedArtwork(db, { artistId: artist.uid });
  const { orderId } = await seedPendingOrder(db, { customerId: buyer.uid, artworkId, addressId: buyer.addressId });
  await db.collection("orders").doc(orderId).update({ status: "packed", ...extra });
  return orderId;
}

const orderDoc = async (id: string) => (await db.collection("orders").doc(id).get()).data()!;

test("two callers book one shipment, and ShipRocket's ids are kept", async () => {
  const orderId = await seedPackedOrder();
  const results = await Promise.allSettled([bookOutboundOrderShipment(db, orderId), bookOutboundOrderShipment(db, orderId)]);
  // The loser either found the claim or found the finished shipment.
  for (const r of results) if (r.status === "rejected") assert.match(String(r.reason), /already being booked/);
  await bookOutboundOrderShipment(db, orderId);

  assert.equal(shiprocket.count("/orders/create/adhoc"), 1);
  assert.equal(shiprocket.calls.find(([path]) => path === "/orders/create/adhoc")![1]!.order_id, `order-${orderId}`);
  const order = await orderDoc(orderId);
  assert.equal(order.shiprocketOrderId, 9001);
  assert.equal(order.shiprocketShipmentId, 5001);
  assert.equal(order.shiprocketTrackingId, "AWB5001");
  assert.equal(order.bookingClaimedUntil, null);
});

test("a claim held by another caller stops a second booking until it lapses", async () => {
  const orderId = await seedPackedOrder({ bookingClaimedUntil: new Date(Date.now() + 60_000) });
  await assert.rejects(bookOutboundOrderShipment(db, orderId), /already being booked/);
  assert.equal(shiprocket.calls.length, 0);

  // A booking that crashed mid-way doesn't strand the order.
  await db.collection("orders").doc(orderId).update({ bookingClaimedUntil: new Date(Date.now() - 1000) });
  await bookOutboundOrderShipment(db, orderId);
  assert.equal(shiprocket.count("/orders/create/adhoc"), 1);
});

test("an order that already has an AWB is not booked again", async () => {
  const orderId = await seedPackedOrder({ shiprocketTrackingId: "AWB-OLD" });
  await bookOutboundOrderShipment(db, orderId);
  assert.equal(shiprocket.calls.length, 0);
});

test("a failed booking can be tried again at once", async () => {
  const orderId = await seedPackedOrder();
  shiprocket.reply("/orders/create/adhoc", 500, {});
  await assert.rejects(bookOutboundOrderShipment(db, orderId), /order create failed/);
  // ShipRocket refuses some bookings with a 200 and no ids.
  shiprocket.reply("/orders/create/adhoc", 200, { message: "Wrong Pickup location entered" });
  await assert.rejects(bookOutboundOrderShipment(db, orderId), /Wrong Pickup location/);
  assert.equal((await orderDoc(orderId)).shiprocketStage, undefined, "nothing claims a courier is coming");

  shiprocket.reset();
  await bookOutboundOrderShipment(db, orderId);
  assert.ok((await orderDoc(orderId)).shiprocketOrderId);
});
