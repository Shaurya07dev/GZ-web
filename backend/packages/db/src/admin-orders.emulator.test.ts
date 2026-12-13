// Run: npm run test:emulator
//
// BH-08: two admins advancing one order write one status change.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { AdminOrderError, advanceOrderStatus } from "./admin-orders.ts";
import { Collections, orderStatusEventsCol } from "./collections.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("two concurrent advances move the order once", async () => {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const buyer = await seedUser(db);
  const { orderId } = await seedPendingOrder(db, { customerId: buyer.uid, artworkId, addressId: buyer.addressId });
  await db.collection(Collections.orders).doc(orderId).update({ status: "paid" });

  const results = await Promise.allSettled([advanceOrderStatus(db, orderId, "confirmed"), advanceOrderStatus(db, orderId, "confirmed")]);

  assert.equal(results.filter((r) => r.status === "fulfilled" && r.value.changed).length, 1, "only one call reports a change");
  for (const r of results) if (r.status === "rejected") assert.ok(r.reason instanceof AdminOrderError, `unexpected failure: ${r.reason}`);
  const events = await db.collection(orderStatusEventsCol(orderId)).where("status", "==", "confirmed").get();
  assert.equal(events.size, 1);
});
