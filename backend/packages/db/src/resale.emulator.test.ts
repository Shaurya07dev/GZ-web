// Run: npm run test:emulator
//
// BH-05: a resale can't be completed without a buyer's captured payment, and
// the credits the old seller-side completion posted can be reversed once.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { completeResaleSale, createResaleListing, listMyResaleListings, ResaleError, reverseUnpaidResaleCredits } from "./resale.ts";
import { postLedgerEntries } from "./ledger-repository.ts";
import { getWalletBalance } from "./wallets.ts";
import { Collections } from "./collections.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("completing a resale with no captured payment is refused and posts nothing", async () => {
  const { uid } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId: uid });
  const { id } = await createResaleListing(db, uid, artworkId, 500_000);

  await assert.rejects(completeResaleSale(db, uid, id), ResaleError);

  assert.equal((await db.collection(Collections.ledgerEntries).get()).size, 0);
  assert.equal((await listMyResaleListings(db, uid))[0]!.status, "active");
});

test("the audit reports an unpaid resale credit, and reverses it once", async () => {
  // What the old completion posted.
  await postLedgerEntries(db, {
    postings: [
      { accountType: "gateway_escrow", amountPaise: 500_000, reason: "resale_capture" },
      { accountType: "customer_wallet", ownerId: "seller-1", amountPaise: -500_000, reason: "resale_credit" },
    ],
    idempotencyPrefix: "resale:listing-1",
  });
  const balance = async () => (await getWalletBalance(db, "customer_wallet", "seller-1")).balancePaise;

  const [dryRun] = await reverseUnpaidResaleCredits(db);
  assert.deepEqual({ ...dryRun!, creditedAt: null }, { listingId: "listing-1", sellerId: "seller-1", amountPaise: 500_000, creditedAt: null, walletBalancePaise: 500_000, reversed: false });
  assert.equal(await balance(), 500_000, "a dry run writes nothing");

  await reverseUnpaidResaleCredits(db, { apply: true });
  const [again] = await reverseUnpaidResaleCredits(db, { apply: true });
  assert.equal(again!.reversed, true);
  assert.equal(await balance(), 0);
  assert.equal((await db.collection(Collections.ledgerEntries).get()).size, 4);
});
