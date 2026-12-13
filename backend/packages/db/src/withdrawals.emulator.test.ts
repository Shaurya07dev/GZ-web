// Run: npm run test:emulator
//
// BH-08: two payouts racing each other can't both spend the same balance.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { approveWithdrawal, rejectWithdrawal, requestWithdrawal, WithdrawalError } from "./withdrawals.ts";
import { postLedgerEntries } from "./ledger-repository.ts";
import { getWalletBalance } from "./wallets.ts";
import { Collections, userProfileCol } from "./collections.ts";
import { getTestDb, resetDb, seedArtist, TEST_RATES } from "./testing/emulator.ts";

const db = getTestDb();
beforeEach(resetDb);
after(() => db.terminate());

const PAISE = 1_000_000;

/** An approved-KYC artist the platform owes `PAISE`. */
async function setup() {
  const { uid } = await seedArtist(db);
  await db.collection(userProfileCol(uid)).doc("data").set({ aadhaarStatus: "approved" });
  await postLedgerEntries(db, {
    postings: [
      { accountType: "artist_payable", ownerId: uid, amountPaise: -PAISE, reason: "marketplace_settlement" },
      { accountType: "platform_revenue", amountPaise: PAISE, reason: "marketplace_settlement" },
    ],
    idempotencyPrefix: `seed:${uid}`,
  });
  return uid;
}

const balance = async (uid: string) => (await getWalletBalance(db, "artist_payable", uid)).balancePaise;
const requests = async () => (await db.collection(Collections.withdrawalRequests).get()).docs;

function assertOneWinner(results: PromiseSettledResult<unknown>[]) {
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1, "exactly one call succeeds");
  for (const r of results) if (r.status === "rejected") assert.ok(r.reason instanceof WithdrawalError, `unexpected failure: ${r.reason}`);
}

test("two concurrent requests for the whole balance leave one request", async () => {
  const uid = await setup();
  const ask = () => requestWithdrawal({ db, userId: uid, accountType: "artist_payable", amountPaise: PAISE, rates: TEST_RATES });

  assertOneWinner(await Promise.allSettled([ask(), ask()]));
  assert.equal((await requests()).length, 1);
});

test("approving two different requests at once pays out only one", async () => {
  const uid = await setup();
  // Written directly: requestWithdrawal refuses the second, but the balance can also shrink after two honest requests.
  const ids = await Promise.all(
    [1, 2].map(async () => (await db.collection(Collections.withdrawalRequests).add({ userId: uid, amountPaise: PAISE, status: "pending" })).id),
  );

  assertOneWinner(await Promise.allSettled(ids.map((id) => approveWithdrawal(db, id, "artist_payable", "admin-1"))));
  assert.equal(await balance(uid), 0, "the ledger never goes negative");
  assert.deepEqual((await requests()).map((d) => d.get("status")).sort(), ["completed", "pending"]);
});

test("an approve racing a reject never pays out a rejected request", async () => {
  const uid = await setup();
  const { withdrawalId } = await requestWithdrawal({ db, userId: uid, accountType: "artist_payable", amountPaise: PAISE, rates: TEST_RATES });

  await Promise.allSettled([approveWithdrawal(db, withdrawalId, "artist_payable", "admin-1"), rejectWithdrawal(db, withdrawalId, "admin-2")]);

  const status = (await db.collection(Collections.withdrawalRequests).doc(withdrawalId).get()).get("status");
  assert.ok(status === "completed" || status === "rejected", `ended as ${status}`);
  assert.equal(await balance(uid), status === "completed" ? 0 : PAISE);
});
