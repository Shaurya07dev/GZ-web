// BH-19: a broadcast is delivered in the background, carries on after an
// interruption and reaches each account once.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { deliverBroadcastPage, deliverBroadcasts, queueBroadcast } from "./broadcasts.ts";
import { Collections, type BroadcastDoc } from "./collections.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();
const ARTISTS = 450;

beforeEach(async () => {
  await resetDb();
  const batch = db.batch();
  for (let i = 0; i < ARTISTS; i++) batch.set(db.collection(Collections.users).doc(`a${String(i).padStart(3, "0")}`), { role: "artist", status: "active" });
  batch.set(db.collection(Collections.users).doc("a-blocked"), { role: "artist", status: "blocked" });
  batch.set(db.collection(Collections.users).doc("customer"), { role: "customer", status: "active" });
  await batch.commit();
});
after(() => db.terminate());

const queue = () => queueBroadcast(db, { adminId: "admin", audiences: ["artist"], title: "Hello", body: "Text", url: null });
const job = async (id: string) => (await db.collection(Collections.broadcasts).doc(id).get()).data() as BroadcastDoc;
const threads = async () => (await db.collection(Collections.messageThreads).count().get()).data().count;

test("an interrupted delivery carries on from its cursor", async () => {
  const { id, recipientCount } = await queue();
  assert.equal(recipientCount, ARTISTS);
  assert.equal(await threads(), 0, "nothing is written inside the request");

  assert.equal(await deliverBroadcastPage(db, id), true);
  const half = await job(id);
  assert.equal(half.status, "sending");
  const first = half.deliveredCount!;
  assert.ok(first > 0 && first < ARTISTS);
  // A recipient reads it before the delivery resumes; resuming must not mark it unread again.
  await db.collection(Collections.messageThreads).doc(`bc_${id}_a000`).update({ unread: false });

  await deliverBroadcasts(db);
  const done = await job(id);
  assert.deepEqual([done.status, done.deliveredCount, done.recipientCount], ["sent", ARTISTS, ARTISTS]);
  assert.equal(await threads(), ARTISTS);
  assert.equal((await db.collection(Collections.messageThreads).doc(`bc_${id}_a000`).get()).data()!.unread, false);
});

test("two processes delivering at once still send one copy each", async () => {
  const { id } = await queue();
  await Promise.all([deliverBroadcasts(db), deliverBroadcasts(db)]);
  const done = await job(id);
  assert.deepEqual([done.status, done.deliveredCount], ["sent", ARTISTS]);
  assert.equal(await threads(), ARTISTS);
});
