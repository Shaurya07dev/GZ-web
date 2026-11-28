// One-shot repair: holdings created by finalizeReservationIntent BEFORE
// commit 7ffa70a have no ledger entries. The Razorpay payment IS real
// (sitting in gateway escrow until T+2/3) but our books show zero
// movement on gateway_escrow / aggregator_held, which breaks any
// downstream sale-release / return-release accounting.
//
// Walks every finalized reservation intent, inspects its sibling ledger
// entries, and posts the missing reservationIntentPayAndHoldPostings
// bundle. Idempotency keys are `intent:<id>:pay-and-hold:0..3` so
// re-running the script is safe — Firestore rejects dupes via the
// ALREADY_EXISTS create path.
//
//   node --experimental-strip-types backend/scripts/backfill-intent-ledger.ts         # dry run
//   node --experimental-strip-types backend/scripts/backfill-intent-ledger.ts --apply

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Collections,
  createDb,
  type ReservationIntentDoc,
} from "../packages/db/src/index.ts";
import { reservationIntentPayAndHoldPostings } from "../packages/domain/src/index.ts";
import { FieldValue } from "firebase-admin/firestore";

const root = resolve(import.meta.dirname, "..");
function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]!] === undefined) {
      process.env[m[1]!] = m[2]!.replace(/^"|"$/g, "");
    }
  }
}
loadDotEnv(resolve(root, "..", ".env"));
loadDotEnv(resolve(root, "apps", "api", ".env"));

const projectId = process.env.FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not set");

const apply = process.argv.includes("--apply");
const db = createDb(projectId);

const intentsSnap = await db
  .collection(Collections.reservationIntents)
  .where("status", "==", "finalized")
  .get();

console.log(`Found ${intentsSnap.size} finalized intents.`);
let repaired = 0;
let alreadyPosted = 0;
let skippedNoHolding = 0;
let skippedZeroAmount = 0;

for (const d of intentsSnap.docs) {
  const intent = d.data() as ReservationIntentDoc;
  if (!intent.holdingId) {
    skippedNoHolding++;
    continue;
  }
  const total = intent.advanceAmountPaise + intent.deliveryDepositPaise;
  if (total <= 0) {
    skippedZeroAmount++;
    continue;
  }

  // Probe: does the first idempotent entry already exist? If yes, this
  // intent was finalized AFTER the fix commit and already has entries.
  const probeId = `intent:${d.id}:pay-and-hold:0`;
  const probeSnap = await db
    .collection(Collections.ledgerEntries)
    .doc(probeId)
    .get();
  if (probeSnap.exists) {
    alreadyPosted++;
    continue;
  }

  console.log(
    `  intent ${d.id}  holding=${intent.holdingId}  advance=₹${intent.advanceAmountPaise / 100}  delivery=₹${intent.deliveryDepositPaise / 100}  → will post ₹${total / 100}`,
  );

  if (!apply) continue;

  const postings = reservationIntentPayAndHoldPostings({
    aggregatorId: intent.aggregatorId,
    advancePaise: intent.advanceAmountPaise,
    deliveryPaise: intent.deliveryDepositPaise,
  });
  const idempotencyPrefix = `intent:${d.id}:pay-and-hold`;

  await db.runTransaction(async (tx) => {
    for (let i = 0; i < postings.length; i++) {
      const posting = postings[i]!;
      const accountQuery = db
        .collection(Collections.ledgerAccounts)
        .where("type", "==", posting.accountType)
        .where("ownerId", "==", posting.ownerId ?? null);
      const existingAcct = await tx.get(accountQuery);
      let accountId: string;
      if (existingAcct.empty) {
        const acctRef = db.collection(Collections.ledgerAccounts).doc();
        tx.set(acctRef, {
          type: posting.accountType,
          ownerId: posting.ownerId ?? null,
        });
        accountId = acctRef.id;
      } else {
        accountId = existingAcct.docs[0]!.id;
      }
      const entryId = `${idempotencyPrefix}:${i}`;
      const entryRef = db.collection(Collections.ledgerEntries).doc(entryId);
      tx.create(entryRef, {
        transactionId: idempotencyPrefix,
        accountId,
        amountPaise: posting.amountPaise,
        reason: posting.reason,
        relatedOrderId: null,
        relatedHoldingId: intent.holdingId,
        idempotencyKey: entryId,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  });
  repaired++;
}

console.log(`\nDone.`);
console.log(
  `  ${apply ? "Repaired" : "Would repair"}: ${apply ? repaired : intentsSnap.size - alreadyPosted - skippedNoHolding - skippedZeroAmount}`,
);
console.log(`  Already posted (skipped): ${alreadyPosted}`);
console.log(`  No holdingId (skipped): ${skippedNoHolding}`);
console.log(`  Zero amount (skipped): ${skippedZeroAmount}`);
if (!apply) {
  console.log(`\nRe-run with --apply to write.`);
}
