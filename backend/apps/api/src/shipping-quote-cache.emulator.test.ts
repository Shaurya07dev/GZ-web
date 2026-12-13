// Run: npm run test:emulator
//
// BH-18: a second inventory quote for the same route and weight band within
// 24 h makes no ShipRocket request.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { SHIPPING_QUOTE_CACHE, cachedShippingRatePaise } from "./shipping-quote-cache.ts";
import type { ShippingRateInput } from "./shiprocket.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-quote-cache";
const { getTestDb, resetDb } = await import("@galleryzone/db/src/testing/emulator.ts");

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

const route = { pickupPincode: "400001", dropPincode: "560001", weightKg: 1.2, valueInr: 10_000 };

function courier(ratePaise: number | null) {
  const calls: ShippingRateInput[] = [];
  const getRate = async (input: ShippingRateInput) => {
    calls.push(input);
    return ratePaise === null ? null : { carrier: "Test Surface", ratePaise, courierCompanyId: 1, estimatedDeliveryDays: 3 };
  };
  return { calls, getRate };
}

test("a quote is asked for once per route and weight band", async () => {
  const { calls, getRate } = courier(28_600);
  // Concurrent first calls share the request; the later one reads the doc.
  const first = await Promise.all([cachedShippingRatePaise(db, route, getRate), cachedShippingRatePaise(db, route, getRate)]);
  const later = await cachedShippingRatePaise(db, { ...route, weightKg: 1.5 }, getRate);
  assert.deepEqual([...first, later], [28_600, 28_600, 28_600]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.weightKg, 1.5, "quoted at the band's weight");

  await cachedShippingRatePaise(db, { ...route, weightKg: 1.6 }, getRate);
  assert.equal(calls.length, 2, "the next band is its own quote");
});

test("an expired quote is asked for again", async () => {
  await cachedShippingRatePaise(db, route, courier(100).getRate);
  const docs = await db.collection(SHIPPING_QUOTE_CACHE).get();
  await docs.docs[0]!.ref.update({ expiresAt: new Date(Date.now() - 1000) });
  assert.equal(await cachedShippingRatePaise(db, route, courier(200).getRate), 200);
});

test("no quote is not cached", async () => {
  assert.equal(await cachedShippingRatePaise(db, route, courier(null).getRate), null);
  assert.equal(await cachedShippingRatePaise(db, route, courier(300).getRate), 300);
});
