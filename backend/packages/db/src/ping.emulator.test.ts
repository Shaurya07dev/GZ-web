import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Firestore } from "firebase-admin/firestore";
import { getTestDb } from "./testing/emulator.ts";
import { pingDb } from "./ping.ts";

const db = getTestDb();
after(() => db.terminate());

test("pingDb resolves when Firestore answers", async () => {
  await pingDb(db, 10_000);
});

test("pingDb gives up on a read that hangs, and passes on a read that fails", async () => {
  const fake = (get: () => Promise<unknown>) => ({ collection: () => ({ doc: () => ({ get }) }) }) as unknown as Firestore;
  await assert.rejects(pingDb(fake(() => new Promise(() => {})), 50), /did not answer within 50ms/);
  await assert.rejects(pingDb(fake(() => Promise.reject(new Error("unavailable"))), 10_000), /unavailable/);
});
