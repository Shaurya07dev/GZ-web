// One-shot: seed the FY2026-27 invoice-sequence counter to a given value
// so the NEXT invoice stamped on the site picks up from there.
//
// Why this exists: the client issued their first two tax invoices
// manually (GZ/26-27/000001 for the real test order, and GZ/26-27/000002
// for the aggregator-channel sale to Manish Khandarkar). Those are the
// first two official invoices, so the on-site counter needs to start at
// 3. getOrCreateInvoice reads `invoiceCounters/{fiscalYear}.nextSeq`
// and uses that as the number it stamps, then increments. So we seed
// nextSeq=3 here.
//
// Dry run (default):
//   node --experimental-strip-types backend/scripts/seed-invoice-counter.ts
// Apply:
//   node --experimental-strip-types backend/scripts/seed-invoice-counter.ts --i-understand
//
// Overrides (handy for staging or re-seeding a later fiscal year):
//   --fiscal-year FY2027-28        default: current fiscal year
//   --next-seq 3                   default: 3

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Collections,
  createDb,
  type InvoiceCounterDoc,
} from "../packages/db/src/index.ts";

const root = resolve(import.meta.dirname, "..");

function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    if (!process.env[key]) process.env[key] = m[2]!.replace(/^"|"$/g, "");
  }
}
loadDotEnv(resolve(root, ".env"));

const args = process.argv.slice(2);
const APPLY = args.includes("--i-understand");

function arg(name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx < 0) return undefined;
  return args[idx + 1];
}

// India's fiscal year starts 1 April.
function currentFiscalYear(d = new Date()): string {
  const month = d.getUTCMonth(); // 0 = Jan
  const year = d.getUTCFullYear();
  const start = month >= 3 ? year : year - 1;
  const endShort = String((start + 1) % 100).padStart(2, "0");
  return `FY${start}-${endShort}`;
}

const FISCAL_YEAR = arg("--fiscal-year") ?? currentFiscalYear();
const NEXT_SEQ = Number(arg("--next-seq") ?? "3");
if (!Number.isInteger(NEXT_SEQ) || NEXT_SEQ < 1) {
  throw new Error(`--next-seq must be a positive integer, got ${NEXT_SEQ}`);
}

const projectId =
  process.env.FIREBASE_PROJECT_ID ?? process.env.GCP_PROJECT_ID ?? "";
if (!projectId) {
  throw new Error("Set FIREBASE_PROJECT_ID (or GCP_PROJECT_ID) before running.");
}
const { db } = createDb(projectId);

const ref = db.collection(Collections.invoiceCounters).doc(FISCAL_YEAR);
const snap = await ref.get();
const existing = snap.exists ? (snap.data() as InvoiceCounterDoc) : null;
const currentNextSeq = existing?.nextSeq ?? 1;

console.log(`project         : ${projectId}`);
console.log(`fiscal year     : ${FISCAL_YEAR}`);
console.log(`current nextSeq : ${currentNextSeq}${snap.exists ? "" : "  (counter doc does not exist)"}`);
console.log(`desired nextSeq : ${NEXT_SEQ}`);

if (currentNextSeq > NEXT_SEQ) {
  console.log("Refusing to WIND BACK a counter -- would collide with invoices already stamped.");
  console.log("If that's really what you want, delete the collision rows first and re-run.");
  process.exit(1);
}

if (currentNextSeq === NEXT_SEQ) {
  console.log("Counter is already at the desired value. Nothing to do.");
  process.exit(0);
}

if (!APPLY) {
  console.log("");
  console.log("DRY RUN. Pass --i-understand to write the change.");
  process.exit(0);
}

const doc: InvoiceCounterDoc = { fiscalYear: FISCAL_YEAR, nextSeq: NEXT_SEQ };
await ref.set(doc);
console.log(`Wrote invoiceCounters/${FISCAL_YEAR} = { nextSeq: ${NEXT_SEQ} }`);
