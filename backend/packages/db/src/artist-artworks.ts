// Artist-side artwork submission and editing — Firestore version. A
// submitted artwork starts at "pending_approval" (the real moderation gate
// the mock frontend was missing) — pending_approval -> marketplace only
// happens through an explicit approveArtwork() call. A draft stays with
// the artist until they submit it for review.

import type { Firestore, Transaction } from "firebase-admin/firestore";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { hasApprovedGst } from "./profiles.ts";
import { artistSalesSoFar } from "./artist-sales.ts";
import { artistSettlementOf, artworkStateMachine, IllegalTransitionError, editWindowExpiresAt, externalSalePenaltyOf, tdsAppliesOnSale, type ArtistSettlement, type ArtworkStatus, type PricingRates } from "@galleryzone/domain";
import { Collections, normalizeRarity, artworkPricingCol, artworkStatusEventsCol, type ArtworkDoc, type ArtworkPhysical, type ArtworkPricingDoc, type ArtworkStatusEventDoc, type ExternalSalePenaltyDoc, type ListingType } from "./collections.ts";
import { listArtworkImages, type ArtworkImage } from "./artwork-images.ts";
import { getPublicArtwork, type PublicArtworkView } from "./public-artworks.ts";
import { issueCertificate } from "./coa.ts";
import { appendArtworkStatus, latestStatusOf, refreshListing } from "./listing-projection.ts";
import { getArtworkNfc, nfcOwnerFields, type NfcOwnerFields } from "./nfc.ts";
import { artworkReservationRef, type ArtworkReservationDoc } from "./artwork-reservations.ts";
import { DbError } from "./errors.ts";

export class ArtistArtworkError extends DbError {}

/** Client (18 Nov 2026): a piece needs at least three photos, from as many different angles as possible, before it goes to review. */
export const MIN_ARTWORK_IMAGES = 3;
export class ArtworkPhotosError extends ArtistArtworkError {}
export class ArtworkWeightError extends ArtistArtworkError {}
/** A buyer is part-way through paying for the piece (BH-06). */
export class ArtworkHeldError extends ArtistArtworkError {}

export const CHECKOUT_HOLD_MESSAGE = "A collector is completing checkout for this piece. Try again in a few minutes.";
export const PENDING_ORDER_MESSAGE = "A collector has an unpaid order for this piece. Contact GalleryZone if you need it released.";

/**
 * Refuses, inside the caller's transaction, while a buyer holds the piece or
 * has a pending order for it: they may be paying right now. Reading the hold
 * doc in the same transaction as the write is what makes a simultaneous Buy
 * Now (which writes it) serialise against the caller.
 */
async function assertNoBuyerInTx(tx: Transaction, db: Firestore, artworkId: string): Promise<void> {
  const hold = (await tx.get(artworkReservationRef(db, artworkId))).data() as ArtworkReservationDoc | undefined;
  if (hold && hold.expiresAt.toMillis() > Date.now()) throw new ArtworkHeldError(CHECKOUT_HOLD_MESSAGE);
  const pending = await tx.get(db.collection(Collections.orders).where("artworkId", "==", artworkId).where("status", "==", "pending").limit(1));
  if (!pending.empty) throw new ArtworkHeldError(PENDING_ORDER_MESSAGE);
}

export function minPhotosMessage(have: number): string {
  const missing = Math.max(0, MIN_ARTWORK_IMAGES - have);
  return `Add at least ${MIN_ARTWORK_IMAGES} photos before submitting for review (${missing} more needed), from as many different angles as you can.`;
}

export const WEIGHT_MISSING_MESSAGE = "Enter the artwork's weight in kg before submitting — the courier needs it to price the shipment.";

export interface SubmitArtworkInput {
  db: Firestore;
  artistId: string;
  title: string;
  description: string;
  category: string;
  medium: string;
  artistPricePaise: number;
  listingType: ListingType;
  dimensions?: string | undefined;
  yearCreated?: number | undefined;
  /** "draft" keeps it with the artist; "review" (default) submits for moderation. */
  mode?: "draft" | "review" | undefined;
  artworkType?: string | null | undefined;
  paintingStyle?: string | null | undefined;
  physical?: ArtworkPhysical | null | undefined;
  /** Mark the piece exclusive to GalleryZone (MOU §x — one-of-a-kind, no
   *  sales elsewhere). Once accepted, the flag cannot be cleared. */
  exclusive?: boolean | undefined;
  rates: PricingRates;
}

// Product code sequence — a Firestore counter doc rather than a row
// count, since Firestore has no cheap `count(*)` equivalent pre-aggregation
// query without reading every doc (this project's `count()` aggregation
// query works too, but a dedicated counter avoids an ever-growing full
// collection scan as artworks grows). Incremented via FieldValue.increment
// inside the same flow — not perfectly gapless under concurrent
// submissions (two submissions reading the counter before either commits
// could both compute the same next value), documented as the same kind
// of known race the Postgres version's row-count approach had, not a
// regression.
async function nextProductCode(db: Firestore): Promise<string> {
  const counterRef = db.collection("_counters").doc("artworks");
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(counterRef);
    const next = ((snap.data()?.value as number) ?? 0) + 1;
    tx.set(counterRef, { value: next }, { merge: true });
    return next;
  });
  return `GZ${String(result).padStart(6, "0")}`;
}

export async function submitArtwork(input: SubmitArtworkInput): Promise<{ artworkId: string; productCode: string }> {
  const productCode = await nextProductCode(input.db);
  const now = new Date();

  const artworkRef = input.db.collection(Collections.artworks).doc();
  const artworkDoc: ArtworkDoc = {
    productCode,
    artistId: input.artistId,
    title: input.title,
    description: input.description,
    category: input.category,
    medium: input.medium,
    dimensions: input.dimensions ?? null,
    yearCreated: input.yearCreated ?? null,
    artworkType: input.artworkType ?? null,
    paintingStyle: input.paintingStyle ?? null,
    physical: input.physical ?? null,
    insuranceOpted: false,
    exclusive: input.exclusive ?? false,
    listingType: input.listingType,
    rarityType: null,
    coaCertificateNumber: null,
    coaIssuedAt: null,
    // A chip is only ever linked through nfc.ts, from the app, after it has been written.
    nfcLinkedAt: null,
    nfcLockedAt: null,
    insuranceNumber: null,
    insuranceStatus: null,
    editableUntil: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp, // placeholder, overwritten below with a real computed value
    createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
  };
  await artworkRef.set(artworkDoc);
  // editWindowExpiresAt() needs a concrete Date, which serverTimestamp()
  // can't give us before the write resolves — set it as a genuine
  // client-computed Timestamp in a second write rather than fake a value
  // in the first.
  await artworkRef.update({ editableUntil: Timestamp.fromDate(editWindowExpiresAt(now, input.rates)) });

  const pricingDoc: ArtworkPricingDoc = { artistId: input.artistId, artistPricePaise: input.artistPricePaise };
  await input.db.collection(artworkPricingCol(artworkRef.id)).doc("data").set(pricingDoc);

  if (input.mode === "draft") {
    await appendArtworkStatus(input.db, artworkRef.id, { status: "draft", changedBy: null, reason: null });
  } else {
    await appendArtworkStatus(input.db, artworkRef.id, { status: "pending_approval", changedBy: null, reason: null });
  }
  await refreshListing(input.db, artworkRef.id, input.rates);

  return { artworkId: artworkRef.id, productCode };
}

export type UpdateArtworkPatch = {
  [K in keyof Pick<
    SubmitArtworkInput,
    | "title"
    | "description"
    | "category"
    | "medium"
    | "artistPricePaise"
    | "listingType"
    | "dimensions"
    | "yearCreated"
    | "artworkType"
    | "paintingStyle"
    | "physical"
    | "exclusive"
  >]?: SubmitArtworkInput[K] | undefined;
} & { mode?: "draft" | "review" | undefined };

// Statuses in which the artist may still change the piece freely. A
// marketplace listing is editable only inside its edit window (policy
// canEditArtwork); anything reserved/sold is frozen.
const FREELY_EDITABLE: ReadonlySet<ArtworkStatus> = new Set<ArtworkStatus>(["draft", "pending_approval", "returned"]);

/** Edits one of the artist's own artworks. `mode: "review"` on a draft/returned piece submits it for moderation. */
export async function updateArtwork(
  db: Firestore,
  { artistId, artworkId, patch, rates }: { artistId: string; artworkId: string; patch: UpdateArtworkPatch; rates: PricingRates },
): Promise<void> {
  const ref = db.collection(Collections.artworks).doc(artworkId);
  const snap = await ref.get();
  const artwork = snap.data() as ArtworkDoc | undefined;
  if (!artwork || artwork.artistId !== artistId) throw new ArtistArtworkError(`No artwork ${artworkId}`);
  const status = await latestStatusOf(db, artworkId);
  const editable = FREELY_EDITABLE.has(status) || (status === "marketplace" && Date.now() < artwork.editableUntil.toDate().getTime());
  if (!editable) throw new ArtistArtworkError(`An artwork that is ${status.replace("_", " ")} can no longer be edited`);

  // Moving to review is the one gate: the courier needs a weight, and three photos must already be uploaded
  // (the website and the app both upload before this call). Checked first, so a refusal writes nothing.
  if (patch.mode === "review" && (status === "draft" || status === "returned")) {
    const weight = patch.physical !== undefined ? patch.physical?.weightKg : artwork.physical?.weightKg;
    if (!weight || weight <= 0) throw new ArtworkWeightError(WEIGHT_MISSING_MESSAGE);
    const photos = (await listArtworkImages(db, artworkId)).length;
    if (photos < MIN_ARTWORK_IMAGES) throw new ArtworkPhotosError(minPhotosMessage(photos));
  }

  const fields: Partial<ArtworkDoc> = {};
  if (patch.title !== undefined) fields.title = patch.title;
  if (patch.description !== undefined) fields.description = patch.description;
  if (patch.category !== undefined) fields.category = patch.category;
  if (patch.medium !== undefined) fields.medium = patch.medium;
  if (patch.listingType !== undefined) fields.listingType = patch.listingType;
  if (patch.dimensions !== undefined) fields.dimensions = patch.dimensions ?? null;
  if (patch.yearCreated !== undefined) fields.yearCreated = patch.yearCreated ?? null;
  if (patch.artworkType !== undefined) fields.artworkType = patch.artworkType ?? null;
  if (patch.paintingStyle !== undefined) fields.paintingStyle = patch.paintingStyle ?? null;
  if (patch.physical !== undefined) fields.physical = patch.physical ?? null;
  if (patch.exclusive !== undefined) {
    // Exclusivity is a one-way flag — once the piece is marked exclusive to
    // GalleryZone, the artist can't quietly un-mark it on an edit. Flipping
    // false→true is fine; the reverse is refused.
    if (artwork.exclusive && !patch.exclusive) {
      throw new ArtistArtworkError("A piece marked exclusive can't be un-marked. Contact GalleryZone if this needs to change.");
    }
    fields.exclusive = patch.exclusive;
  }
  const pricingRef = db.collection(artworkPricingCol(artworkId)).doc("data");
  // One transaction, so a refused price change writes nothing at all.
  await db.runTransaction(async (tx) => {
    if (patch.artistPricePaise !== undefined) {
      const current = (await tx.get(pricingRef)).data() as ArtworkPricingDoc | undefined;
      // An edit form sends the price back unchanged; only a real change is refused.
      if (current?.artistPricePaise !== patch.artistPricePaise) await assertNoBuyerInTx(tx, db, artworkId);
      const pricingDoc: ArtworkPricingDoc = { artistId, artistPricePaise: patch.artistPricePaise };
      tx.set(pricingRef, pricingDoc);
    }
    if (Object.keys(fields).length) tx.update(ref, fields);
  });

  if (patch.mode === "review" && (status === "draft" || status === "returned")) {
    artworkStateMachine.assertTransition(status, "pending_approval");
    await appendArtworkStatus(db, artworkId, { status: "pending_approval", changedBy: null, reason: null });
  }
  await refreshListing(db, artworkId, rates);
}

/** Everything the public sees plus what only the owner may: the artist's price, net, full images, status history, insurance, the NFC chip. */
export interface OwnerArtworkView extends PublicArtworkView, NfcOwnerFields {
  artistPricePaise: number;
  /**
   * What the artist would be paid if this sold now, line by line, on each
   * channel: the payout sheets' own breakdown, not just a net figure. TDS is
   * withheld once the artist's sales this financial year pass ₹5 lakh, so it
   * reflects the year so far.
   */
  artistNet: {
    marketplace: number;
    aggregatorEstimate: number;
    isGstRegistered: boolean;
    /** This sale would take the year past the ₹5 lakh line, so TDS would be withheld. */
    tdsApplies: boolean;
    breakdown: { marketplace: ArtistSettlement; aggregator: ArtistSettlement };
  };
  images: ArtworkImage[];
  statusHistory: { status: ArtworkStatus; changedAt: string; reason: string | null; changedBy: string | null; changedByName: string | null; changedByRole: string | null }[];
  insuranceOpted: boolean;
  exclusive: boolean;
  insuranceNumber: string | null;
  insuranceStatus: string | null;
  artworkType: string | null;
  paintingStyle: string | null;
  physical: ArtworkPhysical | null;
  editableUntil: string;
}

/** What an estimate needs to know about the artist, read once however many pieces are shown. */
interface ArtistContext {
  isGstRegistered: boolean;
  salesSoFarPaise: number;
}

async function artistContext(db: Firestore, artistId: string): Promise<ArtistContext> {
  const [isGstRegistered, salesSoFarPaise] = await Promise.all([hasApprovedGst(db, artistId), artistSalesSoFar(db, artistId)]);
  return { isGstRegistered, salesSoFarPaise };
}

async function toOwnerView(db: Firestore, artworkId: string, artwork: ArtworkDoc, rates: PricingRates, context: ArtistContext): Promise<OwnerArtworkView | null> {
  const pub = await getPublicArtwork(db, artworkId);
  if (!pub) return null;
  const [pricingSnap, images, eventsSnap, nfc] = await Promise.all([
    db.collection(artworkPricingCol(artworkId)).doc("data").get(),
    listArtworkImages(db, artworkId),
    db.collection(artworkStatusEventsCol(artworkId)).orderBy("changedAt", "asc").get(),
    getArtworkNfc(db, artworkId),
  ]);
  const artistPricePaise = (pricingSnap.data() as ArtworkPricingDoc | undefined)?.artistPricePaise ?? 0;
  const { isGstRegistered } = context;
  const tdsApplies = tdsAppliesOnSale(context.salesSoFarPaise, artistPricePaise, rates);
  const marketplaceSettlement = artistSettlementOf(artistPricePaise, "marketplace", rates, { tdsApplies });
  const aggregatorSettlement = artistSettlementOf(artistPricePaise, "aggregator", rates, { tdsApplies });
  return {
    ...pub,
    images,
    artistPricePaise,
    artistNet: {
      marketplace: marketplaceSettlement.net,
      aggregatorEstimate: aggregatorSettlement.net,
      isGstRegistered,
      tdsApplies,
      breakdown: { marketplace: marketplaceSettlement, aggregator: aggregatorSettlement },
    },
    statusHistory: await resolveStatusHistory(db, eventsSnap.docs),
    insuranceOpted: artwork.insuranceOpted ?? false,
    exclusive: artwork.exclusive ?? false,
    insuranceNumber: artwork.insuranceNumber,
    insuranceStatus: artwork.insuranceStatus,
    ...nfcOwnerFields(artwork, nfc),
    artworkType: artwork.artworkType,
    paintingStyle: artwork.paintingStyle ?? null,
    physical: artwork.physical ?? null,
    editableUntil: artwork.editableUntil?.toDate().toISOString() ?? new Date(0).toISOString(),
  };
}

/** One of the artist's own artworks, any status. Null when missing or not theirs. */
export async function getArtistArtwork(db: Firestore, artistId: string, artworkId: string, rates: PricingRates): Promise<OwnerArtworkView | null> {
  const snap = await db.collection(Collections.artworks).doc(artworkId).get();
  const artwork = snap.data() as ArtworkDoc | undefined;
  if (!artwork || artwork.artistId !== artistId) return null;
  return toOwnerView(db, artworkId, artwork, rates, await artistContext(db, artistId));
}

/**
 * All of the artist's artworks, newest first. Sorted here rather than by
 * Firestore: an equality filter plus orderBy on another field needs a
 * composite index, and a missing one fails the whole request with
 * FAILED_PRECONDITION — which is exactly how the artist's "My artworks"
 * page went blank in production on 20 Sep 2026. One artist's list is
 * small; the index (firestore.indexes.json) is still declared for scale.
 */
export async function listArtistArtworksOwned(db: Firestore, artistId: string, rates: PricingRates): Promise<OwnerArtworkView[]> {
  const snap = await db.collection(Collections.artworks).where("artistId", "==", artistId).get();
  const docs = [...snap.docs].sort((a, b) => createdMillis(b.data() as ArtworkDoc) - createdMillis(a.data() as ArtworkDoc));
  const context = await artistContext(db, artistId);
  const views = await Promise.all(docs.map((d) => toOwnerView(db, d.id, d.data() as ArtworkDoc, rates, context)));
  return views.filter((v): v is OwnerArtworkView => v !== null);
}

const createdMillis = (doc: ArtworkDoc): number => doc.createdAt?.toMillis?.() ?? 0;

/**
 * Join every status event to the display name of whoever triggered it, so
 * admin UIs can show "Approved by Priya Sharma" rather than a bare uid.
 * One getAll() per unique uid, so a long history with repeat reviewers
 * doesn't fan out.
 */
async function resolveStatusHistory(
  db: Firestore,
  docs: FirebaseFirestore.QueryDocumentSnapshot[],
): Promise<{ status: ArtworkStatus; changedAt: string; reason: string | null; changedBy: string | null; changedByName: string | null; changedByRole: string | null }[]> {
  const events = docs.map((d) => d.data() as ArtworkStatusEventDoc);
  const uids = [...new Set(events.map((e) => e.changedBy).filter((v): v is string => Boolean(v)))];
  const nameByUid = new Map<string, string>();
  // Who moved the piece: an admin deciding a review is not the same as an artist or an aggregator moving it.
  const roleByUid = new Map<string, string>();
  if (uids.length > 0) {
    const snaps = await db.getAll(...uids.map((uid) => db.collection(Collections.users).doc(uid)));
    for (const snap of snaps) {
      const data = snap.data() as { name?: string; role?: string } | undefined;
      if (data?.name) nameByUid.set(snap.id, data.name);
      if (data?.role) roleByUid.set(snap.id, data.role);
    }
  }
  return events.map((e) => ({
    status: e.status,
    changedAt: e.changedAt?.toDate().toISOString() ?? new Date(0).toISOString(),
    reason: e.reason,
    changedBy: e.changedBy ?? null,
    changedByName: e.changedBy ? (nameByUid.get(e.changedBy) ?? null) : null,
    changedByRole: e.changedBy ? (roleByUid.get(e.changedBy) ?? null) : null,
  }));
}

export async function approveArtwork(db: Firestore, artworkId: string, adminId: string): Promise<void> {
  const current = await latestStatusOf(db, artworkId);
  // The table also allows other states back to "marketplace" (a refund, a gallery return); approval is not one of those.
  if (current !== "pending_approval") throw new IllegalTransitionError("Artwork", current, "marketplace");
  // The rank is the platform's call and is compulsory: nothing goes live without one.
  const doc = (await db.collection(Collections.artworks).doc(artworkId).get()).data() as ArtworkDoc | undefined;
  if (!normalizeRarity(doc?.rarityType)) throw new ArtistArtworkError("Rank the artwork (Rare, Unique, Original or Standard) before approving it");
  // changedBy carries the reviewer's uid so the admin moderation history can
  // say "approved by X" (owner-reported 31 Oct 2026).
  await appendArtworkStatus(db, artworkId, { status: "marketplace", changedBy: adminId, reason: null });
  // A listed artwork always has a certificate number (artist MOU §11) —
  // idempotent, so re-approval after a return keeps the original number.
  await issueCertificate(db, artworkId);
}

export async function rejectArtwork(db: Firestore, artworkId: string, reason: string, adminId: string): Promise<void> {
  if (!reason) throw new ArtistArtworkError("A rejection requires a reason");
  const current = await latestStatusOf(db, artworkId);
  artworkStateMachine.assertTransition(current, "returned");
  await appendArtworkStatus(db, artworkId, { status: "returned", changedBy: adminId, reason });
}

/**
 * "Sold on another platform": the piece leaves every GalleryZone channel
 * and an external-sale fee (rates.externalSalePenaltyRate × artist price)
 * is raised for admin review. Allowed from draft/marketplace/returned.
 */
export async function markSoldElsewhere(
  db: Firestore,
  { artistId, artworkId, rates }: { artistId: string; artworkId: string; rates: PricingRates },
): Promise<{ penaltyId: string; amountPaise: number }> {
  const artworkRef = db.collection(Collections.artworks).doc(artworkId);
  const events = db.collection(artworkStatusEventsCol(artworkId));
  const ref = db.collection(Collections.externalSalePenalties).doc();
  // Checks and writes commit together: a Buy Now landing at the same moment
  // either sees the piece already gone, or makes this refuse.
  const amountPaise = await db.runTransaction(async (tx) => {
    const artwork = (await tx.get(artworkRef)).data() as ArtworkDoc | undefined;
    if (!artwork || artwork.artistId !== artistId) throw new ArtistArtworkError(`No artwork ${artworkId}`);
    const latest = await tx.get(events.orderBy("changedAt", "desc").limit(1));
    const status = (latest.docs[0]?.data() as ArtworkStatusEventDoc | undefined)?.status ?? "draft";
    if (status === "sold_externally") throw new ArtistArtworkError("This artwork is already marked as sold elsewhere");
    artworkStateMachine.assertTransition(status, "sold_externally");
    await assertNoBuyerInTx(tx, db, artworkId);

    const pricing = (await tx.get(db.collection(artworkPricingCol(artworkId)).doc("data"))).data() as ArtworkPricingDoc | undefined;
    const penaltyPaise = externalSalePenaltyOf(pricing?.artistPricePaise ?? 0, rates);

    // appendArtworkStatus() writes its own batch, so it can't join this
    // transaction; refreshListing() below rebuilds the rest of the projection.
    tx.create(events.doc(), { status: "sold_externally", changedBy: artistId, reason: "Sold on another platform", changedAt: FieldValue.serverTimestamp() });
    tx.update(artworkRef, { "listing.status": "sold_externally", "listing.onMarketplace": false, "listing.updatedAt": FieldValue.serverTimestamp() });
    tx.create(ref, {
      artworkId,
      amountPaise: penaltyPaise,
      status: "pending_review",
      createdAt: FieldValue.serverTimestamp(),
      decidedAt: null,
      decisionNote: null,
      settledAt: null,
    });
    return penaltyPaise;
  });
  await refreshListing(db, artworkId, rates);
  return { penaltyId: ref.id, amountPaise };
}

/** This artist's external-sale fees, newest first, with the artwork title. */
export async function listArtistPenalties(db: Firestore, artistId: string) {
  const artworksSnap = await db.collection(Collections.artworks).where("artistId", "==", artistId).select("title").get();
  const titles = new Map(artworksSnap.docs.map((d) => [d.id, (d.data() as { title: string }).title]));
  const ids = [...titles.keys()];
  if (!ids.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
  const snaps = await Promise.all(chunks.map((c) => db.collection(Collections.externalSalePenalties).where("artworkId", "in", c).get()));
  return snaps
    .flatMap((s) => s.docs)
    .map((d) => {
      const p = d.data() as ExternalSalePenaltyDoc;
      return {
        id: d.id,
        artworkId: p.artworkId,
        artworkTitle: titles.get(p.artworkId) ?? p.artworkId,
        amountPaise: p.amountPaise,
        status: p.status,
        createdAt: p.createdAt?.toDate().toISOString() ?? new Date(0).toISOString(),
        decidedAt: p.decidedAt?.toDate().toISOString() ?? null,
        decisionNote: p.decisionNote,
        settledAt: p.settledAt?.toDate().toISOString() ?? null,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
