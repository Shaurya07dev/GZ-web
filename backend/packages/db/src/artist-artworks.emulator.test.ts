// Run: npm run test:emulator
//
// While a buyer holds a piece or has a pending order for it, the artist can
// neither mark it sold elsewhere nor change its price (BH-06).

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { ArtworkHeldError, CHECKOUT_HOLD_MESSAGE, PENDING_ORDER_MESSAGE, markSoldElsewhere, updateArtwork } from "./artist-artworks.ts";
import { artworkReservationRef, claimReservation } from "./artwork-reservations.ts";
import { Collections, artworkPricingCol } from "./collections.ts";
import { latestStatusOf } from "./listing-projection.ts";

// Test files run in parallel against one emulator, and resetDb wipes a whole
// project. This file takes its own, so it neither wipes the others' data
// mid-test nor has its own wiped. Set before the harness reads it.
process.env.GCLOUD_PROJECT = "demo-gz-test-artist-artworks";
const { TEST_RATES: rates, getTestDb, resetDb, seedArtist, seedArtwork, seedPendingOrder, seedUser } = await import("./testing/emulator.ts");

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

async function seed() {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId, artistPricePaise: 1_000_000 });
  const { uid: customerId, addressId } = await seedUser(db);
  return { artistId, artworkId, customerId, addressId };
}

const priceOf = async (artworkId: string) => (await db.collection(artworkPricingCol(artworkId)).doc("data").get()).get("artistPricePaise");
const titleOf = async (artworkId: string) => (await db.collection(Collections.artworks).doc(artworkId).get()).get("title");
const penalties = async () => (await db.collection(Collections.externalSalePenalties).get()).size;
const held = (message: string) => (e: unknown) => e instanceof ArtworkHeldError && e.message === message;

test("sold elsewhere: refused during a hold, allowed once it has expired", async () => {
  const { artistId, artworkId, customerId } = await seed();
  await claimReservation(db, artworkId, customerId);

  await assert.rejects(markSoldElsewhere(db, { artistId, artworkId, rates }), held(CHECKOUT_HOLD_MESSAGE));
  assert.equal(await latestStatusOf(db, artworkId), "marketplace");
  assert.equal(await penalties(), 0);

  await artworkReservationRef(db, artworkId).update({ expiresAt: new Date(Date.now() - 1000) });
  await markSoldElsewhere(db, { artistId, artworkId, rates });
  assert.equal(await latestStatusOf(db, artworkId), "sold_externally");
  assert.equal(await penalties(), 1);
  const listing = (await db.collection(Collections.artworks).doc(artworkId).get()).get("listing");
  assert.equal(listing.status, "sold_externally");
  assert.equal(listing.onMarketplace, false);
});

test("sold elsewhere: refused while an order is pending, even with no hold", async () => {
  const { artistId, artworkId, customerId, addressId } = await seed();
  const { orderId } = await seedPendingOrder(db, { customerId, artworkId, addressId });
  await artworkReservationRef(db, artworkId).delete();

  await assert.rejects(markSoldElsewhere(db, { artistId, artworkId, rates }), held(PENDING_ORDER_MESSAGE));
  assert.equal(await latestStatusOf(db, artworkId), "marketplace");
  assert.equal(await penalties(), 0);

  await db.collection(Collections.orders).doc(orderId).update({ status: "cancelled" });
  await markSoldElsewhere(db, { artistId, artworkId, rates });
  assert.equal(await latestStatusOf(db, artworkId), "sold_externally");
});

test("a price change is refused during a hold and writes nothing; other edits go through", async () => {
  const { artistId, artworkId, customerId } = await seed();
  await claimReservation(db, artworkId, customerId);

  await assert.rejects(
    updateArtwork(db, { artistId, artworkId, patch: { title: "Renamed", artistPricePaise: 2_000_000 }, rates }),
    held(CHECKOUT_HOLD_MESSAGE),
  );
  assert.equal(await priceOf(artworkId), 1_000_000);
  assert.equal(await titleOf(artworkId), "Test artwork");

  // The edit form sends the unchanged price along with everything else.
  await updateArtwork(db, { artistId, artworkId, patch: { title: "Renamed", artistPricePaise: 1_000_000 }, rates });
  assert.equal(await titleOf(artworkId), "Renamed");

  await artworkReservationRef(db, artworkId).delete();
  await updateArtwork(db, { artistId, artworkId, patch: { artistPricePaise: 2_000_000 }, rates });
  assert.equal(await priceOf(artworkId), 2_000_000);
});

test("a price change is refused while an order is pending", async () => {
  const { artistId, artworkId, customerId, addressId } = await seed();
  await seedPendingOrder(db, { customerId, artworkId, addressId });
  await artworkReservationRef(db, artworkId).delete();

  await assert.rejects(updateArtwork(db, { artistId, artworkId, patch: { artistPricePaise: 2_000_000 }, rates }), held(PENDING_ORDER_MESSAGE));
  assert.equal(await priceOf(artworkId), 1_000_000);
});
