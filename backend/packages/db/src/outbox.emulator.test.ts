// BH-19: queued mail is sent once, retried with a growing wait when it fails,
// and set aside after the last retry.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { Timestamp } from "firebase-admin/firestore";
import { drainOutbox, enqueueMail, type OutboxDoc, type OutboxMail } from "./outbox.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();
const mail = (key: string): OutboxMail => ({ to: ["a@example.test"], subject: "s", html: "<p>h</p>", text: "h", idempotencyKey: key, replyTo: undefined });
const queued = async () => (await db.collection("outbox").get()).docs.map((d) => d.data() as OutboxDoc);

beforeEach(resetDb);
after(() => db.terminate());

test("a queued mail is sent once and removed", async () => {
  await enqueueMail(db, mail("order-paid-buyer/o1"));
  await enqueueMail(db, mail("order-paid-buyer/o1"));
  const sent: string[] = [];
  const send = async (m: OutboxMail) => (sent.push(m.idempotencyKey), true);
  assert.equal(await drainOutbox(db, send, { gapMs: 0 }), 1);
  assert.equal(await drainOutbox(db, send, { gapMs: 0 }), 0);
  assert.deepEqual(sent, ["order-paid-buyer/o1"]);
  assert.deepEqual(await queued(), []);
});

test("a failed send waits, is retried, and is set aside after the last retry", async () => {
  await enqueueMail(db, mail("payment-failed/o2"));
  const fail = async () => false;
  await drainOutbox(db, fail, { gapMs: 0 });
  const [once] = await queued();
  assert.equal(once!.attempts, 1);
  assert.ok(once!.nextAttemptAt!.toMillis() > Date.now(), "not due again yet");
  assert.equal(await drainOutbox(db, fail, { gapMs: 0 }), 0);

  for (let attempt = 2; attempt <= 6; attempt++) {
    await db.collection("outbox").doc(encodeURIComponent("payment-failed/o2")).update({ nextAttemptAt: Timestamp.now() });
    await drainOutbox(db, async () => Promise.reject(new Error("network")), { gapMs: 0 });
  }
  const [dead] = await queued();
  assert.deepEqual([dead!.attempts, dead!.nextAttemptAt], [6, null]);
  assert.equal(await drainOutbox(db, async () => true, { gapMs: 0 }), 0);
});
