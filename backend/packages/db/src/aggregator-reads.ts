// Aggregator portal reads + the return path. The reserve/sale writes live
// in aggregator-flow.ts; this module gives the portal what it needs to
// render: which pieces can be reserved right now and on what terms, what
// this aggregator holds, and a way to hand a piece back.
//
// Offer terms are computed by the same domain functions reserveHolding()
// uses, so the card and the reservation can never disagree.

import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import {
  aggregatorAdvanceForMonth,
  aggregatorOfferPriceOf,
  aggregatorReturnPostings,
  holdingStateMachine,
  placementWindow,
  withGst,
  type PricingRates,
} from "@galleryzone/domain";
import { Collections, artworkPricingCol, type AggregatorHoldingDoc, type ArtworkDoc, type ArtworkPricingDoc } from "./collections.ts";
import { isAlreadyExists, postLedgerEntries } from "./ledger-repository.ts";
import { appendArtworkStatus, latestStatusOf, refreshListing } from "./listing-projection.ts";
import { getPublicArtwork, type PublicArtworkView } from "./public-artworks.ts";
import { holdingSubStatusOf, type HoldingSubStatus } from "./nfc.ts";
import { DbError } from "./errors.ts";
import { claimHoldingExit } from "./holding-claim.ts";

export class AggregatorReadError extends DbError {}

const AGGREGATOR_LISTING_TYPES = new Set(["aggregator_only", "marketplace_and_aggregator"]);
const ACTIVE_HOLDING = new Set(["reserved", "sold_pending_settlement"]);

export interface AggregatorOffer {
  artworkId: string;
  month: number;
  /** GalleryZone's price this month before GST: the floor in month 1, the fixed price after. */
  sellingPricePaise: number;
  /** The same with GST: what a customer sees if the aggregator keeps GalleryZone's price. */
  offerPricePaise: number;
  standardPricePaise: number;
  monthlyReductionPaise: number;
  marketplacePricePaise: number;
  /** Only month 1 lets the aggregator set their own price. */
  canSetPrice: boolean;
  gstRate: number;
  /** Month 1: the price before GST at or above which GalleryZone is warned. Null when the price can't be set. */
  priceWarnFromPaise: number | null;
  /** The advance at GalleryZone's price. In month 1 it grows with the price the aggregator chooses. */
  advancePaise: number;
  advanceRate: number;
  advanceBasePaise: number;
  advanceBasis: "selling_price" | "artist_price";
  daysLeftInListing: number;
  deliveryChargePaise: number;
  payablePaise: number;
}

export async function holdingsFor(db: Firestore, artworkId: string): Promise<(AggregatorHoldingDoc & { id: string })[]> {
  const snap = await db.collection(Collections.aggregatorHoldings).where("artworkId", "==", artworkId).orderBy("assignedAt").get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as AggregatorHoldingDoc) }));
}

/**
 * Live delivery quote for an artwork heading to a specific aggregator.
 * Returns paise. Null = quote unavailable (Shiprocket down / pincode
 * unreachable); caller falls back to the rate-config flat default.
 *
 * Passed as a callback from the api layer so this db module stays free
 * of HTTP clients. computeOffer uses it to replace the flat
 * rates.deliveryChargePaise with a real courier quote based on
 * artist pickup → aggregator drop + artwork weight.
 */
export type DeliveryQuoteFn = (input: {
  artworkId: string;
  aggregatorId: string;
  artistId: string;
  artworkWeightKg: number;
  declaredValueInr: number;
}) => Promise<number | null>;

/** This month's terms for a piece — never exposes artistPricePaise itself. */
export async function computeOffer(
  db: Firestore,
  artworkId: string,
  rates: PricingRates,
  opts: { aggregatorId?: string; getDeliveryQuote?: DeliveryQuoteFn } = {},
): Promise<AggregatorOffer | null> {
  const pricing = (await db.collection(artworkPricingCol(artworkId)).doc("data").get()).data() as ArtworkPricingDoc | undefined;
  if (!pricing) return null;
  const prior = await holdingsFor(db, artworkId);
  const month = prior.length + 1;
  const now = new Date();
  const cycleStartedAt = prior[0]?.assignedAt.toDate() ?? now;
  const sellingPrice = aggregatorOfferPriceOf(pricing.artistPricePaise, month, rates, { appreciated: prior[0]?.appreciated ?? false });
  const offerPrice = withGst(sellingPrice, rates);
  const standardPrice = withGst(aggregatorOfferPriceOf(pricing.artistPricePaise, 1, rates), rates);
  const window = placementWindow({ cycleStartedAt, assignedAt: now, rates });
  const listingEnd = new Date(cycleStartedAt.getTime() + rates.aggregatorListingDays * 86_400_000);
  const artwork = (await db.collection(Collections.artworks).doc(artworkId).get()).data() as ArtworkDoc | undefined;

  // Live courier quote (preferred) — replaces the flat rates.deliveryChargePaise
  // which was ₹25 in prod due to an old data-entry bug. If the quote
  // callback isn't supplied OR the quote fails (Shiprocket unreachable,
  // pincode not serviceable), fall back to the rate config so the UI
  // still shows a number rather than refusing to load the offer.
  let liveDeliveryPaise: number | null = null;
  if (opts.getDeliveryQuote && opts.aggregatorId && artwork?.artistId) {
    try {
      liveDeliveryPaise = await opts.getDeliveryQuote({
        artworkId,
        aggregatorId: opts.aggregatorId,
        artistId: artwork.artistId,
        artworkWeightKg: artwork.physical?.weightKg ?? 2,
        declaredValueInr: Math.max(1, Math.round(sellingPrice / 100)),
      });
    } catch {
      liveDeliveryPaise = null;
    }
  }

  const advance = aggregatorAdvanceForMonth({
    month,
    sellingPrice,
    artistPrice: pricing.artistPricePaise,
    rates,
    ...(liveDeliveryPaise !== null ? { deliveryCharge: liveDeliveryPaise } : {}),
  });

  return {
    artworkId,
    month,
    sellingPricePaise: sellingPrice,
    offerPricePaise: offerPrice,
    standardPricePaise: standardPrice,
    monthlyReductionPaise: Math.max(0, standardPrice - offerPrice),
    marketplacePricePaise: artwork?.listing?.displayPricePaise ?? offerPrice,
    canSetPrice: month === 1,
    gstRate: rates.gstRate,
    priceWarnFromPaise: month === 1 ? Math.ceil(sellingPrice * (1 + rates.aggregatorPriceWarnRate)) : null,
    advancePaise: advance.advance,
    advanceRate: advance.rate,
    advanceBasePaise: advance.base,
    advanceBasis: advance.basis,
    daysLeftInListing: Math.max(0, Math.ceil((listingEnd.getTime() - now.getTime()) / 86_400_000)),
    deliveryChargePaise: advance.deliveryCharge,
    payablePaise: advance.payable,
  };
}

export interface ReservableArtwork extends PublicArtworkView {
  offer: AggregatorOffer;
}

/** Where a page ended: the newest-first order is (createdAt, id), both descending. */
export interface InventoryCursor {
  createdAtMillis: number;
  id: string;
}

/** The wire form is "{createdAtMillis}_{artworkId}". Null when it isn't one. */
export function parseInventoryCursor(cursor: string): InventoryCursor | null {
  const match = /^(\d+)_(.+)$/.exec(cursor);
  return match ? { createdAtMillis: Number(match[1]), id: match[2]! } : null;
}

const INVENTORY_CHUNK = 8;

/**
 * Pieces this aggregator may reserve now: live, aggregator-listed, not held by
 * anyone, cycle not exhausted, and not one they have already held (a piece
 * moves on to a different aggregator).
 *
 * One page of up to `limit` pieces, newest first. Only the pieces looked at for
 * this page are read further (and quoted). nextCursor is null on the last page;
 * a page after a non-null one can still be empty.
 */
export async function listAggregatorInventory(
  db: Firestore,
  rates: PricingRates,
  aggregatorId: string,
  opts: { getDeliveryQuote?: DeliveryQuoteFn; limit?: number; after?: InventoryCursor } = {},
): Promise<{ artworks: ReservableArtwork[]; nextCursor: string | null }> {
  const limit = opts.limit ?? 30;
  const after = opts.after;
  const snap = await db.collection(Collections.artworks).where("listing.status", "==", "marketplace").get();
  const candidates = snap.docs
    .filter((d) => AGGREGATOR_LISTING_TYPES.has((d.data() as ArtworkDoc).listingType))
    .map((d) => ({ id: d.id, createdAtMillis: (d.data() as ArtworkDoc).createdAt?.toMillis() ?? 0 }))
    .sort((a, b) => b.createdAtMillis - a.createdAtMillis || (a.id < b.id ? 1 : -1))
    .filter((c) => !after || c.createdAtMillis < after.createdAtMillis || (c.createdAtMillis === after.createdAtMillis && c.id < after.id));

  const reservable = async (id: string): Promise<ReservableArtwork | null> => {
    const holdings = await holdingsFor(db, id);
    if (holdings.some((h) => ACTIVE_HOLDING.has(h.status))) return null;
    if (holdings.some((h) => h.aggregatorId === aggregatorId)) return null;
    if (holdings.length >= rates.aggregatorCycleMonths) return null;
    const [view, offer] = await Promise.all([
      getPublicArtwork(db, id),
      computeOffer(db, id, rates, { aggregatorId, ...(opts.getDeliveryQuote ? { getDeliveryQuote: opts.getDeliveryQuote } : {}) }),
    ]);
    if (!view || !offer || offer.daysLeftInListing < rates.aggregatorPlacementDays) return null;
    return { ...view, offer };
  };

  const artworks: ReservableArtwork[] = [];
  let last = -1; // index of the last candidate this page accounts for
  for (let i = 0; i < candidates.length && artworks.length < limit; i += INVENTORY_CHUNK) {
    const chunk = await Promise.all(candidates.slice(i, i + INVENTORY_CHUNK).map((c) => reservable(c.id)));
    for (let j = 0; j < chunk.length && artworks.length < limit; j++) {
      const piece = chunk[j];
      if (piece) artworks.push(piece);
      last = i + j;
    }
  }
  const end = last < candidates.length - 1 ? candidates[last] : undefined;
  return { artworks, nextCursor: end ? `${end.createdAtMillis}_${end.id}` : null };
}

/**
 * The piece as its holder sees it: the public view plus whether its NFC tag is linked and
 * locked (NFC_IMPLEMENTATION.md §4.7). The holder is told "locked" or "lock it before you
 * ship"; the chip's UID is never part of it.
 */
export type HoldingArtworkView = PublicArtworkView & { nfcLinkedAt: string | null; nfcLockedAt: string | null };

export interface AggregatorHoldingView {
  id: string;
  artworkId: string;
  artwork: HoldingArtworkView | null;
  cycleMonth: number;
  advancePercent: number;
  advancePaise: number;
  deliveryDepositPaise: number | null;
  displayPricePaise: number;
  assignmentSource: AggregatorHoldingDoc["assignmentSource"];
  assignedAt: string;
  /** When the aggregator physically received the piece (Shiprocket webhook
   *  stamped it on delivery). Null until arrival — UI shows "Window
   *  starts on delivery" during that period. The 30-day display
   *  window ticks from THIS, not from assignedAt. Audit 9.1. */
  receivedAt: string | null;
  expiresAt: string;
  windowExtended: boolean;
  /** NIC e-way bill number from the inbound delivery challan, if
   *  generated. Audit 9.2 — the aggregator needs this visible BEFORE
   *  the parcel hits a checkpoint. Null when the challan is stamped
   *  but the EWB was skipped (below threshold or EWB service was
   *  unreachable at booking). */
  ewayBillNumber: string | null;
  ewayBillValidUntil: string | null;
  status: AggregatorHoldingDoc["status"];
  /** While reserved: waiting for the tag to be locked, or ready to ship (derived from the artwork; see nfc.ts). */
  subStatus: HoldingSubStatus | null;
  returnedAt: string | null;
  /** Month 1: priced above GalleryZone's offer. */
  appreciated: boolean;
  /** Priced far enough above the offer that GalleryZone was warned. */
  priceWarning: boolean;
  /** The latest request to keep the piece past its window. Never carries which admin decided. */
  extensionRequest: {
    status: "pending" | "approved" | "declined";
    assurance: string;
    requestedAt: string;
    decidedAt: string | null;
    note: string | null;
    previousExpiresAt: string;
  } | null;
  /** ShipRocket tracking for the artist → aggregator leg. Null until a
   *  shipment has been booked. */
  inboundShiprocketStage: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  inboundTrackingId: string | null;
  inboundCarrier: string | null;
  /** When the first aggregator in this piece's cycle took it. Null for
   *  callers that don't need the field (aggregator portal, admin). The
   *  artist view fills it so the dashboard can decide whether the
   *  "Request return" button is eligible yet. */
  cycleStartedAt: string | null;
  /** Earliest moment the artist may request the piece back: cycleStart +
   *  aggregatorListingDays. Null when cycleStartedAt is null. */
  returnEligibleAt: string | null;
  /** True when (a) the holding is still active (reserved), (b) the
   *  listing cycle has run its 180 days, and (c) the artist hasn't
   *  already raised a return. The UI hides the button otherwise. */
  canRequestArtistReturn: boolean;
  /** Stamp if the artist has already asked for the piece back on this
   *  holding — the UI shows "Return requested" instead of the button. */
  artistReturnRequestedAt: string | null;
}

async function holdingArtworkOf(db: Firestore, artworkId: string): Promise<{ view: HoldingArtworkView | null; overridden: boolean }> {
  const [view, doc] = await Promise.all([getPublicArtwork(db, artworkId), db.collection(Collections.artworks).doc(artworkId).get()]);
  const artwork = doc.data() as ArtworkDoc | undefined;
  if (!view) return { view: null, overridden: false };
  return {
    view: { ...view, nfcLinkedAt: artwork?.nfcLinkedAt?.toDate().toISOString() ?? null, nfcLockedAt: artwork?.nfcLockedAt?.toDate().toISOString() ?? null },
    overridden: Boolean(artwork?.nfcShipmentGateOverrideAt),
  };
}

async function toHoldingView(
  db: Firestore,
  id: string,
  h: AggregatorHoldingDoc,
  eligibility?: { cycleStartedAt: Date; rates: PricingRates },
): Promise<AggregatorHoldingView> {
  const { view: artwork, overridden } = await holdingArtworkOf(db, h.artworkId);
  const cycleStartedAt = eligibility?.cycleStartedAt ?? null;
  const returnEligibleAt = eligibility
    ? new Date(eligibility.cycleStartedAt.getTime() + eligibility.rates.aggregatorListingDays * 86_400_000)
    : null;
  const artistReturnRequestedAt = h.artistReturnRequestedAt?.toDate() ?? null;
  const canRequestArtistReturn =
    h.status === "reserved" &&
    !artistReturnRequestedAt &&
    returnEligibleAt !== null &&
    Date.now() >= returnEligibleAt.getTime();
  return {
    id,
    artworkId: h.artworkId,
    artwork,
    subStatus: holdingSubStatusOf(h.status, { locked: Boolean(artwork?.nfcLockedAt), overridden }),
    cycleMonth: h.cycleMonth,
    advancePercent: h.advancePercent,
    advancePaise: h.advanceAmountPaise,
    deliveryDepositPaise: h.deliveryDepositPaise,
    displayPricePaise: h.displayPricePaise,
    assignmentSource: h.assignmentSource,
    assignedAt: h.assignedAt?.toDate().toISOString() ?? new Date(0).toISOString(),
    receivedAt: h.receivedAt?.toDate().toISOString() ?? null,
    expiresAt: h.expiresAt?.toDate().toISOString() ?? new Date(0).toISOString(),
    windowExtended: h.windowExtended,
    ewayBillNumber: h.deliveryChallan?.ewayBill?.number ?? null,
    ewayBillValidUntil:
      h.deliveryChallan?.ewayBill?.validUntil?.toDate().toISOString() ?? null,
    status: h.status,
    returnedAt: h.returnedAt?.toDate().toISOString() ?? null,
    appreciated: h.appreciated ?? false,
    priceWarning: h.priceWarning ?? false,
    extensionRequest: h.extensionRequest
      ? {
          status: h.extensionRequest.status,
          assurance: h.extensionRequest.assurance,
          requestedAt: h.extensionRequest.requestedAt?.toDate().toISOString() ?? new Date(0).toISOString(),
          decidedAt: h.extensionRequest.decidedAt?.toDate().toISOString() ?? null,
          note: h.extensionRequest.note,
          previousExpiresAt: h.extensionRequest.previousExpiresAt?.toDate().toISOString() ?? new Date(0).toISOString(),
        }
      : null,
    inboundShiprocketStage: h.inboundShiprocketStage ?? null,
    inboundTrackingId: h.inboundTrackingId ?? null,
    inboundCarrier: h.inboundCarrier ?? null,
    cycleStartedAt: cycleStartedAt?.toISOString() ?? null,
    returnEligibleAt: returnEligibleAt?.toISOString() ?? null,
    canRequestArtistReturn,
    artistReturnRequestedAt: artistReturnRequestedAt?.toISOString() ?? null,
  };
}

/**
 * The artist's own holdings view — pieces of theirs currently with (or
 * returned by) aggregators. Lets the artist dashboard show "On display at
 * Rhea's Gallery · In transit, AWB 12345" without needing the aggregator's
 * perspective. Reads every holding whose underlying artwork belongs to this
 * artist. Newest first.
 */
export async function listHoldingsForArtist(
  db: Firestore,
  artistId: string,
  rates: PricingRates,
): Promise<AggregatorHoldingView[]> {
  const artworksSnap = await db.collection(Collections.artworks).where("artistId", "==", artistId).get();
  if (artworksSnap.empty) return [];
  const artworkIds = artworksSnap.docs.map((d) => d.id);
  // Firestore `in` queries are capped at 30 values; chunk larger artist libraries.
  const batches: string[][] = [];
  for (let i = 0; i < artworkIds.length; i += 30) batches.push(artworkIds.slice(i, i + 30));
  const chunked = await Promise.all(
    batches.map((batch) => db.collection(Collections.aggregatorHoldings).where("artworkId", "in", batch).get()),
  );
  const docs = chunked.flatMap((snap) => snap.docs);
  // cycleStartedAt per artwork = earliest holding assignedAt among the ones
  // we already have in hand. No extra Firestore reads — the full set is
  // loaded above because an artist can have multiple holdings per artwork
  // across the 6-month cycle.
  const cycleStartByArtwork = new Map<string, Date>();
  for (const d of docs) {
    const h = d.data() as AggregatorHoldingDoc;
    const t = h.assignedAt?.toDate();
    if (!t) continue;
    const prev = cycleStartByArtwork.get(h.artworkId);
    if (!prev || t.getTime() < prev.getTime()) cycleStartByArtwork.set(h.artworkId, t);
  }
  const views = await Promise.all(
    docs.map((d) => {
      const h = d.data() as AggregatorHoldingDoc;
      const cycleStartedAt = cycleStartByArtwork.get(h.artworkId);
      return toHoldingView(db, d.id, h, cycleStartedAt ? { cycleStartedAt, rates } : undefined);
    }),
  );
  return views.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
}

/** Admin: the active holding on a piece, if any. */
export async function activeHoldingForArtwork(db: Firestore, artworkId: string): Promise<AggregatorHoldingView | null> {
  const snap = await db.collection(Collections.aggregatorHoldings).where("artworkId", "==", artworkId).where("status", "==", "reserved").limit(1).get();
  const d = snap.docs[0];
  return d ? toHoldingView(db, d.id, d.data() as AggregatorHoldingDoc) : null;
}

/** Admin pull-back: same as an unsold return, initiated by GalleryZone.
 *  Admin can force-return even if NFC is unlocked (they've seen the
 *  physical piece and re-locked it manually) — pass allowUnlocked. */
export async function adminPullBackHolding(db: Firestore, holdingId: string, adminId: string, { allowUnlocked = false } = {}): Promise<AggregatorHoldingView | null> {
  const h = (await db.collection(Collections.aggregatorHoldings).doc(holdingId).get()).data() as AggregatorHoldingDoc | undefined;
  if (!h) throw new AggregatorReadError(`No holding ${holdingId}`);
  await returnHolding(db, h.aggregatorId, holdingId, { allowUnlocked });
  await db.collection(Collections.auditLog).add({ adminId, action: "holding.pulled_back", entityType: "holding", entityId: holdingId, entityLabel: null, detail: null, createdAt: FieldValue.serverTimestamp() });
  return getAggregatorHolding(db, h.aggregatorId, holdingId);
}

export async function listAggregatorHoldings(db: Firestore, aggregatorId: string): Promise<AggregatorHoldingView[]> {
  const snap = await db.collection(Collections.aggregatorHoldings).where("aggregatorId", "==", aggregatorId).get();
  const views = await Promise.all(snap.docs.map((d) => toHoldingView(db, d.id, d.data() as AggregatorHoldingDoc)));
  return views.sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
}

export async function getAggregatorHolding(db: Firestore, aggregatorId: string, holdingId: string): Promise<AggregatorHoldingView | null> {
  const snap = await db.collection(Collections.aggregatorHoldings).doc(holdingId).get();
  const h = snap.data() as AggregatorHoldingDoc | undefined;
  if (!h || h.aggregatorId !== aggregatorId) return null;
  return toHoldingView(db, holdingId, h);
}

/**
 * Pending holding-extension requests — the admin moderation queue for
 * aggregator asks to keep a piece past its window. Backend accepted
 * extension POSTs (POST /v1/aggregator/holdings/:id/extension) but had
 * no "list what's waiting for me" read for admin, so requests piled up
 * invisibly. 9 Nov 2026.
 *
 * Returns the holding view (which already exposes `extensionRequest`
 * with the aggregator's assurance, previousExpiresAt, etc.) so the
 * admin UI has the aggregator name, artwork and current window to
 * decide against — no second lookup.
 */
export async function listPendingExtensionRequests(db: Firestore): Promise<AggregatorHoldingView[]> {
  const snap = await db
    .collection(Collections.aggregatorHoldings)
    .where("extensionRequest.status", "==", "pending")
    .get();
  const views = await Promise.all(snap.docs.map((d) => toHoldingView(db, d.id, d.data() as AggregatorHoldingDoc)));
  return views.sort((a, b) => a.assignedAt.localeCompare(b.assignedAt));
}

/**
 * Artist-initiated return at the end of the listing period. The artist
 * pays return shipping (handled upstream by the controller / payment flow);
 * this function just marks the active holding returned so the pickup can
 * be booked from the current aggregator to the artist. Idempotent on an
 * already-returned holding. Added 16 Nov 2026.
 *
 * Returns the holding doc id so the caller can wire `bookReturnShipment`
 * at that id and persist the courier AWB on the row.
 */
/**
 * Validates that an artist may raise a return on this artwork right now:
 * the artwork is theirs, the 6-month window has elapsed, an aggregator
 * still holds it, and no earlier request is already in flight. Returns
 * the holding id and the current holder — the caller is responsible for
 * quoting Shiprocket, creating a Razorpay order for the return-shipping
 * fee, and stamping `artistReturnRequestedAt` only after the artist's
 * payment is captured. No writes here.
 */
export async function requestArtistReturn(
  db: Firestore,
  artistId: string,
  artworkId: string,
  rates: PricingRates,
): Promise<{ holdingId: string; aggregatorId: string; returnEligibleAt: Date }> {
  const artworkSnap = await db.collection(Collections.artworks).doc(artworkId).get();
  if (!artworkSnap.exists) throw new AggregatorReadError(`No artwork ${artworkId}`);
  const art = artworkSnap.data() as ArtworkDoc;
  if (art.artistId !== artistId) {
    throw new AggregatorReadError("That artwork is not yours.");
  }
  const allHoldings = await holdingsFor(db, artworkId);
  const first = allHoldings[0];
  if (!first) {
    throw new AggregatorReadError("No aggregator has held this piece yet.");
  }
  const cycleStartedAt = first.assignedAt.toDate();
  const returnEligibleAt = new Date(cycleStartedAt.getTime() + rates.aggregatorListingDays * 86_400_000);
  if (Date.now() < returnEligibleAt.getTime()) {
    const err = new AggregatorReadError(
      `The 6-month listing period ends on ${returnEligibleAt.toISOString().slice(0, 10)}. You can request your piece back then.`,
    );
    (err as AggregatorReadError & { code?: string; eligibleAt?: string }).code = "too_early";
    (err as AggregatorReadError & { code?: string; eligibleAt?: string }).eligibleAt = returnEligibleAt.toISOString();
    throw err;
  }
  const holding = await activeHoldingForArtwork(db, artworkId);
  if (!holding) {
    throw new AggregatorReadError("No aggregator currently holds this piece.");
  }
  const rawSnap = await db.collection(Collections.aggregatorHoldings).doc(holding.id).get();
  const raw = rawSnap.data() as AggregatorHoldingDoc | undefined;
  if (!raw?.aggregatorId) {
    throw new AggregatorReadError("Could not resolve the aggregator for this holding.");
  }
  if (raw.artistReturnRequestedAt) {
    throw new AggregatorReadError("You already requested this piece back; it's being arranged.");
  }
  return { holdingId: holding.id, aggregatorId: raw.aggregatorId, returnEligibleAt };
}

/** Unsold return: the advance goes back to the aggregator's wallet, the delivery deposit is forfeited, the artwork goes back on the marketplace. */
export async function returnHolding(db: Firestore, aggregatorId: string, holdingId: string, { allowUnlocked = false } = {}): Promise<void> {
  const ref = db.collection(Collections.aggregatorHoldings).doc(holdingId);
  const h = (await ref.get()).data() as AggregatorHoldingDoc | undefined;
  if (!h || h.aggregatorId !== aggregatorId) throw new AggregatorReadError(`No holding ${holdingId}`);
  holdingStateMachine.assertTransition(h.status, "returned");
  // Refuse to put the piece back on marketplace if its NFC is unlocked —
  // a buyer would receive an unlocked tag and the chain-of-custody proof
  // is broken. Admin can override with allowUnlocked=true after
  // physically re-locking the tag (handled in admin-aggregator-flow).
  // Audit 2.1.
  if (!allowUnlocked) {
    const artworkSnap = await db.collection(Collections.artworks).doc(h.artworkId).get();
    const artwork = artworkSnap.data() as ArtworkDoc | undefined;
    if (artwork && artwork.nfcLinkedAt && !artwork.nfcLockedAt) {
      throw new AggregatorReadError(
        `Artwork ${h.artworkId} NFC tag is unlocked. Re-lock it before returning (or admin can force-return).`,
      );
    }
  }
  await claimHoldingExit(db, holdingId, "return");
  try {
    await postLedgerEntries(db, {
      postings: aggregatorReturnPostings({ aggregatorId, advancePaise: h.advanceAmountPaise, deliveryPaise: h.deliveryDepositPaise ?? 0 }),
      idempotencyPrefix: `holding:${holdingId}:return`,
      relatedHoldingId: holdingId,
    });
  } catch (error) {
    // A first attempt that refunded the advance and then failed before the
    // status flipped would otherwise block this holding forever. The refund is
    // already posted (it can only post once), so finish the flip.
    if (!isAlreadyExists(error)) throw error;
  }
  await ref.update({ status: "returned", returnedAt: Timestamp.now() });
  const status = await latestStatusOf(db, h.artworkId);
  if (status === "with_aggregator") await appendArtworkStatus(db, h.artworkId, { status: "marketplace", changedBy: aggregatorId, reason: `holding:${holdingId}:returned` });
  await refreshListing(db, h.artworkId);
}
