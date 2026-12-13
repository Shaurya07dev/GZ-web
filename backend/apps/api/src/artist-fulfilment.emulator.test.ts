// Run: npm run test:emulator
//
// BH-12: the courier is booked at Ready to ship and not before. ShipRocket is
// faked; the controller is called directly.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fakeShiprocket } from "./testing/fake-shiprocket.ts";
import "./testing/nest-loader.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-fulfilment";
const shiprocket = fakeShiprocket();
const { ArtistFulfilmentController } = await import("./artist-fulfilment.controller.ts");
const { bookOutboundOrderShipment } = await import("./shiprocket-booking.ts");
const { getOrder, listArtistOrders } = await import("@galleryzone/db");
const { getTestDb, resetDb } = await import("@galleryzone/db/src/testing/emulator.ts");
const { seedMarketplaceOrder } = await import("./testing/seed-fulfilment.ts");

const db = getTestDb();
const mails: string[] = [];
const emails = {
  orderStatus: async (input: { status: string }) => void mails.push(input.status),
  courierBookingFailed: async () => undefined,
  swallow: () => () => undefined,
};
const storage = { presignUpload: async (key: string) => `https://bucket.invalid/${key}` };
const env = { publicApiUrl: "https://api.example.test/" };
const controller = new ArtistFulfilmentController(db, emails as never, null as never, storage as never, env as never);

beforeEach(async () => {
  await resetDb();
  shiprocket.reset();
  mails.length = 0;
});
after(() => db.terminate());

const as = (uid: string) => ({ authUser: { uid, role: "artist" } }) as unknown as AuthenticatedRequest;
const packing = { weightKg: 4.2, lengthCm: 90, breadthCm: 70, heightCm: 12, photoUrls: ["https://cdn.example.test/packed.jpg"] };
const orderDoc = async (id: string) => (await db.collection("orders").doc(id).get()).data()!;
const code = (expected: string) => (error: unknown) => {
  const e = error as { code?: string; response?: { code?: string } };
  return (e.response?.code ?? e.code) === expected;
};
const quoted = { shippingQuote: { carrier: "Delhivery Surface", ratePaise: 12_000, courierCompanyId: 7, estimatedDeliveryDays: 4 } };

test("no ShipRocket call until Ready to ship, which books the measured parcel", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, quoted);
  await assert.rejects(bookOutboundOrderShipment(db, orderId), /booked at Ready to ship/);
  await assert.rejects(controller.readyToShip(as(artistId), orderId, packing), code("not_ready_to_ship"));
  assert.deepEqual(await controller.confirm(as(artistId), orderId), { orderId, status: "confirmed" });
  await controller.confirm(as(artistId), orderId);
  await assert.rejects(bookOutboundOrderShipment(db, orderId), /booked at Ready to ship/);
  assert.equal(shiprocket.calls.length, 0);

  const result = await controller.readyToShip(as(artistId), orderId, packing);
  assert.deepEqual(result, {
    orderId,
    status: "packed",
    booked: true,
    trackingId: "AWB5001",
    carrier: "Delhivery Surface",
    labelUrl: "https://shiprocket.invalid/labels/5001.pdf",
    pickupScheduledDate: "2026-12-15 12:00:00",
    estimatedDeliveryDate: "2026-12-19",
  });
  const sent = shiprocket.calls.find(([path]) => path === "/orders/create/adhoc")![1]!;
  assert.deepEqual([sent.weight, sent.length, sent.breadth, sent.height, sent.pickup_phone], [4.2, 90, 70, 12, "9800000000"]);
  assert.deepEqual(mails, ["confirmed", "packed"], "one mail per step");
  const events = await db.collection(`orders/${orderId}/statusEvents`).get();
  assert.deepEqual(events.docs.map((d) => d.data().status).filter((s) => s !== "pending").sort(), ["confirmed", "packed"]);
});

test("sent again after booking, Ready to ship changes nothing", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  await controller.readyToShip(as(artistId), orderId, packing);
  const again = await controller.readyToShip(as(artistId), orderId, { ...packing, weightKg: 9 });
  assert.equal(again.booked, true);
  assert.equal(shiprocket.count("/orders/create/adhoc"), 1);
  assert.equal((await orderDoc(orderId)).packing.weightKg, 4.2);
  assert.deepEqual(mails, ["packed"]);
});

test("an unlocked tag, a missing phone or a stranger stops it with nothing written", async () => {
  const { orderId, artistId, artworkId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  const stranger = await seedMarketplaceOrder(db);
  await assert.rejects(controller.readyToShip(as(stranger.artistId), orderId, packing), /No order/);
  await assert.rejects(controller.confirm(as(stranger.artistId), orderId), /No order/);

  await db.collection("artworks").doc(artworkId).update({ nfcLockedAt: null });
  await assert.rejects(controller.readyToShip(as(artistId), orderId, packing), code("nfc_lock_required"));
  await db.collection("artworks").doc(artworkId).update({ nfcLockedAt: new Date() });

  await db.collection("users").doc(artistId).update({ phone: "0000000000" });
  await assert.rejects(controller.readyToShip(as(artistId), orderId, packing), code("pickup_phone_required"));
  await db.collection(`users/${artistId}/profile`).doc("data").update({ pickupLine1: null });
  await assert.rejects(controller.readyToShip(as(artistId), orderId, packing), code("pickup_address_required"));

  assert.equal((await orderDoc(orderId)).status, "confirmed");
  assert.equal(shiprocket.calls.length, 0);
});

test("a failed booking leaves the order packed and says it isn't booked", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  shiprocket.reply("/orders/create/adhoc", 500, {});
  const result = await controller.readyToShip(as(artistId), orderId, packing);
  assert.deepEqual([result.status, result.booked], ["packed", false]);
});

test("the label and packing photos reach the artist, not the buyer", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  await controller.readyToShip(as(artistId), orderId, packing);
  const buyerView = (await getOrder(db, orderId))!;
  assert.ok(!buyerView.shiprocketLabelUrl && !buyerView.packing, "no value reaches the buyer");
  const [artistView] = await listArtistOrders(db, artistId);
  assert.ok(artistView!.shiprocketLabelUrl);
  assert.deepEqual(artistView!.packing?.photoUrls, packing.photoUrls);
});

test("only the order's artist gets a packing photo upload, and its URL passes Ready to ship", async () => {
  const { orderId, artistId } = await seedMarketplaceOrder(db, { status: "confirmed" });
  const stranger = await seedMarketplaceOrder(db);
  const body = { contentType: "image/jpeg" as const, contentLength: 1000 };
  await assert.rejects(controller.packingPhotoUploadUrl(as(stranger.artistId), orderId, body), /No order/);
  await assert.rejects(controller.packingPhotoUploadUrl(as(stranger.artistId), stranger.orderId, body), code("not_ready_to_ship"));

  const slot = await controller.packingPhotoUploadUrl(as(artistId), orderId, body);
  assert.match(slot.key, new RegExp(`^packing/${orderId}/[a-f0-9]{32}\\.jpg$`));
  assert.equal(slot.url, `https://api.example.test/v1/images/${slot.key}`);
  await controller.readyToShip(as(artistId), orderId, { ...packing, photoUrls: [slot.url] });
  assert.deepEqual((await orderDoc(orderId)).packing.photoUrls, [slot.url]);
});
