// Extra identity or address proofs a user uploads for KYC (BH-20). The files
// sit in the private bucket under kyc/{uid}/, which no public route serves;
// this holds only the record of each, under users/{uid}/kycDocuments, which
// firestore.rules closes to every client. Admins read both through the API.

import { FieldValue, type Firestore, type Timestamp } from "firebase-admin/firestore";
import { Collections } from "./collections.ts";
import { DbError } from "./errors.ts";

export class KycDocumentError extends DbError {}

export const KYC_DOCUMENT_KINDS = ["identity", "address", "other"] as const;
export type KycDocumentKind = (typeof KYC_DOCUMENT_KINDS)[number];

/** Accepted content type -> file extension. */
export const KYC_CONTENT_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" } as const;
export type KycContentType = keyof typeof KYC_CONTENT_TYPES;

export const MAX_KYC_BYTES = 10 * 1024 * 1024;
export const MAX_KYC_DOCUMENTS = 20;

export interface KycDocument {
  id: string;
  kind: KycDocumentKind;
  contentType: KycContentType;
  sizeBytes: number;
  fileName: string | null;
  uploadedAt: string;
}

interface StoredKycDocument extends Omit<KycDocument, "id" | "uploadedAt"> {
  key: string;
  uploadedAt: Timestamp;
}

const documentsOf = (db: Firestore, userId: string) => db.collection(Collections.users).doc(userId).collection("kycDocuments");

/** What the bytes are, whatever the request claims. Null for anything else. */
export function sniffKycType(body: Buffer): KycContentType | null {
  const starts = (hex: string, at = 0) => body.subarray(at, at + hex.length / 2).toString("hex") === hex;
  if (starts("ffd8ff")) return "image/jpeg";
  if (starts("89504e470d0a1a0a")) return "image/png";
  if (starts("52494646") && starts("57454250", 8)) return "image/webp";
  if (starts("255044462d")) return "application/pdf";
  return null;
}

export function newKycDocumentKey(db: Firestore, userId: string, contentType: KycContentType): { documentId: string; key: string } {
  const documentId = documentsOf(db, userId).doc().id;
  return { documentId, key: `kyc/${userId}/${documentId}.${KYC_CONTENT_TYPES[contentType]}` };
}

/** Records an uploaded file. The count and the write share a transaction, so parallel uploads can't pass the cap. */
export async function addKycDocument(
  db: Firestore,
  input: { userId: string; documentId: string; key: string; kind: KycDocumentKind; contentType: KycContentType; sizeBytes: number; fileName: string | null },
): Promise<void> {
  const { userId, documentId, ...doc } = input;
  const documents = documentsOf(db, userId);
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(documents);
    if (existing.size >= MAX_KYC_DOCUMENTS) throw new KycDocumentError(`You can upload up to ${MAX_KYC_DOCUMENTS} documents. Contact support to replace one.`);
    tx.create(documents.doc(documentId), { ...doc, uploadedAt: FieldValue.serverTimestamp() });
  });
}

const toDocument = (id: string, d: StoredKycDocument): KycDocument => ({
  id,
  kind: d.kind,
  contentType: d.contentType,
  sizeBytes: d.sizeBytes,
  fileName: d.fileName,
  uploadedAt: d.uploadedAt.toDate().toISOString(),
});

/** Newest first. */
export async function listKycDocuments(db: Firestore, userId: string): Promise<KycDocument[]> {
  const snap = await documentsOf(db, userId).orderBy("uploadedAt", "desc").get();
  return snap.docs.map((d) => toDocument(d.id, d.data() as StoredKycDocument));
}

/** The storage key of one of this user's documents, or null. */
export async function getKycDocumentKey(db: Firestore, userId: string, documentId: string): Promise<string | null> {
  const snap = await documentsOf(db, userId).doc(documentId).get();
  return snap.exists ? (snap.data() as StoredKycDocument).key : null;
}
