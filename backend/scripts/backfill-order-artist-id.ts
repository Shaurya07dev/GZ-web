// One-shot: populate OrderDoc.artistId on legacy orders that predate
// 2026-10-30 (when the field was added). Reads artwork.artistId and
// stamps it onto the order. Idempotent — skips orders that already
// have artistId set.
//
//   node --experimental-strip-types backend/scripts/backfill-order-artist-id.ts          # dry run
//   node --experimental-strip-types backend/scripts/backfill-order-artist-id.ts --apply

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Collections,
  createDb,
  type ArtworkDoc,
  type OrderDoc,
} from "../packages/db/src/index.ts";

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

const ordersSnap = await db.collection(Collections.orders).get();
console.log(`Scanning ${ordersSnap.size} orders.`);
let repaired = 0;
let alreadySet = 0;
let noArtwork = 0;
let noArtworkArtist = 0;

for (const orderDoc of ordersSnap.docs) {
  const order = orderDoc.data() as OrderDoc;
  if (order.artistId) {
    alreadySet++;
    continue;
  }
  const artworkSnap = await db
    .collection(Collections.artworks)
    .doc(order.artworkId)
    .get();
  if (!artworkSnap.exists) {
    noArtwork++;
    continue;
  }
  const artwork = artworkSnap.data() as ArtworkDoc;
  if (!artwork.artistId) {
    noArtworkArtist++;
    continue;
  }
  console.log(`  order ${orderDoc.id} → artistId=${artwork.artistId}`);
  if (apply) {
    await orderDoc.ref.update({ artistId: artwork.artistId });
    repaired++;
  }
}

console.log(`\nDone.`);
console.log(`  ${apply ? "Repaired" : "Would repair"}: ${apply ? repaired : ordersSnap.size - alreadySet - noArtwork - noArtworkArtist}`);
console.log(`  Already had artistId: ${alreadySet}`);
console.log(`  Artwork missing: ${noArtwork}`);
console.log(`  Artwork has no artistId: ${noArtworkArtist}`);
if (!apply) console.log(`\nRe-run with --apply to write.`);
