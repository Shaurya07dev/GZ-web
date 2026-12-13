// BH-05 data audit: lists the wallet credits the old seller-side resale
// completion posted with no buyer payment behind them, and reverses them.
//
//   node --experimental-strip-types backend/scripts/reverse-resale-credits.ts           # dry run: the report
//   node --experimental-strip-types backend/scripts/reverse-resale-credits.ts --apply   # post the reversals
//
// Idempotent: each listing is reversed at most once.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDb, reverseUnpaidResaleCredits } from "../packages/db/src/index.ts";

const root = resolve(import.meta.dirname, "..");
function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^"|"$/g, "");
  }
}
loadDotEnv(resolve(root, "..", ".env"));
loadDotEnv(resolve(root, "apps", "api", ".env"));

const projectId = process.env.FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not set");

const apply = process.argv.includes("--apply");
const rows = await reverseUnpaidResaleCredits(createDb(projectId).db, { apply });

console.log(`Project ${projectId}: ${rows.length} resale credit(s) with no captured payment.`);
for (const r of rows) {
  console.log(
    `${r.listingId}  seller=${r.sellerId}  paise=${r.amountPaise}  credited=${r.creditedAt?.toISOString() ?? "?"}  wallet=${r.walletBalancePaise}  ${r.reversed ? "reversed" : "NOT reversed"}`,
  );
}
if (!apply) console.log("Dry run: nothing written. Re-run with --apply to post the reversals.");
