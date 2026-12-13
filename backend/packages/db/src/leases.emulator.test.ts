import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { releaseLease, tryAcquireLease, withLease } from "./leases.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

const holderOf = async (name: string) => (await db.collection("systemLeases").doc(name).get()).data()?.holderId;

test("of two concurrent acquirers exactly one wins", async () => {
  const won = await Promise.all([tryAcquireLease(db, "job", 60_000, "a"), tryAcquireLease(db, "job", 60_000, "b")]);
  assert.equal(won.filter(Boolean).length, 1);
  assert.equal(await holderOf("job"), won[0] ? "a" : "b");
});

test("an expired lease is taken over, and the old holder cannot release it", async () => {
  assert.equal(await tryAcquireLease(db, "job", 1, "a"), true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await tryAcquireLease(db, "job", 60_000, "b"), true);
  await releaseLease(db, "job", "a");
  assert.equal(await holderOf("job"), "b");
});

test("release lets the next acquirer in", async () => {
  assert.equal(await tryAcquireLease(db, "job", 60_000, "a"), true);
  assert.equal(await tryAcquireLease(db, "job", 60_000, "b"), false);
  await releaseLease(db, "job", "a");
  assert.equal(await tryAcquireLease(db, "job", 60_000, "b"), true);
});

test("withLease skips a second tick while one is running, and releases even when the job throws", async () => {
  const ran = await withLease(db, "job", 60_000, async () => {
    assert.equal(await withLease(db, "job", 60_000, async () => assert.fail("ran alongside")), false);
  });
  assert.equal(ran, true);
  assert.equal(await holderOf("job"), undefined);

  await tryAcquireLease(db, "held", 60_000, "other");
  assert.equal(await withLease(db, "held", 60_000, async () => assert.fail("ran without the lease")), false);

  await assert.rejects(withLease(db, "job", 60_000, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await holderOf("job"), undefined);
});
