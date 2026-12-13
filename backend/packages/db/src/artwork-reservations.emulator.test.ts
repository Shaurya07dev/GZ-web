// Run: npm run test:emulator
//
// Two buyers press Buy Now on the same one-of-a-kind piece at the same
// moment. The reservation transaction must hand the piece to exactly one.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { ReservationError, artworkReservationRef, claimReservation, type ArtworkReservationDoc } from "./artwork-reservations.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork, seedUser } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("two concurrent claims by different customers: exactly one winner", async () => {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const { uid: alice } = await seedUser(db);
  const { uid: bob } = await seedUser(db);

  const results = await Promise.allSettled([claimReservation(db, artworkId, alice), claimReservation(db, artworkId, bob)]);

  const won = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ customerId: string }>[];
  const lost = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(won.length, 1, "exactly one claim succeeds");
  assert.equal(lost.length, 1, "the other is refused");
  assert.ok(lost[0]!.reason instanceof ReservationError, "the loser gets a ReservationError, not a transaction failure");

  const winner = won[0]!.value.customerId;
  const stored = (await artworkReservationRef(db, artworkId).get()).data() as ArtworkReservationDoc;
  assert.equal(stored.customerId, winner, "the stored hold belongs to the winner");
});
