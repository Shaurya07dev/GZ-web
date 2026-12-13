// Run: npm run test:emulator
//
// BH-18: the inventory is served in pages that together give every reservable
// piece once, newest first.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { listAggregatorInventory, parseInventoryCursor } from "./aggregator-reads.ts";

// Test files run in parallel and resetDb wipes a whole project, so this file
// takes its own. It must be set before the harness is loaded.
process.env.GCLOUD_PROJECT = "demo-gz-test-inventory";
const { TEST_RATES, getTestDb, resetDb, seedArtist, seedArtwork } = await import("./testing/emulator.ts");

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("pages cover every reservable piece once, skipping the rest", async () => {
  const { uid: artistId } = await seedArtist(db);
  const reservable: string[] = [];
  for (let i = 0; i < 11; i++) {
    // Every fourth piece is marketplace-only, so a page has to read past it.
    const listingType = i % 4 === 3 ? "marketplace_only" : "marketplace_and_aggregator";
    const { artworkId } = await seedArtwork(db, { artistId, listingType });
    if (listingType !== "marketplace_only") reservable.unshift(artworkId);
  }

  const pages: string[][] = [];
  let cursor: string | null = null;
  do {
    const after = cursor ? parseInventoryCursor(cursor)! : undefined;
    const page = await listAggregatorInventory(db, TEST_RATES, "agg-1", { limit: 4, ...(after ? { after } : {}) });
    pages.push(page.artworks.map((a) => a.id));
    cursor = page.nextCursor;
  } while (cursor);

  assert.deepEqual(pages.map((p) => p.length), [4, 4, 1]);
  assert.deepEqual(pages.flat(), reservable);
});
