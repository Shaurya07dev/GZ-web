// Run: npm run test:emulator
//
// BH-08: one open manual transfer per artwork, however many are started at once.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { cancelTransfer, initiateTransfer, listOwnershipEvents, OwnershipConflictError } from "./ownership.ts";
import { getTestDb, resetDb, seedArtist, seedArtwork } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

test("two concurrent transfers of one artwork open only one", async () => {
  const { uid: artistId } = await seedArtist(db);
  const { artworkId } = await seedArtwork(db, { artistId });
  const lend = (toEmail: string) =>
    initiateTransfer(db, { artworkId, byUserId: artistId, kind: "display", toName: "Gallery", toEmail, displayEndsAt: new Date(Date.now() + 86_400_000) });

  const results = await Promise.allSettled([lend("a@example.test"), lend("b@example.test")]);

  const opened = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  assert.equal(opened.length, 1);
  for (const r of results) if (r.status === "rejected") assert.ok(r.reason instanceof OwnershipConflictError, `unexpected failure: ${r.reason}`);
  assert.equal((await listOwnershipEvents(db, artworkId)).length, 1);

  // Once it is closed, the next one can start.
  await cancelTransfer(db, { transferId: opened[0]!.id, byUserId: artistId });
  await lend("c@example.test");
});
