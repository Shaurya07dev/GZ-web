// Run: npm run test:emulator
//
// The aggregator's paid reservation: it must finalize into a holding with the
// money on the ledger.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createReservationIntent, finalizeReservationIntent } from "./reservation-intents.ts";
import { getWalletBalance } from "./wallets.ts";
import { Collections } from "./collections.ts";
import { latestStatusOf } from "./listing-projection.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedUser } from "./testing/emulator.ts";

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
