// BH-20: a KYC proof is typed by its bytes, belongs to one account, and the
// per-user cap holds under parallel uploads.

import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { MAX_KYC_DOCUMENTS, addKycDocument, getKycDocumentKey, listKycDocuments, newKycDocumentKey, sniffKycType } from "./kyc-documents.ts";
import { getTestDb, resetDb } from "./testing/emulator.ts";

const db = getTestDb();

const add = async (userId: string) => {
  const { documentId, key } = newKycDocumentKey(db, userId, "application/pdf");
  await addKycDocument(db, { userId, documentId, key, kind: "address", contentType: "application/pdf", sizeBytes: 16, fileName: "lease.pdf" });
  return { documentId, key };
};

beforeEach(resetDb);
after(() => db.terminate());

test("the type comes from the bytes", () => {
  const sniff = (hex: string) => sniffKycType(Buffer.from(hex, "hex"));
  assert.equal(sniff("ffd8ffe0"), "image/jpeg");
  assert.equal(sniff("89504e470d0a1a0a"), "image/png");
  assert.equal(sniffKycType(Buffer.from("RIFF0000WEBPVP8 ")), "image/webp");
  assert.equal(sniffKycType(Buffer.from("%PDF-1.7")), "application/pdf");
  assert.equal(sniffKycType(Buffer.from("RIFF0000WAVEfmt ")), null);
  assert.equal(sniffKycType(Buffer.from("<html><script>")), null);
  assert.equal(sniff("ff"), null);
});

test("a document is listed for its owner and can't be opened through another account", async () => {
  const { documentId, key } = await add("alice");
  assert.equal(key, `kyc/alice/${documentId}.pdf`);
  const documents = await listKycDocuments(db, "alice");
  assert.deepEqual(documents.map((d) => [d.id, d.kind, d.fileName]), [[documentId, "address", "lease.pdf"]]);
  assert.equal(await getKycDocumentKey(db, "alice", documentId), key);
  assert.equal(await getKycDocumentKey(db, "bob", documentId), null);
  assert.deepEqual(await listKycDocuments(db, "bob"), []);
});

test("parallel uploads can't pass the per-user cap", async () => {
  for (let i = 0; i < MAX_KYC_DOCUMENTS - 1; i++) await add("alice");
  const results = await Promise.allSettled([add("alice"), add("alice"), add("alice")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await listKycDocuments(db, "alice")).length, MAX_KYC_DOCUMENTS);
});
