// BH-19: admin lists page without gaps, the review queues see every seller,
// and the report's totals match the documents.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { adminPage, listModerationQueue, pageUsersForAdmin, pageWithdrawalsForAdmin } from "./admin-reads.ts";
import { Collections, userProfileCol } from "./collections.ts";
import { generateReport } from "./reports.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();

beforeEach(resetDb);
after(() => db.terminate());

const seedUsers = async (count: number) => {
  const batch = db.batch();
  for (let i = 0; i < count; i++) {
    batch.set(db.collection(Collections.users).doc(`u${String(i).padStart(3, "0")}`), { role: "customer", status: "active", name: `u${i}`, email: `u${i}@example.test` });
  }
  await batch.commit();
};

test("a submitted artist is in the KYC queue however many accounts come first", async () => {
  await seedUsers(120);
  await db.collection(Collections.users).doc("zz-artist").set({ role: "artist", status: "active", name: "Late", email: "late@example.test" });
  await db.collection(userProfileCol("zz-artist")).doc("data").set({ aadhaarStatus: "submitted" });
  assert.deepEqual((await listModerationQueue(db, "kyc")).map((u) => u.id), ["zz-artist"]);
});

test("user pages follow the cursor to the end, each account once", async () => {
  await seedUsers(7);
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await pageUsersForAdmin(db, undefined, adminPage("3", cursor));
    seen.push(...page.users.map((u) => u.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  assert.deepEqual(seen.sort(), ["u000", "u001", "u002", "u003", "u004", "u005", "u006"]);
  await assert.rejects(pageUsersForAdmin(db, undefined, { cursor: "nobody" }), /No such cursor/);
  await assert.rejects(pageUsersForAdmin(db, undefined, { cursor: "a/b" }), /No such cursor/);
});

test("withdrawals page newest first, and come whole without a limit", async () => {
  for (let i = 1; i <= 3; i++) {
    await db.collection(Collections.withdrawalRequests).doc(`w${i}`).set({ userId: "u1", amountPaise: i, status: "pending", requestedAt: new Date(2026, 0, i) });
  }
  const first = await pageWithdrawalsForAdmin(db, adminPage("2"));
  assert.deepEqual(first.withdrawals.map((w) => w.id), ["w3", "w2"]);
  const second = await pageWithdrawalsForAdmin(db, adminPage("2", first.nextCursor!));
  assert.deepEqual([second.withdrawals.map((w) => w.id), second.nextCursor], [["w1"], null]);
  assert.equal((await pageWithdrawalsForAdmin(db)).withdrawals.length, 3);
});

test("report totals are summed by Firestore", async () => {
  await db.collection(Collections.orders).add({ gstPaise: 500 });
  await db.collection(Collections.orders).add({ gstPaise: 250 });
  await db.collection(Collections.settlements).add({ artistAmountPaise: 9000 });
  const report = await generateReport(db, "gst");
  assert.deepEqual([report.totalOrders, report.totalGstPaise, report.totalSettledPaise], [2, 750, 9000]);
});
