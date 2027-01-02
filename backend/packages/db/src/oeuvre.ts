// Oeuvre (self-custody collector platform, galleryzone.art) — DB layer.
// See docs/OEUVRE_PLAN.md for the product spec and apps/api/src/
// oeuvre.controller.ts for the HTTP surface.
//
// Shapes live in collections.ts (OeuvreArtworkDoc, OeuvrePassportDoc,
// OeuvreNfcDoc, OeuvreTransferDoc). This file wraps the common reads
// and writes the controller needs.

import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { oeuvreResaleFeePostings } from "@galleryzone/domain";
import {
  Collections,
  oeuvreArtFormValues,
  oeuvreArtworkReviewStatusValues,
  oeuvreTransferStatusValues,
  type OeuvreArtForm,
  type OeuvreArtworkDoc,
  type OeuvreArtworkReviewStatus,
  type OeuvreNfcDoc,
  type OeuvrePassportDoc,
  type OeuvreSettlementDoc,
  type OeuvreTransferDoc,
  type OeuvreTransferFeeStatus,
  type OeuvreTransferStatus,
  type UserDoc,
} from "./collections.ts";
import { DbError } from "./errors.ts";
import { postLedgerEntriesInTx } from "./ledger-repository.ts";

export class OeuvreError extends DbError {}

export const TRANSFER_EXPIRY_DAYS = 30;

/** All View types are the client-safe shape: every Firestore Timestamp
 *  is serialised to an ISO string before the controller returns it.
 *  Direct JSON serialisation of a Firestore Timestamp object emits
 *  `{_seconds, _nanoseconds}` which a browser can't parse as a date —
 *  surfacing as "Invalid Date" on the passport page and elsewhere. */
export interface OeuvreArtworkView {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  artForm: OeuvreArtForm;
  medium: string;
  /** Specific tradition / style the piece belongs to (e.g. "Rajasthan:
   *  Phad Painting", "Ukiyo-e"). Added 26 Dec 2026 to bring .art Oeuvre
   *  uploads to parity with .in's Add Artwork form. Pre-existing docs
   *  round-trip as null. */
  artworkType: string | null;
  dimensions: string;
  artistName: string;
  yearCreated: number | null;
  acquiredNote: string | null;
  weightKg: number | null;
  /** Paise. Null means not priced yet. */
  pricePaise: number | null;
  /** Short human-readable ID — "GZO000123". Null on pre-1-Jan-2027
   *  docs that were created before the counter was added. */
  productCode: string | null;
  photoPaths: string[];
  passportId: string;
  hasNfc: boolean;
  reviewStatus: OeuvreArtworkReviewStatus;
  rejectReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  isCommission: boolean;
  feeStatus: "unpaid" | "paid";
  feeAmountPaise: number | null;
  feeCurrency: "INR" | "USD" | null;
  feePaidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OeuvreTransferView {
  id: string;
  artworkId: string;
  /** Denormalised at read time so a later title edit doesn't need a
   *  transfer rewrite. */
  artworkTitle: string;
  fromUserId: string;
  toContact: { email: string | null; phone: string | null };
  toUserId: string | null;
  status: OeuvreTransferStatus;
  initiatedAt: string;
  decidedAt: string | null;
  reason: string | null;
  expiresAt: string;
  /** Resale fee state. See `OeuvreTransferDoc` for the full story on
   *  how the 5% splits (2% artist royalty, 3% platform). */
  givingPricePaise: number;
  feeAmountPaise: number;
  artistRoyaltyPaise: number;
  platformFeePaise: number;
  feeStatus: OeuvreTransferFeeStatus;
  feePaidAt: string | null;
}

export interface OeuvrePassportChainEntry {
  userId: string;
  displayName: string;
  sinceAt: string;
  untilAt: string | null;
}

export interface OeuvrePassportView {
  passportId: string;
  artworkId: string;
  currentOwnerId: string;
  currentOwnerDisplayName: string;
  chain: OeuvrePassportChainEntry[];
  /** Fields the public passport page + display card need. All
   *  snapshots of the approved artwork doc at scan time. */
  artwork: {
    title: string;
    artForm: OeuvreArtForm;
    medium: string;
    artworkType: string | null;
    dimensions: string;
    artistName: string;
    yearCreated: number | null;
    acquiredNote: string | null;
    isCommission: boolean;
    pricePaise: number | null;
    productCode: string | null;
    photoPaths: string[];
  } | null;
}

// --- Serialisers --------------------------------------------------------

function tsToIso(ts: FirebaseFirestore.Timestamp | null | undefined): string | null {
  if (!ts) return null;
  return ts.toDate().toISOString();
}

function serializeArtwork(id: string, doc: OeuvreArtworkDoc): OeuvreArtworkView {
  return {
    id,
    ownerId: doc.ownerId,
    title: doc.title,
    description: doc.description,
    artForm: doc.artForm,
    medium: doc.medium,
    artworkType: doc.artworkType ?? null,
    dimensions: doc.dimensions,
    artistName: doc.artistName ?? "",
    yearCreated: doc.yearCreated ?? null,
    acquiredNote: doc.acquiredNote ?? null,
    weightKg: doc.weightKg,
    pricePaise: doc.pricePaise ?? null,
    productCode: doc.productCode ?? null,
    photoPaths: doc.photoPaths,
    passportId: doc.passportId,
    hasNfc: doc.hasNfc,
    reviewStatus: doc.reviewStatus ?? "draft",
    rejectReason: doc.rejectReason ?? null,
    submittedAt: tsToIso(doc.submittedAt),
    reviewedAt: tsToIso(doc.reviewedAt),
    reviewedBy: doc.reviewedBy ?? null,
    isCommission: doc.isCommission ?? false,
    feeStatus: doc.feeStatus ?? "unpaid",
    feeAmountPaise: doc.feeAmountPaise ?? null,
    feeCurrency: doc.feeCurrency ?? null,
    feePaidAt: tsToIso(doc.feePaidAt),
    createdAt: tsToIso(doc.createdAt) ?? new Date(0).toISOString(),
    updatedAt: tsToIso(doc.updatedAt) ?? new Date(0).toISOString(),
  };
}

function serializeTransfer(id: string, doc: OeuvreTransferDoc, artworkTitle: string): OeuvreTransferView {
  return {
    id,
    artworkId: doc.artworkId,
    artworkTitle,
    fromUserId: doc.fromUserId,
    toContact: doc.toContact,
    toUserId: doc.toUserId,
    status: doc.status,
    initiatedAt: tsToIso(doc.initiatedAt) ?? new Date(0).toISOString(),
    decidedAt: tsToIso(doc.decidedAt),
    reason: doc.reason,
    expiresAt: tsToIso(doc.expiresAt) ?? new Date(0).toISOString(),
    // Pre-fee-schema transfers (written before 18 Dec 2026) have no
    // fee fields — serialise them as "not_applicable" rather than
    // throwing, so the admin + owner UIs render the historical rows.
    givingPricePaise: doc.givingPricePaise ?? 0,
    feeAmountPaise: doc.feeAmountPaise ?? 0,
    artistRoyaltyPaise: doc.artistRoyaltyPaise ?? 0,
    platformFeePaise: doc.platformFeePaise ?? 0,
    feeStatus: doc.feeStatus ?? "not_applicable",
    feePaidAt: tsToIso(doc.feePaidAt),
  };
}

function serializePassport(passportId: string, doc: OeuvrePassportDoc, art: OeuvreArtworkDoc | undefined): OeuvrePassportView {
  return {
    passportId,
    artworkId: doc.artworkId,
    currentOwnerId: doc.currentOwnerId,
    currentOwnerDisplayName: doc.currentOwnerDisplayName,
    chain: doc.chain.map((row) => ({
      userId: row.userId,
      displayName: row.displayName,
      sinceAt: tsToIso(row.sinceAt) ?? new Date(0).toISOString(),
      untilAt: tsToIso(row.untilAt),
    })),
    artwork: art
      ? {
          title: art.title,
          artForm: art.artForm,
          medium: art.medium,
          artworkType: art.artworkType ?? null,
          dimensions: art.dimensions,
          artistName: art.artistName ?? "",
          yearCreated: art.yearCreated ?? null,
          acquiredNote: art.acquiredNote ?? null,
          isCommission: art.isCommission ?? false,
          pricePaise: art.pricePaise ?? null,
          productCode: art.productCode ?? null,
          photoPaths: art.photoPaths,
        }
      : null,
  };
}

/** Input for createArtwork. All provenance / COA fields are derived
 *  server-side; the caller supplies only what the user typed. */
export interface CreateOeuvreArtworkInput {
  ownerId: string;
  ownerDisplayName: string;
  title: string;
  description: string;
  artForm: OeuvreArtForm;
  medium: string;
  artworkType?: string | null;
  dimensions: string;
  /** Who made the artwork — free text. Required at submit, allowed to
   *  be empty in draft. */
  artistName?: string;
  yearCreated?: number | null;
  acquiredNote?: string | null;
  weightKg?: number | null;
  /** Paise. Optional. */
  pricePaise?: number | null;
}

/**
 * Create an artwork + its matching public passport in one transaction.
 * The passport id is stamped on both docs; neither can exist without
 * the other, and NFC/QR scans resolve by passport id.
 *
 * Fails cleanly on validation errors — the controller surfaces the
 * message. Server-side normalisation here matches the controller's
 * zod schema; both exist as belt-and-braces (a direct DB call would
 * bypass the controller).
 */
/** Monotonic Oeuvre productCode counter — "GZTR000001" (TR = "transfer"
 *  / traditional-art — the prefix the client picked on 2 Jan 2027 to
 *  keep the Oeuvre series distinct from .in's marketplace GZ series).
 *  Separate counter doc from the marketplace one so the two series
 *  don't share numbering and neither can skip the other. Same
 *  not-perfectly-gapless race tradeoff documented on nextProductCode
 *  in artist-artworks.ts: two concurrent submissions reading before
 *  either commits could compute the same next value, which the wider
 *  app treats as acceptable. */
async function nextOeuvreProductCode(db: Firestore): Promise<string> {
  const counterRef = db.collection("_counters").doc("oeuvreArtworks");
  const next = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const n = ((snap.data()?.value as number) ?? 0) + 1;
    tx.set(counterRef, { value: n }, { merge: true });
    return n;
  });
  return `GZTR${String(next).padStart(6, "0")}`;
}

export async function createOeuvreArtwork(
  db: Firestore,
  input: CreateOeuvreArtworkInput,
): Promise<{ artworkId: string; passportId: string }> {
  if (!input.title.trim()) throw new OeuvreError("Title is required");
  if (!input.ownerId) throw new OeuvreError("ownerId is required");
  if (!(oeuvreArtFormValues as readonly string[]).includes(input.artForm)) {
    throw new OeuvreError(`Invalid artForm "${input.artForm}"`);
  }

  const artworkRef = db.collection(Collections.oeuvreArtworks).doc();
  const passportRef = db.collection(Collections.oeuvrePassports).doc();
  const nfcRef = db.collection(Collections.oeuvreNfc).doc(artworkRef.id);
  // Short, human-readable ID — "GZO000123". Allocated outside the
  // transaction because tx.get on a counter + the tx.set below would
  // need to be the first reads in the tx; we already have several
  // other reads (via the nested set) so we keep this simple. Same
  // race-condition tradeoff the marketplace nextProductCode has,
  // documented there.
  const productCode = await nextOeuvreProductCode(db);

  await db.runTransaction(async (tx) => {
    const now = Timestamp.now();
    const artworkDoc: OeuvreArtworkDoc = {
      ownerId: input.ownerId,
      title: input.title.trim(),
      description: input.description.trim(),
      artForm: input.artForm,
      medium: input.medium.trim(),
      artworkType: input.artworkType?.trim() || null,
      dimensions: input.dimensions.trim(),
      artistName: (input.artistName ?? "").trim(),
      yearCreated: input.yearCreated ?? null,
      acquiredNote: input.acquiredNote?.trim() || null,
      weightKg: input.weightKg ?? null,
      pricePaise: input.pricePaise ?? null,
      productCode,
      photoPaths: [],
      passportId: passportRef.id,
      hasNfc: false,
      reviewStatus: "draft",
      rejectReason: null,
      submittedAt: null,
      reviewedAt: null,
      reviewedBy: null,
      isCommission: false,
      feeStatus: "unpaid",
      feeRazorpayOrderId: null,
      feeRazorpayPaymentId: null,
      feeAmountPaise: null,
      feeCurrency: null,
      feePaidAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const passportDoc: OeuvrePassportDoc = {
      artworkId: artworkRef.id,
      currentOwnerId: input.ownerId,
      currentOwnerDisplayName: input.ownerDisplayName,
      chain: [
        {
          userId: input.ownerId,
          displayName: input.ownerDisplayName,
          sinceAt: now,
          untilAt: null,
        },
      ],
    };
    const nfcDoc: OeuvreNfcDoc = {
      tagUid: null,
      linkedAt: null,
      lockedAt: null,
      reminder48hAt: null,
      reminder5dAt: null,
      reminder7dAt: null,
    };
    tx.create(artworkRef, artworkDoc);
    tx.create(passportRef, passportDoc);
    tx.create(nfcRef, nfcDoc);
  });

  return { artworkId: artworkRef.id, passportId: passportRef.id };
}

/** Does the current caller own this artwork? Used by every mutation
 *  endpoint before it writes. */
export async function assertOwnsOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  userId: string,
): Promise<OeuvreArtworkView> {
  const snap = await db.collection(Collections.oeuvreArtworks).doc(artworkId).get();
  if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
  const doc = snap.data() as OeuvreArtworkDoc;
  if (doc.ownerId !== userId) {
    throw new OeuvreError("This artwork isn't yours");
  }
  return serializeArtwork(artworkId, doc);
}

/** Owner's own collection — just their own pieces, newest first. */
export async function listMyOeuvreArtworks(
  db: Firestore,
  ownerId: string,
): Promise<OeuvreArtworkView[]> {
  const snap = await db
    .collection(Collections.oeuvreArtworks)
    .where("ownerId", "==", ownerId)
    .get();
  const rows = snap.docs.map((d) => serializeArtwork(d.id, d.data() as OeuvreArtworkDoc));
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/** Get one artwork — owner-only read for the detail page. */
export async function getMyOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  ownerId: string,
): Promise<OeuvreArtworkView | null> {
  const snap = await db.collection(Collections.oeuvreArtworks).doc(artworkId).get();
  if (!snap.exists) return null;
  const doc = snap.data() as OeuvreArtworkDoc;
  if (doc.ownerId !== ownerId) return null;
  return serializeArtwork(artworkId, doc);
}

/** Patch an artwork's metadata. Allowed only in draft/rejected states
 *  (once approved, metadata is frozen — this is what the passport
 *  depends on). Also refused once the NFC tag is linked. */
export interface UpdateOeuvreArtworkPatch {
  title?: string | undefined;
  description?: string | undefined;
  artForm?: OeuvreArtForm | undefined;
  medium?: string | undefined;
  artworkType?: string | null | undefined;
  dimensions?: string | undefined;
  artistName?: string | undefined;
  yearCreated?: number | null | undefined;
  acquiredNote?: string | null | undefined;
  weightKg?: number | null | undefined;
  pricePaise?: number | null | undefined;
}
export async function updateOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  ownerId: string,
  patch: UpdateOeuvreArtworkPatch,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if (doc.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    if (doc.hasNfc) {
      throw new OeuvreError(
        "This artwork's NFC tag is already linked — metadata is locked. Admin can unlink the tag to re-open edits.",
      );
    }
    const status = doc.reviewStatus ?? "draft";
    if (status === "approved") {
      throw new OeuvreError(
        "This piece is approved — metadata is frozen. Contact support if a correction is needed.",
      );
    }
    if (status === "submitted") {
      throw new OeuvreError(
        "This piece is under review — wait for the admin decision before editing, or resubmit after any rejection.",
      );
    }
    const normalised: Partial<OeuvreArtworkDoc> = {};
    if (patch.title !== undefined) normalised.title = patch.title.trim();
    if (patch.description !== undefined) normalised.description = patch.description.trim();
    if (patch.artForm !== undefined) {
      if (!(oeuvreArtFormValues as readonly string[]).includes(patch.artForm)) {
        throw new OeuvreError(`Invalid artForm "${patch.artForm}"`);
      }
      normalised.artForm = patch.artForm;
    }
    if (patch.medium !== undefined) normalised.medium = patch.medium.trim();
    if (patch.artworkType !== undefined) {
      normalised.artworkType = patch.artworkType?.trim() || null;
    }
    if (patch.dimensions !== undefined) normalised.dimensions = patch.dimensions.trim();
    if (patch.artistName !== undefined) normalised.artistName = patch.artistName.trim();
    if (patch.yearCreated !== undefined) normalised.yearCreated = patch.yearCreated;
    if (patch.acquiredNote !== undefined) normalised.acquiredNote = patch.acquiredNote?.trim() || null;
    if (patch.weightKg !== undefined) normalised.weightKg = patch.weightKg;
    if (patch.pricePaise !== undefined) normalised.pricePaise = patch.pricePaise;
    tx.update(ref, { ...normalised, updatedAt: Timestamp.now() });
  });
}

/** Delete an artwork. Only when NFC is unlinked (deleting a linked
 *  piece would orphan a physical tag). Deletes the passport + NFC
 *  docs too — nothing reads a passport for a deleted artwork. */
export async function deleteOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  ownerId: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  // Pre-check the pending-transfer guard OUTSIDE the transaction — a
  // where() query inside a Firestore txn would need a readOnly txn, and
  // the inside work writes. The window between check and delete is
  // acceptable: initiate also won't let a new transfer be created
  // because the artwork row is gone by then.
  const pendingSnap = await db
    .collection(Collections.oeuvreTransfers)
    .where("artworkId", "==", artworkId)
    .where("status", "==", "pending")
    .limit(1)
    .get();
  if (!pendingSnap.empty) {
    throw new OeuvreError(
      "A transfer is pending on this piece — cancel it before deleting (fee-paid transfers can't be cancelled; let the recipient decide or wait for expiry).",
    );
  }
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if (doc.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    if (doc.hasNfc) {
      throw new OeuvreError(
        "NFC tag is linked — delete refused. Admin must unlink the tag first.",
      );
    }
    tx.delete(ref);
    tx.delete(db.collection(Collections.oeuvrePassports).doc(doc.passportId));
    tx.delete(db.collection(Collections.oeuvreNfc).doc(artworkId));
  });
}

/** Append a photo path after the browser has PUT the file to GCS. */
export async function appendOeuvrePhoto(
  db: Firestore,
  artworkId: string,
  ownerId: string,
  gcsPath: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if (doc.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    if (doc.photoPaths.length >= 8) {
      throw new OeuvreError("Maximum 8 photos per artwork");
    }
    if (doc.photoPaths.includes(gcsPath)) return;
    tx.update(ref, {
      photoPaths: [...doc.photoPaths, gcsPath],
      updatedAt: Timestamp.now(),
    });
  });
}

/**
 * Link an NFC tag UID to an artwork. Fails if:
 * - The caller doesn't own the artwork
 * - The tag UID is already linked to another oeuvre piece OR a
 *   marketplace artwork (first linker wins — product decision)
 * - The artwork already has a different tag linked
 *
 * Idempotent: re-linking the same UID is a no-op.
 */
export async function linkOeuvreNfc(
  db: Firestore,
  artworkId: string,
  ownerId: string,
  tagUid: string,
): Promise<void> {
  const normalisedUid = tagUid.trim().toUpperCase();
  if (!/^[0-9A-F]{8,}$/i.test(normalisedUid)) {
    throw new OeuvreError("Invalid NFC tag UID");
  }

  // Cross-product uniqueness: refuse to link a UID already registered
  // against a marketplace artwork. Marketplace artworkNfc.tagUid is
  // the source of truth; checked outside the tx (consistency is
  // eventual — if a race matters, product chooses "first write wins"
  // and the second attempt here would then fail inside the tx too).
  const marketplaceCollision = await db
    .collection(Collections.artworkNfc)
    .where("tagUid", "==", normalisedUid)
    .limit(1)
    .get();
  if (!marketplaceCollision.empty) {
    throw new OeuvreError(
      "This NFC tag is already linked to a marketplace artwork. Each tag can only back one artwork.",
    );
  }

  const nfcRef = db.collection(Collections.oeuvreNfc).doc(artworkId);
  const artRef = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    // Oeuvre-side collision — another oeuvre piece with this tag.
    const dup = await tx.get(
      db.collection(Collections.oeuvreNfc).where("tagUid", "==", normalisedUid).limit(1),
    );
    const other = dup.docs.find((d) => d.id !== artworkId);
    if (other) {
      throw new OeuvreError(
        "This NFC tag is already linked to another Oeuvre piece. Unlink it first.",
      );
    }

    const [nfcSnap, artSnap] = await Promise.all([tx.get(nfcRef), tx.get(artRef)]);
    if (!artSnap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const art = artSnap.data() as OeuvreArtworkDoc;
    if (art.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    // Review-flow gate: can't link an NFC tag until the admin has
    // approved the piece. Otherwise anyone could register junk and
    // stamp a tag with it. Owner directive 17 Dec 2026.
    if ((art.reviewStatus ?? "draft") !== "approved") {
      throw new OeuvreError(
        "Submit this piece for review and wait for approval before linking an NFC tag.",
      );
    }
    const nfc = (nfcSnap.data() as OeuvreNfcDoc | undefined) ?? {
      tagUid: null,
      linkedAt: null,
      lockedAt: null,
      reminder48hAt: null,
      reminder5dAt: null,
      reminder7dAt: null,
    };
    if (nfc.tagUid && nfc.tagUid !== normalisedUid) {
      throw new OeuvreError(
        "This artwork already has a different tag linked. Admin must unlink the current tag first.",
      );
    }
    if (nfc.tagUid === normalisedUid) return;
    tx.set(nfcRef, {
      ...nfc,
      tagUid: normalisedUid,
      linkedAt: Timestamp.now(),
    });
    tx.update(artRef, { hasNfc: true, updatedAt: Timestamp.now() });
  });
}

/** Final lock — after this, the chip cannot be re-written. Idempotent. */
export async function lockOeuvreNfc(
  db: Firestore,
  artworkId: string,
  ownerId: string,
): Promise<void> {
  const nfcRef = db.collection(Collections.oeuvreNfc).doc(artworkId);
  const artRef = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const [nfcSnap, artSnap] = await Promise.all([tx.get(nfcRef), tx.get(artRef)]);
    if (!artSnap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const art = artSnap.data() as OeuvreArtworkDoc;
    if (art.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    const nfc = nfcSnap.data() as OeuvreNfcDoc | undefined;
    if (!nfc?.tagUid) {
      throw new OeuvreError("No tag linked — nothing to lock");
    }
    if (nfc.lockedAt) return;
    tx.update(nfcRef, { lockedAt: Timestamp.now() });
  });
}

/** Admin-only path to unlink a tag (for defective chips, lost/stolen
 *  reports, mis-link corrections). Flipping hasNfc also re-opens the
 *  metadata-edit lock. Does not clear lockedAt — a locked tag is
 *  physically locked regardless of what the server says. */
export async function adminUnlinkOeuvreNfc(
  db: Firestore,
  artworkId: string,
  adminUid: string,
  reason: string,
): Promise<void> {
  const nfcRef = db.collection(Collections.oeuvreNfc).doc(artworkId);
  const artRef = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const [nfcSnap, artSnap] = await Promise.all([tx.get(nfcRef), tx.get(artRef)]);
    if (!artSnap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const nfc = nfcSnap.data() as OeuvreNfcDoc | undefined;
    if (!nfc?.tagUid) return;
    tx.set(
      nfcRef,
      {
        tagUid: null,
        linkedAt: null,
        reminder48hAt: null,
        reminder5dAt: null,
        reminder7dAt: null,
      },
      { merge: true },
    );
    tx.update(artRef, { hasNfc: false, updatedAt: Timestamp.now() });
    tx.create(db.collection(Collections.auditLog).doc(), {
      adminId: adminUid,
      action: "oeuvre.nfc_unlinked",
      entityType: "oeuvre_artwork",
      entityId: artworkId,
      entityLabel: null,
      detail: { reason },
      createdAt: new Date(),
    });
  });
}

/** Public passport read — what the NFC scan page calls. Unapproved
 *  pieces render as "not found" to the public (same 404 as a deleted
 *  one) — the owner should go through review before the passport is
 *  reachable. Owner's own detail page still shows a draft; only the
 *  public endpoint is gated. */
export async function readOeuvrePassport(
  db: Firestore,
  passportId: string,
): Promise<OeuvrePassportView | null> {
  const snap = await db.collection(Collections.oeuvrePassports).doc(passportId).get();
  if (!snap.exists) return null;
  const doc = snap.data() as OeuvrePassportDoc;
  const artSnap = await db.collection(Collections.oeuvreArtworks).doc(doc.artworkId).get();
  const art = artSnap.data() as OeuvreArtworkDoc | undefined;
  // Review-flow gate: draft / submitted / rejected pieces are not
  // publicly visible. Return null so the page renders as "not found".
  if (art && (art.reviewStatus ?? "draft") !== "approved") return null;
  return serializePassport(passportId, doc, art);
}

// --- Transfers ----------------------------------------------------------

export interface InitiateOeuvreTransferInput {
  artworkId: string;
  fromUserId: string;
  toEmail: string | null;
  toPhone: string | null;
  /** Price the piece is changing hands at, in paise. Minimum 1 paise
   *  (a 0 price is a gift / internal move; today the UI doesn't offer
   *  that path so the server treats it as a validation error). */
  givingPricePaise: number;
}

/** Resale fee rate on an Oeuvre transfer — 5% of the giving price.
 *  Lives in code (not config) because a change isn't a routine knob;
 *  it needs a migration pass over pending transfers. */
export const OEUVRE_RESALE_FEE_PERCENT = 5;
/** Of that 5%, 2% is the artist royalty. The remaining 3% is the
 *  platform margin. Both expressed as a percent of the giving price,
 *  not a share of the 5%, so the arithmetic reads the same way as
 *  the owner-facing copy. */
export const OEUVRE_ARTIST_ROYALTY_PERCENT = 2;
export const OEUVRE_PLATFORM_FEE_PERCENT = 3;

/** Split the fee from a giving price. Round each share independently
 *  then let the platform share absorb any rounding delta so the pieces
 *  always add up to `feeAmountPaise` exactly. */
export function computeOeuvreResaleSplit(givingPricePaise: number): {
  feeAmountPaise: number;
  artistRoyaltyPaise: number;
  platformFeePaise: number;
} {
  const feeAmountPaise = Math.round((givingPricePaise * OEUVRE_RESALE_FEE_PERCENT) / 100);
  const artistRoyaltyPaise = Math.round((givingPricePaise * OEUVRE_ARTIST_ROYALTY_PERCENT) / 100);
  const platformFeePaise = feeAmountPaise - artistRoyaltyPaise;
  return { feeAmountPaise, artistRoyaltyPaise, platformFeePaise };
}

export async function initiateOeuvreTransfer(
  db: Firestore,
  input: InitiateOeuvreTransferInput,
): Promise<{ transferId: string; toUserId: string | null }> {
  if (!input.toEmail && !input.toPhone) {
    throw new OeuvreError("Provide the recipient's email or phone");
  }
  if (!Number.isFinite(input.givingPricePaise) || input.givingPricePaise < 1) {
    throw new OeuvreError("Enter the price the piece is changing hands at");
  }
  const artRef = db.collection(Collections.oeuvreArtworks).doc(input.artworkId);
  const artSnap = await artRef.get();
  if (!artSnap.exists) throw new OeuvreError(`No artwork ${input.artworkId}`);
  const art = artSnap.data() as OeuvreArtworkDoc;
  if (art.ownerId !== input.fromUserId) {
    throw new OeuvreError("You don't own this artwork");
  }
  // Owner directive 2 Jan 2027: "transfer ownership (without nfc
  // linking transfer ownership is happening) not completed". The NFC
  // chip is the physical anchor of the chain of custody — handing
  // ownership over before the current owner has linked and locked a
  // chip would break the provenance promise the passport makes.
  // Refuse until a chip is linked.
  if (!art.hasNfc) {
    throw new OeuvreError(
      "Link an NFC chip to this piece before transferring ownership. The chip is the physical proof the passport chain depends on.",
    );
  }

  // Refuse if there's already a pending transfer — one at a time.
  const pendingSnap = await db
    .collection(Collections.oeuvreTransfers)
    .where("artworkId", "==", input.artworkId)
    .where("status", "==", "pending")
    .limit(1)
    .get();
  if (!pendingSnap.empty) {
    throw new OeuvreError("A transfer is already pending for this piece");
  }

  // Try to match the recipient to an existing user. If they don't
  // have an account yet the transfer stays pending with toUserId=null
  // until they sign up.
  let toUserId: string | null = null;
  const usersCol = db.collection(Collections.users);
  if (input.toEmail) {
    const match = await usersCol.where("email", "==", input.toEmail.toLowerCase()).limit(1).get();
    if (!match.empty) toUserId = match.docs[0]!.id;
  }
  if (!toUserId && input.toPhone) {
    const match = await usersCol.where("phone", "==", input.toPhone).limit(1).get();
    if (!match.empty) toUserId = match.docs[0]!.id;
  }

  if (toUserId === input.fromUserId) {
    throw new OeuvreError("Can't transfer a piece to yourself");
  }

  const split = computeOeuvreResaleSplit(input.givingPricePaise);
  const now = Timestamp.now();
  const expiresAt = Timestamp.fromMillis(now.toMillis() + TRANSFER_EXPIRY_DAYS * 86_400_000);
  const ref = db.collection(Collections.oeuvreTransfers).doc();
  const doc: OeuvreTransferDoc = {
    artworkId: input.artworkId,
    fromUserId: input.fromUserId,
    toContact: {
      email: input.toEmail ? input.toEmail.toLowerCase() : null,
      phone: input.toPhone,
    },
    toUserId,
    status: "pending",
    initiatedAt: now,
    decidedAt: null,
    reason: null,
    expiresAt,
    givingPricePaise: input.givingPricePaise,
    feeAmountPaise: split.feeAmountPaise,
    artistRoyaltyPaise: split.artistRoyaltyPaise,
    platformFeePaise: split.platformFeePaise,
    feeStatus: "unpaid",
    feeRazorpayOrderId: null,
    feeRazorpayPaymentId: null,
    feePaidAt: null,
  };
  await ref.set(doc);
  return { transferId: ref.id, toUserId };
}

export async function listMyOeuvreTransfers(
  db: Firestore,
  userId: string,
): Promise<OeuvreTransferView[]> {
  const [outgoing, incoming] = await Promise.all([
    db.collection(Collections.oeuvreTransfers).where("fromUserId", "==", userId).get(),
    db.collection(Collections.oeuvreTransfers).where("toUserId", "==", userId).get(),
  ]);
  const combined = new Map<string, OeuvreTransferView>();
  const resolve = async (d: FirebaseFirestore.QueryDocumentSnapshot): Promise<OeuvreTransferView> => {
    const t = d.data() as OeuvreTransferDoc;
    const artSnap = await db.collection(Collections.oeuvreArtworks).doc(t.artworkId).get();
    const art = artSnap.data() as OeuvreArtworkDoc | undefined;
    return serializeTransfer(d.id, t, art?.title ?? "(artwork removed)");
  };
  for (const d of outgoing.docs) combined.set(d.id, await resolve(d));
  for (const d of incoming.docs) if (!combined.has(d.id)) combined.set(d.id, await resolve(d));
  const rows = [...combined.values()];
  rows.sort((a, b) => b.initiatedAt.localeCompare(a.initiatedAt));
  return rows;
}

/**
 * Accept an incoming transfer. Shifts artwork.ownerId + rewrites the
 * passport.currentOwner* fields in one transaction so the public
 * passport scan always shows a consistent owner.
 */
export async function acceptOeuvreTransfer(
  db: Firestore,
  transferId: string,
  recipientId: string,
  recipientDisplayName: string,
): Promise<void> {
  const transferRef = db.collection(Collections.oeuvreTransfers).doc(transferId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(transferRef);
    if (!snap.exists) throw new OeuvreError(`No transfer ${transferId}`);
    const t = snap.data() as OeuvreTransferDoc;
    if (t.status !== "pending") {
      throw new OeuvreError(`Transfer is ${t.status}, can't accept`);
    }
    // Recipient must be the matched user — OR this transfer was
    // initiated for an invited contact that has now signed up as this
    // user. Match-on-accept covers the invite flow.
    if (t.toUserId && t.toUserId !== recipientId) {
      throw new OeuvreError("This transfer isn't for you");
    }
    // The sender's 5% resale fee must be captured before the recipient
    // can accept — the whole point of the gate is that ownership never
    // moves on an unpaid transfer. "not_applicable" is reserved for
    // pre-fee-schema historical rows (serialised as such) and gifts;
    // for a live transfer, "unpaid" means "block".
    if (t.feeStatus === "unpaid") {
      throw new OeuvreError(
        "The sender hasn't paid the 5% transfer fee yet — ask them to complete it before you accept.",
      );
    }
    if (t.expiresAt.toMillis() < Date.now()) {
      tx.update(transferRef, {
        status: "expired",
        decidedAt: Timestamp.now(),
      });
      throw new OeuvreError("This transfer has expired");
    }

    const artRef = db.collection(Collections.oeuvreArtworks).doc(t.artworkId);
    const artSnap = await tx.get(artRef);
    if (!artSnap.exists) throw new OeuvreError(`No artwork ${t.artworkId}`);
    const art = artSnap.data() as OeuvreArtworkDoc;
    if (art.ownerId !== t.fromUserId) {
      // The sender no longer owns the piece — maybe a previous
      // accept already fired. Mark this transfer stale.
      tx.update(transferRef, {
        status: "cancelled",
        decidedAt: Timestamp.now(),
        reason: "Sender no longer owns the piece",
      });
      throw new OeuvreError("The sender no longer owns this piece");
    }

    const passportRef = db.collection(Collections.oeuvrePassports).doc(art.passportId);
    const passportSnap = await tx.get(passportRef);
    if (!passportSnap.exists) throw new OeuvreError(`No passport ${art.passportId}`);
    const passport = passportSnap.data() as OeuvrePassportDoc;

    const now = Timestamp.now();
    // Close out the current owner's chain entry, append the new owner.
    const nextChain = passport.chain.map((row, i) =>
      i === passport.chain.length - 1 && row.untilAt === null ? { ...row, untilAt: now } : row,
    );
    nextChain.push({
      userId: recipientId,
      displayName: recipientDisplayName,
      sinceAt: now,
      untilAt: null,
    });

    tx.update(artRef, { ownerId: recipientId, updatedAt: now });
    tx.update(passportRef, {
      currentOwnerId: recipientId,
      currentOwnerDisplayName: recipientDisplayName,
      chain: nextChain,
    });
    tx.update(transferRef, {
      toUserId: recipientId,
      status: "accepted",
      decidedAt: now,
    });
  });
}

export async function rejectOeuvreTransfer(
  db: Firestore,
  transferId: string,
  recipientId: string,
  reason: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreTransfers).doc(transferId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No transfer ${transferId}`);
    const t = snap.data() as OeuvreTransferDoc;
    if (t.status !== "pending") throw new OeuvreError(`Transfer is ${t.status}`);
    if (t.toUserId && t.toUserId !== recipientId) {
      throw new OeuvreError("This transfer isn't for you");
    }
    tx.update(ref, {
      status: "rejected",
      decidedAt: Timestamp.now(),
      reason: reason.trim(),
    });
  });
}

export async function cancelOeuvreTransfer(
  db: Firestore,
  transferId: string,
  senderId: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreTransfers).doc(transferId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No transfer ${transferId}`);
    const t = snap.data() as OeuvreTransferDoc;
    if (t.fromUserId !== senderId) throw new OeuvreError("This transfer isn't yours");
    if (t.status !== "pending") throw new OeuvreError(`Transfer is ${t.status}`);
    // Refuse cancel after the fee is captured — the money has moved and
    // a settlement row was written. Letting the sender cancel would
    // leave the fee on GalleryZone's books with no artwork transfer to
    // justify it (artist royalty + platform cut both captured for
    // something that never happened). The right path is for the
    // recipient to reject (which is why the recipient was notified the
    // moment the fee cleared), or for 30-day expiry. Admin-handled
    // refund if the sender has a real reason.
    if (t.feeStatus === "paid") {
      throw new OeuvreError(
        "Fee has been paid — this transfer can no longer be cancelled by you. Ask the recipient to reject, or email support@galleryzone.in to request a refund.",
      );
    }
    tx.update(ref, { status: "cancelled", decidedAt: Timestamp.now() });
  });
}

/** Expiry sweep — flips still-pending transfers past expiresAt to
 *  "expired". Called from the holding-expiry sweep so we get a timer
 *  without a second cron. Returns the ids of flipped transfers so
 *  the caller can fire the "your transfer expired" emails. */
export async function expireOverdueOeuvreTransfers(
  db: Firestore,
  now: Date = new Date(),
): Promise<{ expiredTransferIds: string[] }> {
  const nowTs = Timestamp.fromDate(now);
  const snap = await db
    .collection(Collections.oeuvreTransfers)
    .where("status", "==", "pending")
    .where("expiresAt", "<=", nowTs)
    .get();
  const batch = db.batch();
  for (const d of snap.docs) {
    batch.update(d.ref, { status: "expired", decidedAt: nowTs });
  }
  if (!snap.empty) await batch.commit();
  return { expiredTransferIds: snap.docs.map((d) => d.id) };
}

// --- Review lifecycle ---------------------------------------------------

/** Minimum fields a piece needs before the owner can submit it for
 *  review. Any piece missing them stays in draft. */
export const OEUVRE_MIN_PHOTOS_FOR_SUBMIT = 1;

/** Owner submits a draft (or rejected) piece for admin review. */
export async function submitOeuvreArtworkForReview(
  db: Firestore,
  artworkId: string,
  ownerId: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if (doc.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    const status = doc.reviewStatus ?? "draft";
    if (status === "submitted") return; // idempotent
    if (status === "approved") {
      throw new OeuvreError("This piece is already approved.");
    }
    // Submission requirements — keep it lenient so the user can
    // actually submit. Admin can still reject with a reason.
    if (!doc.title?.trim()) throw new OeuvreError("Add a title before submitting.");
    if (!(doc.artistName ?? "").trim()) {
      throw new OeuvreError("Add the artist's name before submitting — the admin needs it to approve.");
    }
    if ((doc.photoPaths?.length ?? 0) < OEUVRE_MIN_PHOTOS_FOR_SUBMIT) {
      throw new OeuvreError(`Add at least ${OEUVRE_MIN_PHOTOS_FOR_SUBMIT} photo before submitting.`);
    }
    if ((doc.feeStatus ?? "unpaid") !== "paid") {
      throw new OeuvreError("Pay the registration fee before submitting for review.");
    }
    tx.update(ref, {
      reviewStatus: "submitted",
      submittedAt: Timestamp.now(),
      rejectReason: null,
      updatedAt: Timestamp.now(),
    });
  });
}

/** Admin approves a submitted piece — it's now eligible for NFC + public passport. */
export async function approveOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  adminUid: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if ((doc.reviewStatus ?? "draft") === "approved") return;
    const now = Timestamp.now();
    tx.update(ref, {
      reviewStatus: "approved",
      reviewedAt: now,
      reviewedBy: adminUid,
      rejectReason: null,
      updatedAt: now,
    });
    tx.create(db.collection(Collections.auditLog).doc(), {
      adminId: adminUid,
      action: "oeuvre.artwork_approved",
      entityType: "oeuvre_artwork",
      entityId: artworkId,
      entityLabel: doc.title,
      detail: null,
      createdAt: new Date(),
    });
  });
}

/** Admin rejects a submitted piece with a reason — owner can edit + resubmit. */
export async function rejectOeuvreArtwork(
  db: Firestore,
  artworkId: string,
  adminUid: string,
  reason: string,
): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed.length < 5) throw new OeuvreError("Give a reason the owner can act on.");
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    const now = Timestamp.now();
    tx.update(ref, {
      reviewStatus: "rejected",
      rejectReason: trimmed,
      reviewedAt: now,
      reviewedBy: adminUid,
      updatedAt: now,
    });
    tx.create(db.collection(Collections.auditLog).doc(), {
      adminId: adminUid,
      action: "oeuvre.artwork_rejected",
      entityType: "oeuvre_artwork",
      entityId: artworkId,
      entityLabel: doc.title,
      detail: { reason: trimmed },
      createdAt: new Date(),
    });
  });
}

/** Admin flips the commission flag — mirror of .in's "mark exclusive"
 *  action. Shown on the public passport as a "Commissioned work" badge. */
export async function setOeuvreArtworkCommission(
  db: Firestore,
  artworkId: string,
  adminUid: string,
  isCommission: boolean,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    tx.update(ref, { isCommission, updatedAt: Timestamp.now() });
    tx.create(db.collection(Collections.auditLog).doc(), {
      adminId: adminUid,
      action: isCommission ? "oeuvre.marked_commission" : "oeuvre.unmarked_commission",
      entityType: "oeuvre_artwork",
      entityId: artworkId,
      entityLabel: doc.title,
      detail: null,
      createdAt: new Date(),
    });
  });
}

// --- Registration fee ---------------------------------------------------

/** Record an in-flight Razorpay order for an artwork's registration fee.
 *  Idempotent: if the artwork already has a pending order with the same
 *  id, the call is a no-op. */
export async function recordOeuvreFeeOrder(
  db: Firestore,
  artworkId: string,
  ownerId: string,
  razorpayOrderId: string,
  amountPaise: number,
  currency: "INR" | "USD",
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if (doc.ownerId !== ownerId) throw new OeuvreError("This artwork isn't yours");
    if ((doc.feeStatus ?? "unpaid") === "paid") return;
    tx.update(ref, {
      feeRazorpayOrderId: razorpayOrderId,
      feeAmountPaise: amountPaise,
      feeCurrency: currency,
      updatedAt: Timestamp.now(),
    });
  });
}

/** Mark the fee paid after Razorpay confirms capture. Idempotent. */
export async function markOeuvreFeePaid(
  db: Firestore,
  artworkId: string,
  razorpayPaymentId: string,
): Promise<void> {
  const ref = db.collection(Collections.oeuvreArtworks).doc(artworkId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No artwork ${artworkId}`);
    const doc = snap.data() as OeuvreArtworkDoc;
    if ((doc.feeStatus ?? "unpaid") === "paid") return;
    tx.update(ref, {
      feeStatus: "paid",
      feeRazorpayPaymentId: razorpayPaymentId,
      feePaidAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
}

// --- Resale transfer fee ------------------------------------------------

/** Record an in-flight Razorpay order for a transfer's resale fee, and
 *  return the order id actually on file after the write — the canonical
 *  one the client should use.
 *
 *  Check-and-set: only overwrites `feeRazorpayOrderId` when the stored
 *  value is missing, OR when an explicit `replaceExisting: true` says the
 *  caller already decided the old order is unusable (e.g. amount
 *  changed, order was cancelled). When another concurrent request has
 *  already recorded a different order, we keep the first one and discard
 *  the caller's — the returned id tells them which won. Prevents the
 *  "Order id doesn't match our record" race where two /fee-intent calls
 *  in flight (easy in React 18 strict mode or on rapid clicks) each
 *  created a Razorpay order, DB kept the last writer's, the client held
 *  the other, and verify rejected the payment despite capture. */
export async function recordOeuvreTransferFeeOrder(
  db: Firestore,
  transferId: string,
  senderId: string,
  razorpayOrderId: string,
  options: { replaceExisting?: boolean } = {},
): Promise<string> {
  const ref = db.collection(Collections.oeuvreTransfers).doc(transferId);
  return await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new OeuvreError(`No transfer ${transferId}`);
    const t = snap.data() as OeuvreTransferDoc;
    if (t.fromUserId !== senderId) throw new OeuvreError("This transfer isn't yours");
    if (t.feeStatus === "paid") return t.feeRazorpayOrderId ?? razorpayOrderId;
    const existing = t.feeRazorpayOrderId;
    if (existing && !options.replaceExisting) return existing;
    tx.update(ref, { feeRazorpayOrderId: razorpayOrderId });
    return razorpayOrderId;
  });
}

/** Mark a transfer's resale fee paid after Razorpay confirms capture, and
 *  write the one-row OeuvreSettlement ledger entry that pins the 2% / 3%
 *  split at capture time. Idempotent — a second call returns without
 *  writing again, and settlement ids are keyed by transferId so a webhook
 *  racing with the manual verify can't produce two settlements.
 *
 *  Resolves the artist (= original registrant) from the passport's chain
 *  rather than taking it on input: the chain is the source of truth for
 *  provenance and we want the ledger to carry what the chain said at
 *  capture time, not what a call site remembered. */
export async function markOeuvreTransferFeePaid(
  db: Firestore,
  transferId: string,
  razorpayPaymentId: string,
): Promise<void> {
  const transferRef = db.collection(Collections.oeuvreTransfers).doc(transferId);
  const settlementRef = db.collection(Collections.oeuvreSettlements).doc(transferId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(transferRef);
    if (!snap.exists) throw new OeuvreError(`No transfer ${transferId}`);
    const t = snap.data() as OeuvreTransferDoc;
    if (t.feeStatus === "paid") return;

    const artSnap = await tx.get(
      db.collection(Collections.oeuvreArtworks).doc(t.artworkId),
    );
    if (!artSnap.exists) throw new OeuvreError(`No artwork ${t.artworkId}`);
    const art = artSnap.data() as OeuvreArtworkDoc;

    const passportSnap = await tx.get(
      db.collection(Collections.oeuvrePassports).doc(art.passportId),
    );
    if (!passportSnap.exists) throw new OeuvreError(`No passport ${art.passportId}`);
    const passport = passportSnap.data() as OeuvrePassportDoc;
    // chain[0] is the original registrant — on .art, that's "the artist"
    // in GalleryZone's eyes (confirmed by owner 18 Dec 2026). If the
    // chain is somehow empty, fall back to the current sender so the
    // ledger still balances (should never happen — passport writes
    // always append the registrant first).
    const artistUserId = passport.chain[0]?.userId ?? t.fromUserId;

    const now = Timestamp.now();
    const settlement: OeuvreSettlementDoc = {
      transferId,
      artworkId: t.artworkId,
      fromUserId: t.fromUserId,
      toUserId: t.toUserId,
      artistUserId,
      givingPricePaise: t.givingPricePaise,
      feeAmountPaise: t.feeAmountPaise,
      artistSharePaise: t.artistRoyaltyPaise,
      platformSharePaise: t.platformFeePaise,
      providerOrderId: t.feeRazorpayOrderId ?? "",
      providerPaymentId: razorpayPaymentId,
      capturedAt: now,
    };
    // Post the ledger entries IN THE SAME TRANSACTION as the settlement
    // doc + transfer-status flip, so either all three commit or none.
    // Idempotency prefix uses the transferId — the same key webhook and
    // verify-path share — so a re-run of this function (which can't
    // happen past the feeStatus guard above, but defence in depth)
    // doesn't double-post.
    await postLedgerEntriesInTx(db, tx, {
      postings: oeuvreResaleFeePostings({
        artistUserId,
        feeAmountPaise: t.feeAmountPaise,
        artistSharePaise: t.artistRoyaltyPaise,
        platformSharePaise: t.platformFeePaise,
      }),
      idempotencyPrefix: `oeuvre-resale:${transferId}`,
      alsoInTransaction: () => {
        tx.update(transferRef, {
          feeStatus: "paid" as OeuvreTransferFeeStatus,
          feeRazorpayPaymentId: razorpayPaymentId,
          feePaidAt: now,
        });
        tx.set(settlementRef, settlement);
      },
    });
  });
}

// --- Invite auto-match --------------------------------------------------

/**
 * When a new user signs up with an email that matches a pending
 * transfer's `toContact.email` (invite-to-join flow), link the
 * transfer to their UID so "Review" appears in the dashboard
 * immediately. Idempotent; returns the number of transfers linked.
 */
export async function linkPendingOeuvreTransfersToNewUser(
  db: Firestore,
  userId: string,
  email: string,
): Promise<number> {
  const normalised = email.trim().toLowerCase();
  if (!normalised) return 0;
  const snap = await db
    .collection(Collections.oeuvreTransfers)
    .where("status", "==", "pending")
    .where("toContact.email", "==", normalised)
    .get();
  if (snap.empty) return 0;
  const batch = db.batch();
  let linked = 0;
  for (const d of snap.docs) {
    const t = d.data() as OeuvreTransferDoc;
    if (t.toUserId) continue;
    batch.update(d.ref, { toUserId: userId });
    linked += 1;
  }
  if (linked > 0) await batch.commit();
  return linked;
}

// --- Admin reads --------------------------------------------------------

/** Admin view on an Oeuvre user — resolves the owner's display name
 *  on the user doc. */
export interface AdminOeuvreUserView {
  userId: string;
  displayName: string;
  email: string;
  primaryRole: string;
  roles: string[];
  artworkCount: number;
  nfcLinkedCount: number;
  pendingOutgoingTransfers: number;
  createdAt: string;
}

/** Everyone who's opted into Oeuvre, newest first.
 *  Admin surface — not exposed to users.
 *
 *  Why two queries + dedupe: ".art-first" signups (my 933b284 bootstrap
 *  sets role="oeuvre") end up with role="oeuvre" and NO roles[] array,
 *  because createUserProfile writes only the singular role field and
 *  enable() short-circuits when the role is already oeuvre. The
 *  array-contains query alone missed all of them, so the admin's
 *  "Oeuvre users" page showed empty despite the same users being
 *  visible on the Artist-balances page (client flag 1 Jan 2027).
 *  Firestore can't OR across two fields natively, so we run both
 *  queries and union by doc id. User population is tiny for a soft
 *  launch — the double-query cost is negligible. */
export async function listOeuvreUsersForAdmin(db: Firestore): Promise<AdminOeuvreUserView[]> {
  const usersCol = db.collection(Collections.users);
  const [arraySnap, primarySnap] = await Promise.all([
    usersCol.where("roles", "array-contains", "oeuvre").get(),
    usersCol.where("role", "==", "oeuvre").get(),
  ]);
  const byId = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const d of arraySnap.docs) byId.set(d.id, d);
  for (const d of primarySnap.docs) byId.set(d.id, d);
  const rows = await Promise.all(
    Array.from(byId.values()).map(async (d) => {
      const u = d.data() as UserDoc;
      const [artSnap, pendingSnap] = await Promise.all([
        db.collection(Collections.oeuvreArtworks).where("ownerId", "==", d.id).get(),
        db
          .collection(Collections.oeuvreTransfers)
          .where("fromUserId", "==", d.id)
          .where("status", "==", "pending")
          .get(),
      ]);
      const artworks = artSnap.docs.map((a) => a.data() as OeuvreArtworkDoc);
      return {
        userId: d.id,
        displayName: u.name,
        email: u.email,
        primaryRole: u.role,
        roles: u.roles ?? [u.role],
        artworkCount: artworks.length,
        nfcLinkedCount: artworks.filter((a) => a.hasNfc).length,
        pendingOutgoingTransfers: pendingSnap.size,
        createdAt: u.createdAt?.toDate().toISOString() ?? new Date(0).toISOString(),
      } satisfies AdminOeuvreUserView;
    }),
  );
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/** Admin's cross-cutting view on a single artwork. Adds the owner's
 *  display name + email so admin doesn't have to click through. */
export interface AdminOeuvreArtworkView extends OeuvreArtworkView {
  ownerDisplayName: string;
  ownerEmail: string;
  nfc: {
    tagUid: string | null;
    linkedAt: string | null;
    lockedAt: string | null;
  } | null;
}

/** Every Oeuvre artwork ever registered, newest first. 500-row cap
 *  — way beyond expected launch volume; add pagination later if the
 *  product takes off. */
export async function listOeuvreArtworksForAdmin(db: Firestore): Promise<AdminOeuvreArtworkView[]> {
  const snap = await db
    .collection(Collections.oeuvreArtworks)
    .limit(500)
    .get();
  const rows = await Promise.all(
    snap.docs.map(async (d) => {
      const doc = d.data() as OeuvreArtworkDoc;
      const [ownerSnap, nfcSnap] = await Promise.all([
        db.collection(Collections.users).doc(doc.ownerId).get(),
        db.collection(Collections.oeuvreNfc).doc(d.id).get(),
      ]);
      const owner = ownerSnap.data() as UserDoc | undefined;
      const nfc = nfcSnap.data() as OeuvreNfcDoc | undefined;
      return {
        ...serializeArtwork(d.id, doc),
        ownerDisplayName: owner?.name ?? "(user removed)",
        ownerEmail: owner?.email ?? "",
        nfc: nfc
          ? {
              tagUid: nfc.tagUid,
              linkedAt: tsToIso(nfc.linkedAt),
              lockedAt: tsToIso(nfc.lockedAt),
            }
          : null,
      };
    }),
  );
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/** Admin transfer view — resolves both parties' display names. */
export interface AdminOeuvreTransferView extends OeuvreTransferView {
  fromDisplayName: string;
  fromEmail: string;
  toDisplayName: string | null;
  toEmail: string | null;
}

export async function listOeuvreTransfersForAdmin(db: Firestore): Promise<AdminOeuvreTransferView[]> {
  const snap = await db.collection(Collections.oeuvreTransfers).limit(500).get();
  const rows = await Promise.all(
    snap.docs.map(async (d) => {
      const t = d.data() as OeuvreTransferDoc;
      const [fromSnap, toSnap, artSnap] = await Promise.all([
        db.collection(Collections.users).doc(t.fromUserId).get(),
        t.toUserId ? db.collection(Collections.users).doc(t.toUserId).get() : Promise.resolve(null),
        db.collection(Collections.oeuvreArtworks).doc(t.artworkId).get(),
      ]);
      const from = fromSnap.data() as UserDoc | undefined;
      const to = toSnap?.data() as UserDoc | undefined;
      const art = artSnap.data() as OeuvreArtworkDoc | undefined;
      const base = serializeTransfer(d.id, t, art?.title ?? "(artwork removed)");
      return {
        ...base,
        fromDisplayName: from?.name ?? "(removed)",
        fromEmail: from?.email ?? "",
        toDisplayName: to?.name ?? null,
        toEmail: to?.email ?? null,
      };
    }),
  );
  rows.sort((a, b) => b.initiatedAt.localeCompare(a.initiatedAt));
  return rows;
}

// --- Admin settlement ledger -------------------------------------------

/** One captured resale fee, flattened with the parties and the artwork
 *  it belonged to for admin display. */
export interface AdminOeuvreSettlementView {
  transferId: string;
  artworkId: string;
  artworkTitle: string;
  fromDisplayName: string;
  fromEmail: string;
  toDisplayName: string | null;
  toEmail: string | null;
  artistDisplayName: string;
  artistEmail: string;
  givingPricePaise: number;
  feeAmountPaise: number;
  artistSharePaise: number;
  platformSharePaise: number;
  providerPaymentId: string;
  capturedAt: string;
}

export async function listOeuvreSettlementsForAdmin(db: Firestore): Promise<AdminOeuvreSettlementView[]> {
  const snap = await db.collection(Collections.oeuvreSettlements).limit(500).get();
  const rows = await Promise.all(
    snap.docs.map(async (d) => {
      const s = d.data() as OeuvreSettlementDoc;
      const [fromSnap, toSnap, artistSnap, artSnap] = await Promise.all([
        db.collection(Collections.users).doc(s.fromUserId).get(),
        s.toUserId ? db.collection(Collections.users).doc(s.toUserId).get() : Promise.resolve(null),
        db.collection(Collections.users).doc(s.artistUserId).get(),
        db.collection(Collections.oeuvreArtworks).doc(s.artworkId).get(),
      ]);
      const from = fromSnap.data() as UserDoc | undefined;
      const to = toSnap?.data() as UserDoc | undefined;
      const artist = artistSnap.data() as UserDoc | undefined;
      const art = artSnap.data() as OeuvreArtworkDoc | undefined;
      return {
        transferId: s.transferId,
        artworkId: s.artworkId,
        artworkTitle: art?.title ?? "(artwork removed)",
        fromDisplayName: from?.name ?? "(removed)",
        fromEmail: from?.email ?? "",
        toDisplayName: to?.name ?? null,
        toEmail: to?.email ?? null,
        artistDisplayName: artist?.name ?? "(removed)",
        artistEmail: artist?.email ?? "",
        givingPricePaise: s.givingPricePaise,
        feeAmountPaise: s.feeAmountPaise,
        artistSharePaise: s.artistSharePaise,
        platformSharePaise: s.platformSharePaise,
        providerPaymentId: s.providerPaymentId,
        capturedAt: s.capturedAt?.toDate().toISOString() ?? new Date(0).toISOString(),
      } satisfies AdminOeuvreSettlementView;
    }),
  );
  rows.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return rows;
}

/** Totals view — grouped by artist for a quick "who are we paying how much"
 *  dashboard. Walks the already-loaded settlement list; cheap at launch
 *  volume, revisit with aggregation queries if the ledger grows. */
export interface OeuvreArtistLiabilityRow {
  artistUserId: string;
  artistDisplayName: string;
  artistEmail: string;
  settlementCount: number;
  totalArtistSharePaise: number;
}

export function summariseOeuvreArtistLiabilities(settlements: AdminOeuvreSettlementView[]): OeuvreArtistLiabilityRow[] {
  const byArtist = new Map<string, OeuvreArtistLiabilityRow>();
  for (const s of settlements) {
    // Derive artist uid by rebuilding from email — the settlement view
    // doesn't carry it directly, but the listing we're called with has
    // the artist's email which is unique per user doc. To avoid a second
    // fetch we fold on that. Admin users with identical blank emails
    // (shouldn't happen) would merge, which is fine for display.
    const key = s.artistEmail || s.artistDisplayName;
    const existing = byArtist.get(key);
    if (existing) {
      existing.settlementCount += 1;
      existing.totalArtistSharePaise += s.artistSharePaise;
    } else {
      byArtist.set(key, {
        artistUserId: key,
        artistDisplayName: s.artistDisplayName,
        artistEmail: s.artistEmail,
        settlementCount: 1,
        totalArtistSharePaise: s.artistSharePaise,
      });
    }
  }
  return [...byArtist.values()].sort((a, b) => b.totalArtistSharePaise - a.totalArtistSharePaise);
}

// Re-exports the controller leans on.
export { oeuvreArtFormValues, oeuvreArtworkReviewStatusValues, oeuvreTransferStatusValues };
export type { OeuvreArtForm, OeuvreArtworkReviewStatus, OeuvreTransferStatus };
