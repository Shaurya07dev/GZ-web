// Marketplace checkout orchestration — Firestore version. Two steps:
// createOrder() records intent at "pending" with nothing captured yet;
// markOrderPaid() moves it to "paid", posts the ledger entries, passes
// title to the buyer and takes the piece off the marketplace. Who calls
// markOrderPaid depends on PAYMENTS_MODE: the Razorpay webhook / status re-read
// verification (payments.controller.ts) in production, or the customer's
// own simulate-payment call in simulated mode. Idempotent on the order.

import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import {
  checkoutTotal,
  displayPriceOf,
  gstIncludedIn,
  marketplaceCheckoutPostings,
  orderStateMachine,
  artworkStateMachine,
  type PricingRates, artistSettlementOf } from "@galleryzone/domain";
import { FirestoreRateConfigStore } from "./firestore-rate-config-store.ts";
import { getArtistSale, postArtistSaleInTx, reverseOrderSaleInTx } from "./artist-sales.ts";
import { redeemCouponTx, releaseCouponRedemption } from "./coupons.ts";
import { artworkReservationRef, claimReservationInTx, type ArtworkReservationDoc } from "./artwork-reservations.ts";
import { Collections, artworkPricingCol, artworkStatusEventsCol, orderStatusEventsCol, type ArtworkDoc, type ArtworkPricingDoc, type ArtworkStatusEventDoc, type OrderDoc, type PaymentDoc, type ReconciliationFlagDoc } from "./collections.ts";
import { refreshListing } from "./listing-projection.ts";
import { planSaleVoidInTx, recordSaleTransfer } from "./ownership.ts";
import { recordOrphanPayment } from "./orphan-payments.ts";
import { DbError, isContentionError } from "./errors.ts";

export class CheckoutError extends DbError {}

/**
 * A payment arrived for a piece this order can no longer have. Nothing was
 * posted; the order is "paid_conflict" and the money is owed back. The caller
 * refunds it (BH-02).
 */
export class PaymentConflictError extends CheckoutError {
  readonly orderId: string;
  /** The captured payment to refund; null when no money was taken (simulated). */
  readonly providerPaymentId: string | null;
  readonly amountPaise: number;
  /** Why, in words that also go to the buyer. */
  readonly reason: string;
  /** Set once the money is back, so nobody refunds twice. */
  refunded: boolean;

  constructor(input: { orderId: string; providerPaymentId: string | null; amountPaise: number; reason: string; refunded: boolean }) {
    super("This artwork is no longer available, so your order was not completed. Any payment is refunded in full.");
    this.orderId = input.orderId;
    this.providerPaymentId = input.providerPaymentId;
    this.amountPaise = input.amountPaise;
    this.reason = input.reason;
    this.refunded = input.refunded;
  }
}

export interface CreateOrderInput {
  db: Firestore;
  customerId: string;
  artworkId: string;
  addressId: string;
  idempotencyKey: string;
  /**
   * Live ShipRocket serviceability quote for this specific pickup→drop + weight,
   * resolved by the caller BEFORE invoking createOrder (controller does the HTTP).
   * When present, `ratePaise` overrides `rates.deliveryChargePaise`. When absent
   * (ShipRocket unavailable / no serviceable courier / dev mode without creds),
   * createOrder falls back to the flat rate and records `shippingQuote: null`
   * on the order so the UI can render an "estimated" badge.
   */
  deliveryQuote?: ShippingQuoteSnapshot | undefined;
  /**
   * Admin-created marketplace discount code the buyer applied. The caller
   * MUST have already called validateCoupon() with the same artwork so
   * `couponDiscountPaise` is a trusted number. createOrder just stamps it;
   * markOrderPaid passes it into the settlement posting (and the discount
   * is absorbed by platform_revenue there).
   */
  couponCode?: string | undefined;
  couponDiscountPaise?: number | undefined;
}

/** Snapshotted on the order so re-visits never show a different number. */
export interface ShippingQuoteSnapshot {
  carrier: string;
  ratePaise: number;
  courierCompanyId: number;
  estimatedDeliveryDays: number | null;
}

export interface CreateOrderResult {
  orderId: string;
  totalPaise: number;
}

export async function createOrder({
  db,
  customerId,
  artworkId,
  addressId,
  idempotencyKey,
  deliveryQuote,
  couponCode,
  couponDiscountPaise,
}: CreateOrderInput): Promise<CreateOrderResult> {
  const pricingSnap = await db.collection(artworkPricingCol(artworkId)).doc("data").get();
  if (!pricingSnap.exists) throw new CheckoutError(`No artwork ${artworkId}`);
  const pricing = pricingSnap.data() as ArtworkPricingDoc;
  const artworkDoc = (await db.collection(Collections.artworks).doc(artworkId).get()).data() as
    | { listingType?: string; displayPricePaise?: number }
    | undefined;

  // Buyer must have a verified mobile number on file. Shiprocket's booking
  // API rejects without billing_phone, so without this gate the order
  // would charge the card AND then fail to book the courier — buyer
  // stranded with no artwork and a pending refund. Checked here so the
  // error happens BEFORE Razorpay opens, not after. 16 Nov 2026.
  const buyerSnap = await db.collection(Collections.users).doc(customerId).get();
  const buyer = buyerSnap.data() as { phone?: string; name?: string } | undefined;
  if (!buyer?.phone?.trim()) {
    throw new CheckoutError(
      "Please add and verify your mobile number in Profile → Account before checking out — the courier needs it to call about delivery.",
    );
  }
  if (!buyer?.name?.trim()) {
    throw new CheckoutError("Please add your name in Profile → Account before checking out.");
  }

  // An addressId belonging to somebody else would ship the piece to a
  // stranger and leak their address onto this order.
  const addressSnap = await db.collection(Collections.addresses).doc(addressId).get();
  if (!addressSnap.exists || (addressSnap.data() as { userId?: string }).userId !== customerId) {
    throw new CheckoutError(`No address ${addressId}`);
  }

  const rateStore = new FirestoreRateConfigStore(db);
  const activeVersion = await rateStore.getActiveVersion(new Date());
  if (!activeVersion) {
    throw new CheckoutError(
      "No approved rate_config_versions row exists yet — seed one via the admin rules console before checkout can run.",
    );
  }
  const rates: PricingRates = activeVersion.rates;

  // Single source of truth: the artwork doc's stored displayPricePaise is
  // what the buyer saw on the marketplace card AND what the quote endpoint
  // returned — using displayPriceOf(artistPrice, currentRates) here would
  // drift the moment an admin edits platformMarkup, and charge a total
  // different from what the review step just quoted the buyer (client
  // flag 12 Nov 2026: "on one painting the Razorpay amount differed from
  // the review screen, on others it matched"). Fall back to the derived
  // value only if the artwork doc somehow lacks the field.
  const displayPrice = artworkDoc?.displayPricePaise ?? displayPriceOf(pricing.artistPricePaise, rates);
  // When the caller supplied a live ShipRocket quote, override the flat
  // rates.deliveryChargePaise with that courier's actual rate for this
  // pickup→drop + weight. When absent, the fallback kicks in (checkoutTotal's
  // own default) and the order records `shippingQuote: null` so the UI can
  // show "estimated — final at dispatch".
  const checkout = checkoutTotal(displayPrice, rates, deliveryQuote?.ratePaise);
  const gstPaise = gstIncludedIn(displayPrice, rates);
  const discount = Math.max(0, Math.min(checkout.total, Math.round(couponDiscountPaise ?? 0)));

  const orderRef = db.collection(Collections.orders).doc();
  const orderDoc: OrderDoc = {
    artworkId,
    customerId,
    addressId,
    displayPricePaise: checkout.displayPrice,
    gstPaise,
    deliveryChargePaise: checkout.deliveryCharge,
    convenienceFeePaise: checkout.convenienceFee,
    convenienceGstPaise: checkout.convenienceGst,
    totalPaise: checkout.total - discount,
    status: "pending",
    rateConfigVersionId: activeVersion.id,
    artistId: pricing.artistId,
    artistPricePaise: pricing.artistPricePaise,
    // Freeze the ShipRocket quote (if any) onto the order so re-reads always
    // show the same courier + rate. Null = checkout used the flat fallback,
    // UI can render an "estimated" badge.
    shippingQuote: deliveryQuote ?? null,
    createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    couponCode: couponCode ? couponCode.trim().toLowerCase() : null,
    couponDiscountPaise: discount > 0 ? discount : null,
  };
  const paymentDoc: PaymentDoc = {
    orderId: orderRef.id,
    provider: "razorpay",
    providerPaymentId: null,
    method: "simulated",
    amountPaise: checkout.total - discount,
    idempotencyKey,
    status: "pending",
    rawWebhookPayload: null,
    createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
  };
  // One transaction decides everything a second tap could race: the piece is
  // still for sale, nobody else holds it, and whether this buyer already has
  // a pending order for it. The hold and the new order commit together, so
  // two taps (each with a fresh idempotencyKey) serialise on the hold doc and
  // the second one finds the first one's order instead of opening another.
  //
  // A pending order used to be returned BEFORE any of these checks (BH-01),
  // so one opened yesterday could be resumed and paid for a piece that had
  // since sold, or that another collector was holding. Now the resume path
  // goes through exactly the same checks and renews the buyer's own hold.
  const pendingQuery = db
    .collection(Collections.orders)
    .where("customerId", "==", customerId)
    .where("artworkId", "==", artworkId)
    .where("status", "==", "pending")
    .limit(1);
  const holdRef = artworkReservationRef(db, artworkId);
  const { orderId, resumed } = await db.runTransaction(async (tx) => {
    await assertForSaleInTx(tx, db, artworkId);
    const holdSnap = await tx.get(holdRef);
    const pendingSnap = await tx.get(pendingQuery);
    claimHoldInTx(tx, holdRef, holdSnap, artworkId, customerId);
    const existing = pendingSnap.docs[0];
    if (existing) return { orderId: existing.id, resumed: true };
    tx.create(orderRef, orderDoc);
    tx.create(db.collection(orderStatusEventsCol(orderRef.id)).doc(), { status: "pending", changedAt: FieldValue.serverTimestamp() });
    // idempotencyKey as the doc ID, same pattern as ledger-repository.ts —
    // a retried checkout request with the same key fails loudly instead of
    // creating a second payment record (and, inside the transaction, the
    // order is not left behind without one).
    tx.create(db.collection(Collections.payments).doc(idempotencyKey), paymentDoc);
    return { orderId: orderRef.id, resumed: false };
  }).catch((error: unknown) => {
    // A double tap that loses the race gets a 409, not a 500.
    if (isContentionError(error)) throw new CheckoutError("Your checkout is already being processed. Please try again.");
    throw error;
  });

  if (resumed) {
    // CRITICAL (client flag 13 Nov 2026): when a stale pending order is
    // returned, re-price it with the CURRENT delivery quote and pricing rules
    // BEFORE handing back. Otherwise the review step the customer just saw
    // (fresh quote, fresh rates) disagrees with the totalPaise the confirm
    // step then sends to Razorpay — one artwork kept opening Razorpay at
    // ₹165.50 while the review said ₹286. The re-price call snaps the stale
    // order to the number the buyer is looking at right now.
    const { totalPaise } = await repricePendingOrder({
      db,
      orderId,
      ...(deliveryQuote ? { deliveryQuote, overrideStoredQuote: true } : {}),
    });
    return { orderId, totalPaise };
  }
  return { orderId, totalPaise: checkout.total - discount };
}

/**
 * Refuses, inside the caller's transaction, a piece that is not for sale on
 * the marketplace right now.
 *
 * Both of these used to be taken on trust, which meant an order could be
 * opened — and, in razorpay mode, actually paid — for a piece that was never
 * for sale. markOrderPaid would then throw on the marketplace -> sold
 * transition, AFTER the card was charged. Refusing before any money moves is
 * the only safe place for it. An aggregator-only piece is sold through
 * galleries; the public marketplace already hides it, but the id is
 * guessable, so it is refused here as well.
 */
async function assertForSaleInTx(tx: Transaction, db: Firestore, artworkId: string): Promise<void> {
  const latest = await tx.get(db.collection(artworkStatusEventsCol(artworkId)).orderBy("changedAt", "desc").limit(1));
  const status = (latest.docs[0]?.data() as ArtworkStatusEventDoc | undefined)?.status ?? "draft";
  const artwork = (await tx.get(db.collection(Collections.artworks).doc(artworkId))).data() as { listingType?: string } | undefined;
  if (status !== "marketplace" || artwork?.listingType === "aggregator_only") {
    throw new CheckoutError("This artwork is not available to buy");
  }
}

/**
 * Concurrent-buyer protection: any other buyer reaching checkout for the same
 * artwork inside the hold window gets a 409 and "another collector is
 * completing checkout". Idempotent for the same (artwork, customer) pair — a
 * buyer re-opening their own checkout renews their hold. ReservationError is
 * re-wrapped as a CheckoutError so the controllers surface it as the same 409
 * as the other checkout races.
 */
function claimHoldInTx(tx: Transaction, ref: DocumentReference, snap: DocumentSnapshot, artworkId: string, customerId: string): void {
  try {
    claimReservationInTx(tx, ref, snap, artworkId, customerId);
  } catch (error) {
    throw new CheckoutError(error instanceof Error ? error.message : "This artwork is reserved by another collector");
  }
}

/**
 * Called when the buyer opens (or re-opens) the payment sheet for a pending
 * order. The order may be hours old: re-run the same for-sale and hold checks
 * createOrder runs, and renew this buyer's hold so it covers the session.
 * Throws CheckoutError when the order can no longer be paid.
 */
export async function reclaimPendingOrder(db: Firestore, orderId: string, customerId: string): Promise<void> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  await db.runTransaction(async (tx) => {
    const order = (await tx.get(orderRef)).data() as OrderDoc | undefined;
    if (!order || order.customerId !== customerId) throw new CheckoutError(`No order ${orderId}`);
    if (order.status !== "pending") throw new CheckoutError(`Order is already ${order.status}`);
    await assertForSaleInTx(tx, db, order.artworkId);
    const holdRef = artworkReservationRef(db, order.artworkId);
    claimHoldInTx(tx, holdRef, await tx.get(holdRef), order.artworkId, customerId);
  });
}

/**
 * Re-price a pending order against the currently-active pricing rules and a
 * freshly-resolved shipping quote. Used by the Razorpay session endpoint so
 * a pending order resumed days later charges the CURRENT rate, not whatever
 * was frozen the day it was placed.
 *
 * Client-flagged 13 Nov 2026 — a pending order stored a stale snapshot
 * (flat ₹25 delivery, pre-GST fee base) from before Shiprocket was live and
 * before the "fee includes delivery" fix. The review step showed ₹286 (fresh
 * quote) but the Razorpay modal opened at the frozen ₹164 — because the
 * session endpoint was dutifully passing order.totalPaise straight through.
 *
 * Returns the (possibly updated) totalPaise; callers pass it to Razorpay.
 * No-ops if the recomputed total matches the stored one — cheap and
 * idempotent.
 */
export interface RepricePendingOrderInput {
  db: Firestore;
  orderId: string;
  deliveryQuote?: {
    carrier: string;
    ratePaise: number;
    courierCompanyId: number;
    estimatedDeliveryDays: number | null;
  };
  /**
   * `true`  → overwrite the order's stored shippingQuote with the fresh one.
   *            Used by createOrder when a stale pending order is returned —
   *            the customer just saw a new quote on review, that quote now
   *            becomes the contract.
   * `false` (default) → trust the order's stored shippingQuote if present,
   *            only use the fresh one when there is no snapshot at all.
   *            Used by /payment/session on RESUME so Shiprocket's minute-to-
   *            minute volatility doesn't move the amount under the buyer.
   */
  overrideStoredQuote?: boolean;
}

export async function repricePendingOrder({
  db,
  orderId,
  deliveryQuote,
  overrideStoredQuote = false,
}: RepricePendingOrderInput): Promise<{ totalPaise: number; changed: boolean }> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) throw new CheckoutError(`No order ${orderId}`);
  const order = orderSnap.data() as OrderDoc;
  if (order.status !== "pending") {
    return { totalPaise: order.totalPaise, changed: false };
  }

  const artworkDoc = (await db.collection(Collections.artworks).doc(order.artworkId).get()).data() as
    | { displayPricePaise?: number }
    | undefined;
  const pricingSnap = await db.collection(artworkPricingCol(order.artworkId)).doc("data").get();
  const pricing = pricingSnap.exists ? (pricingSnap.data() as ArtworkPricingDoc) : undefined;
  const activeVersion = await new FirestoreRateConfigStore(db).getActiveVersion(new Date());
  if (!activeVersion) throw new CheckoutError("No active rate config");

  const displayPrice =
    artworkDoc?.displayPricePaise ??
    (pricing ? displayPriceOf(pricing.artistPricePaise, activeVersion.rates) : order.displayPricePaise);

  // Which shipping quote wins:
  //   - overrideStoredQuote=true + fresh deliveryQuote → the fresh quote
  //     replaces the stored one. Used by createOrder on a repeat attempt
  //     for the same (customer, artwork): the buyer just confirmed a new
  //     review screen, that becomes the contract.
  //   - otherwise → trust the order's stored snapshot if it has one; fall
  //     back to the passed-in fresh quote only when the stored one is null.
  //     Used by /payment/session RESUME so Shiprocket's volatile per-call
  //     drift doesn't move the amount under the buyer between review and
  //     Razorpay.
  const storedQuote = order.shippingQuote;
  const useFreshQuote = overrideStoredQuote && deliveryQuote;
  const effectiveQuote = useFreshQuote ? deliveryQuote : (storedQuote ?? deliveryQuote ?? null);
  const effectiveDeliveryPaise = effectiveQuote?.ratePaise;

  const checkout = checkoutTotal(displayPrice, activeVersion.rates, effectiveDeliveryPaise);
  if (checkout.total === order.totalPaise) {
    return { totalPaise: order.totalPaise, changed: false };
  }

  const gstPaise = gstIncludedIn(displayPrice, activeVersion.rates);
  const changed = await db.runTransaction(async (tx) => {
    // A payment may have settled the order since it was read: its numbers are final.
    if (((await tx.get(orderRef)).data() as OrderDoc).status !== "pending") return false;
    tx.update(orderRef, {
      displayPricePaise: checkout.displayPrice,
      gstPaise,
      deliveryChargePaise: checkout.deliveryCharge,
      convenienceFeePaise: checkout.convenienceFee,
      convenienceGstPaise: checkout.convenienceGst,
      totalPaise: checkout.total,
      rateConfigVersionId: activeVersion.id,
      shippingQuote: effectiveQuote,
    });
    return true;
  });
  return { totalPaise: changed ? checkout.total : order.totalPaise, changed };
}

export interface PaymentCapture {
  method: string;
  providerPaymentId: string | null;
  rawWebhookPayload?: unknown;
  /**
   * Razorpay's ACTUAL fee for this payment (paise). From the webhook's
   * `payload.payment.entity.fee`. Null on simulated payments or when the
   * caller is `verify` (which doesn't have the webhook payload yet — the
   * fee lands later when the webhook fires).
   */
  gatewayFeeActualPaise?: number | null;
  /** The GST on that fee (same payload: `.tax`). */
  gatewayFeeGstActualPaise?: number | null;
}

export interface PaymentConfirmation {
  transactionId: string;
  orderId: string;
  customerId: string;
  artistId: string;
  artworkId: string;
  artworkTitle: string;
  totalPaise: number;
  artistNetPaise: number;
  /** A second, different payment captured for this already-settled order; recorded as an orphan payment. */
  orphanedPaymentId?: string;
}

/**
 * The side effects of a sale (mails, notifications). Runs after the commit, and
 * only in the one call that settled the order.
 */
export type OnSettled = (sale: PaymentConfirmation) => void;

/** Simulated capture — only reachable while PAYMENTS_MODE=simulated (orders.controller.ts gates it). */
export function confirmSimulatedPayment(db: Firestore, orderId: string, onSettled?: OnSettled): Promise<PaymentConfirmation> {
  return markOrderPaid(db, orderId, { method: "simulated", providerPaymentId: null }, onSettled);
}

/** Records the gateway's order id against our payment doc so a webhook can find the order. */
export async function attachProviderOrder(db: Firestore, orderId: string, providerOrderId: string): Promise<void> {
  const snap = await db.collection(Collections.payments).where("orderId", "==", orderId).limit(1).get();
  if (snap.empty) throw new CheckoutError(`No payment record for order ${orderId}`);
  await snap.docs[0]!.ref.update({ providerOrderId });
}

export async function orderIdForProviderOrder(db: Firestore, providerOrderId: string): Promise<string | null> {
  const snap = await db.collection(Collections.payments).where("providerOrderId", "==", providerOrderId).limit(1).get();
  return snap.empty ? null : (snap.docs[0]!.data() as PaymentDoc).orderId;
}

/**
 * The other direction: which gateway order did we open for this order of ours?
 *
 * Needed because Razorpay generates its own order id (`order_...`) rather than
 * echoing back one we chose, so it cannot be derived from our order id — it
 * has to be read back from the payment doc that attachProviderOrder wrote.
 * This is what lets the verify route re-read an order's status without
 * trusting the browser to tell us which gateway order to ask about.
 */
export async function providerOrderIdForOrder(db: Firestore, orderId: string): Promise<string | null> {
  const snap = await db.collection(Collections.payments).where("orderId", "==", orderId).limit(1).get();
  return snap.empty ? null : ((snap.docs[0]!.data() as PaymentDoc).providerOrderId ?? null);
}

/** The captured Razorpay payment id for an order, if one was captured. */
export async function providerPaymentIdForOrder(db: Firestore, orderId: string): Promise<string | null> {
  const snap = await db.collection(Collections.payments).where("orderId", "==", orderId).limit(1).get();
  if (snap.empty) return null;
  const payment = snap.docs[0]!.data() as PaymentDoc;
  return payment.providerPaymentId ?? null;
}

/**
 * Undo a sale once Razorpay has confirmed the refund. Admin-only; the "who/why"
 * audit entry is the controller's. One transaction cancels the order and posts
 * the mirror of the sale's ledger entries, so the artist never keeps money the
 * buyer got back. If the courier never collected the parcel, the piece also goes
 * back on the marketplace and the sale's ownership transfer is cancelled;
 * otherwise a reconciliation flag says why it was left alone. Idempotent on the
 * order: a second call moves nothing.
 */
export async function markOrderRefunded(
  db: Firestore,
  orderId: string,
  detail: { providerRefundId: string; reason: string },
): Promise<void> {
  const ref = db.collection(Collections.orders).doc(orderId);
  const saleKey = `order:${orderId}`;
  const { order, relisted } = await db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as OrderDoc | undefined;
    if (!order) throw new CheckoutError(`No order ${orderId}`);
    if (order.refundedAt) return { order, relisted: false };

    const { artworkId, customerId } = order;
    const artworkRef = db.collection(Collections.artworks).doc(artworkId);
    const latest = (await tx.get(db.collection(artworkStatusEventsCol(artworkId)).orderBy("changedAt", "desc").limit(1))).docs[0]?.data() as
      | ArtworkStatusEventDoc
      | undefined;
    const artwork = (await tx.get(artworkRef)).data() as ArtworkDoc | undefined;
    const resales = await tx.get(db.collection(Collections.resaleListings).where("artworkId", "==", artworkId));
    const voidTransfer = await planSaleVoidInTx(db, tx, { artworkId, orderId, buyerId: customerId });
    // Past "pickup" the courier has the piece, whatever we have just paid back.
    const collected =
      order.status === "transit" ||
      order.status === "delivered" ||
      (order.shiprocketStage ?? "pickup") !== "pickup" ||
      ["rto", "rto_delivered", "lost", "damaged"].includes(order.fulfilmentException ?? "");
    const keptBecause = collected
      ? "The courier already had the parcel."
      : latest?.status !== "sold" || latest.reason !== saleKey
        ? `The artwork was "${latest?.status ?? "draft"}", not sold by this order.`
        : voidTransfer
          ? null
          : "The buyer had already transferred it to somebody else.";

    // The last reads are in here; it and everything after it writes.
    await reverseOrderSaleInTx(db, tx, orderId);
    tx.update(ref, {
      status: "cancelled",
      refundedAt: FieldValue.serverTimestamp(),
      providerRefundId: detail.providerRefundId,
      refundReason: detail.reason.slice(0, 500),
    });
    tx.create(db.collection(orderStatusEventsCol(orderId)).doc(), { status: "cancelled", changedAt: FieldValue.serverTimestamp() });

    if (keptBecause) {
      const flag: ReconciliationFlagDoc = {
        kind: "refund_not_relisted",
        orderId,
        error: keptBecause,
        createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
      };
      tx.set(db.collection(Collections.reconciliationFlags).doc(`refund_${orderId}`), flag);
      return { order, relisted: false };
    }

    voidTransfer!();
    artworkStateMachine.assertTransition("sold", "marketplace");
    tx.create(db.collection(artworkStatusEventsCol(artworkId)).doc(), {
      status: "marketplace",
      changedBy: null,
      reason: `refund:${saleKey}`,
      changedAt: FieldValue.serverTimestamp(),
    });
    if (artwork) {
      tx.update(artworkRef, {
        "listing.status": "marketplace",
        "listing.onMarketplace": artwork.listingType !== "aggregator_only",
        "listing.updatedAt": FieldValue.serverTimestamp(),
      });
    }
    for (const resale of resales.docs) {
      if (resale.get("sellerId") === customerId && resale.get("status") === "active") tx.update(resale.ref, { status: "withdrawn" });
    }
    return { order, relisted: true };
  });

  // The money is already back with the buyer, so a failed rebuild must not fail the refund.
  if (relisted) {
    await refreshListing(db, order.artworkId).catch((error: unknown) =>
      console.error(JSON.stringify({ event: "orders.refund.refresh_listing_failed", orderId, error: String(error) })),
    );
  }
  // Give the coupon slot back so a capped code can be used again, and the
  // per-user cap decrements for the buyer. Idempotent on refId — a second
  // refund on an already-released order is a no-op.
  if (order.couponCode) {
    try {
      await releaseCouponRedemption(db, { code: order.couponCode, refId: orderId });
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: "coupon.release.failed",
          orderId,
          code: order.couponCode,
          error: String(error),
        }),
      );
    }
  }
}

/** The shape of Razorpay.createRefund, passed in so this layer needs no gateway client. */
export type RefundPayment = (input: {
  providerPaymentId: string;
  amountPaise: number;
  receipt: string;
  idempotencyKey: string;
  notes: Record<string, string>;
}) => Promise<{ id: string; status: string }>;

/**
 * Sends the money back for a payment that could not be settled, and records
 * how that went. The idempotency key and an unchanging body make a second call
 * (verify and the webhook together, or a webhook retry) return the same refund.
 * Never throws for a gateway failure: the order reads "failed" and
 * `conflict.refunded` stays false, so the webhook can ask to be retried.
 */
export async function refundPaymentConflict(db: Firestore, conflict: PaymentConflictError, createRefund: RefundPayment): Promise<void> {
  if (conflict.refunded || !conflict.providerPaymentId) return;
  const key = `refund-${conflict.orderId}`.slice(0, 40);
  let refund: { id: string; status: string } | null = null;
  try {
    refund = await createRefund({
      providerPaymentId: conflict.providerPaymentId,
      amountPaise: conflict.amountPaise,
      receipt: key,
      idempotencyKey: key,
      notes: { gzOrderId: conflict.orderId, reason: conflict.reason.slice(0, 200) },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "payments.conflict_refund_failed", orderId: conflict.orderId, error: String(error) }));
  }
  const ref = db.collection(Collections.orders).doc(conflict.orderId);
  await db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as OrderDoc | undefined;
    // A refund already on record is never overwritten by a late failure.
    if (!order || order.providerRefundId) return;
    tx.update(
      ref,
      refund
        ? { refundStatus: refund.status, providerRefundId: refund.id, refundedAt: FieldValue.serverTimestamp() }
        : { refundStatus: "failed" },
    );
  });
  conflict.refunded = refund !== null;
}

/**
 * Cancel a pending order and return the artwork to the buyer's cart. Used
 * when the buyer closes Razorpay without paying, or by the stale-cleanup
 * sweep. Only works on orders in "pending" — paid orders stay paid.
 *
 * Client flag 14 Nov 2026: pending orders are confusing dead weight in the
 * UI (frozen prices, stale addresses, no way to continue cleanly). This
 * replaces the "Complete payment" flow — abandoned attempts simply bounce
 * the artwork back to cart where the buyer started.
 *
 * Idempotent: a second call on an already-abandoned order is a no-op.
 * Silent on non-existent orders.
 */
export async function abandonPendingOrder(
  db: Firestore,
  orderId: string,
  customerId: string,
): Promise<{ abandoned: boolean }> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  // Mark it abandoned + put the artwork back in the customer's cart so the
  // buyer lands on their cart next time they open the app, not on a stale
  // order they can't finish. One transaction, so a webhook settling at the
  // same moment can't be overwritten with "cancelled".
  const order = await db.runTransaction(async (tx) => {
    const current = (await tx.get(orderRef)).data() as OrderDoc | undefined;
    if (!current || current.customerId !== customerId || current.status !== "pending") return null;
    const holdRef = artworkReservationRef(db, current.artworkId);
    const hold = (await tx.get(holdRef)).data() as ArtworkReservationDoc | undefined;
    tx.update(orderRef, { status: "cancelled", refundReason: "abandoned_at_payment" });
    tx.create(db.collection(orderStatusEventsCol(orderId)).doc(), { status: "cancelled", changedAt: FieldValue.serverTimestamp() });
    // Release the hold so other collectors can checkout the same piece
    // immediately, but only this buyer's own: theirs may have lapsed and
    // somebody else be paying right now.
    if (hold?.customerId === customerId) tx.delete(holdRef);
    return current;
  });
  if (!order) return { abandoned: false };

  const cartRef = db.collection(Collections.carts).doc(customerId);
  const cartSnap = await cartRef.get();
  const existing = (cartSnap.data()?.artworkIds as string[] | undefined) ?? [];
  if (!existing.includes(order.artworkId)) {
    await cartRef.set(
      {
        artworkIds: [...existing, order.artworkId],
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  return { abandoned: true };
}

/**
 * Sweep pending orders older than [staleMinutes] into abandoned+back-to-cart.
 * Called lazily from listCustomerOrders so a user who never completed a
 * checkout doesn't see a growing wall of "pending" clutter in their orders
 * list. Shared implementation with explicit abandonPendingOrder so there is
 * one place where the pending → cancelled transition is written.
 *
 * CRITICAL (14 Nov 2026 pm incident): the sweep used to abandon any pending
 * order >staleMinutes old without checking whether Razorpay had actually
 * captured the money. That is how buyer yatashivakumar16@gmail.com's order
 * fZSH5H5jc16HmhJOx9p0 ended up cancelled 41 minutes after their ₹260.21
 * UPI payment was successfully captured by Razorpay — the webhook hadn't
 * propagated yet, we saw a stale "pending" row and abandoned it.
 *
 * The `hasCapturedPayment` callback is passed in by the controller that
 * knows how to talk to Razorpay. When set, we ask it per-order before
 * abandoning; when it returns true we SKIP that order and let the webhook
 * catch up. Omitted means dev/test mode (no live Razorpay to talk to), in
 * which case the old behaviour applies.
 */
export async function sweepStalePendingOrders(
  db: Firestore,
  customerId: string,
  options: {
    staleMinutes?: number;
    hasCapturedPayment?: (providerOrderId: string) => Promise<boolean>;
  } = {},
): Promise<number> {
  const staleMinutes = options.staleMinutes ?? 30;
  const cutoff = Date.now() - staleMinutes * 60 * 1000;
  const snap = await db
    .collection(Collections.orders)
    .where("customerId", "==", customerId)
    .where("status", "==", "pending")
    .get();
  let count = 0;
  for (const doc of snap.docs) {
    const order = doc.data() as OrderDoc;
    const createdMs = order.createdAt?.toMillis?.() ?? 0;
    if (createdMs > cutoff) continue;

    // Before abandoning, double-check with Razorpay that the money wasn't
    // actually captured. If the capture is real, the webhook will settle
    // the order within seconds — do NOT race it to cancellation.
    if (options.hasCapturedPayment) {
      const paymentDocSnap = await db
        .collection(Collections.payments)
        .where("orderId", "==", doc.id)
        .limit(1)
        .get();
      const providerOrderId = paymentDocSnap.docs[0]?.get("providerOrderId") as
        | string
        | undefined;
      if (providerOrderId) {
        try {
          const captured = await options.hasCapturedPayment(providerOrderId);
          if (captured) {
            console.warn(
              JSON.stringify({
                event: "orders.sweep.refused_payment_captured",
                orderId: doc.id,
                providerOrderId,
              }),
            );
            continue;
          }
        } catch (error) {
          // Razorpay unreachable — same conservative stance as the manual
          // /abandon endpoint: do NOT cancel. Try again next sweep.
          console.error(
            JSON.stringify({
              event: "orders.sweep.razorpay_check_failed",
              orderId: doc.id,
              error: String(error),
            }),
          );
          continue;
        }
      }
    }

    const { abandoned } = await abandonPendingOrder(db, doc.id, customerId);
    if (abandoned) count += 1;
  }
  return count;
}

export async function markPaymentFailed(db: Firestore, orderId: string, detail: { providerPaymentId: string | null; rawWebhookPayload: unknown }): Promise<void> {
  const query = db.collection(Collections.payments).where("orderId", "==", orderId).limit(1);
  await db.runTransaction(async (tx) => {
    const snap = (await tx.get(query)).docs[0];
    // A failed attempt never overwrites a capture that already happened.
    if (!snap || (snap.data() as PaymentDoc).status === "captured") return;
    tx.update(snap.ref, { status: "failed", providerPaymentId: detail.providerPaymentId, rawWebhookPayload: detail.rawWebhookPayload ?? null });
  });
}

/**
 * What the sale settles on: the price snapshotted when the buyer's total was fixed. Reading the
 * live price instead let an artist raise it between order and payment and be paid the new figure
 * for money the buyer never sent. Legacy orders (no snapshot) fall back to the live doc.
 */
export function settlementPricingOf(order: Pick<OrderDoc, "artistId" | "artistPricePaise">, live: ArtworkPricingDoc): ArtworkPricingDoc {
  if (order.artistPricePaise === undefined || order.artistId === undefined) return live;
  return { ...live, artistId: order.artistId, artistPricePaise: order.artistPricePaise };
}

/** Order states that mean "this sale already settled". */
const SETTLED: ReadonlySet<OrderDoc["status"]> = new Set(["paid", "confirmed", "packed", "transit", "delivered"]);

/**
 * Why this order can no longer have the piece, or null while it still can.
 * Read inside the settlement transaction, so nobody can take the piece between
 * this answer and the writes that follow it (BH-02).
 */
function conflictReasonFor(
  orderId: string,
  customerId: string,
  latest: ArtworkStatusEventDoc | undefined,
  hold: ArtworkReservationDoc | undefined,
): string | null {
  const status = latest?.status ?? "draft";
  if (status === "sold") return latest?.reason === `order:${orderId}` ? null : "The artwork was sold to another collector before this payment arrived.";
  if (status === "sold_externally") return "The artist sold the artwork elsewhere before this payment arrived.";
  if (status === "with_aggregator") return "The artwork moved to a gallery before this payment arrived.";
  if (status !== "marketplace" && status !== "reserved") return "The artwork is no longer on the marketplace.";
  if (hold && hold.expiresAt.toMillis() > Date.now() && hold.customerId !== customerId) {
    return "Another collector was completing checkout for the artwork.";
  }
  return null;
}

/** What Razorpay charged us, when the caller knows it (only the webhook does). */
function gatewayFeesOf(capture: PaymentCapture): Record<string, number> {
  const fees: Record<string, number> = {};
  // `/verify` passes nothing. Writing undefined would nuke a value the webhook
  // already recorded, so skip the field unless the caller supplied it.
  if (capture.gatewayFeeActualPaise !== undefined && capture.gatewayFeeActualPaise !== null) {
    fees.gatewayFeeActualPaise = capture.gatewayFeeActualPaise;
  }
  if (capture.gatewayFeeGstActualPaise !== undefined && capture.gatewayFeeGstActualPaise !== null) {
    fees.gatewayFeeGstActualPaise = capture.gatewayFeeGstActualPaise;
  }
  return fees;
}

/**
 * The one place an order becomes paid. One transaction checks the piece is
 * still this order's to buy, posts the ledger, marks the order and payment,
 * marks the artwork sold and drops the hold, so verify and the webhook can race
 * and two buyers can pay, and there is still exactly one sale.
 *
 * Idempotent: a second call for a settled order returns the same confirmation
 * and posts nothing. Throws PaymentConflictError, after committing
 * "paid_conflict", when the money has to go back.
 */
export async function markOrderPaid(db: Firestore, orderId: string, capture: PaymentCapture, onSettled?: OnSettled): Promise<PaymentConfirmation> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) throw new CheckoutError(`No order ${orderId}`);
  const order = orderSnap.data() as OrderDoc;

  // The price and rate version were frozen when the buyer's total was fixed, so
  // they can be read outside the transaction.
  const pricingSnap = await db.collection(artworkPricingCol(order.artworkId)).doc("data").get();
  if (!pricingSnap.exists) throw new CheckoutError(`No artwork ${order.artworkId}`);
  const pricing = settlementPricingOf(order, pricingSnap.data() as ArtworkPricingDoc);
  const version = await new FirestoreRateConfigStore(db).getActiveVersion(order.createdAt.toDate());
  if (!version) throw new CheckoutError("Order references a rate_config_version that is no longer resolvable");
  const couponDiscountPaise = order.couponDiscountPaise ?? 0;
  const saleKey = `order:${orderId}`;

  const paymentQuery = db.collection(Collections.payments).where("orderId", "==", orderId).limit(1);
  const artworkRef = db.collection(Collections.artworks).doc(order.artworkId);
  const holdRef = artworkReservationRef(db, order.artworkId);
  const latestStatusQuery = db.collection(artworkStatusEventsCol(order.artworkId)).orderBy("changedAt", "desc").limit(1);

  const outcome = await db.runTransaction(async (tx) => {
    const current = (await tx.get(orderRef)).data() as OrderDoc;
    const paymentSnap = (await tx.get(paymentQuery)).docs[0];
    const payment = paymentSnap?.data() as PaymentDoc | undefined;
    // Money captured twice for one order (two payment sheets, both paid). The
    // first is the one on record; the second has nothing to settle.
    const otherPaymentId =
      payment?.status === "captured" && payment.providerPaymentId && capture.providerPaymentId && payment.providerPaymentId !== capture.providerPaymentId
        ? capture.providerPaymentId
        : null;
    const captured = {
      status: "captured" as const,
      method: capture.method,
      providerPaymentId: capture.providerPaymentId,
      rawWebhookPayload: capture.rawWebhookPayload ?? null,
      ...gatewayFeesOf(capture),
    };
    const conflict = (reason: string, refunded: boolean) => ({
      kind: "conflict" as const,
      otherPaymentId,
      error: new PaymentConflictError({
        orderId,
        providerPaymentId: payment?.providerPaymentId ?? capture.providerPaymentId,
        amountPaise: current.totalPaise,
        reason,
        refunded,
      }),
    });

    if (SETTLED.has(current.status)) {
      // The webhook usually lands after /verify settled: it alone knows the fee.
      const fees = gatewayFeesOf(capture);
      if (paymentSnap && !otherPaymentId && Object.keys(fees).length > 0) tx.update(paymentSnap.ref, fees);
      return { kind: "already" as const, status: current.status, otherPaymentId };
    }
    if (current.status === "paid_conflict") return conflict(current.conflictReason ?? "", Boolean(current.providerRefundId));
    // An admin refunded this order: a replayed capture never brings it back.
    if (current.refundedAt) return conflict("This order was refunded.", true);
    // Both pending and cancelled get here. Cancelled means /abandon ran faster
    // than Razorpay's capture (client incident 14 Nov 2026 pm): the money is
    // real, so the order is revived if the piece is still free, else refunded.
    orderStateMachine.assertTransition(current.status, "paid");

    const latest = (await tx.get(latestStatusQuery)).docs[0]?.data() as ArtworkStatusEventDoc | undefined;
    // Read the artwork so that two settlements for one piece always collide.
    const artworkExists = (await tx.get(artworkRef)).exists;
    const hold = (await tx.get(holdRef)).data() as ArtworkReservationDoc | undefined;

    const reason = conflictReasonFor(orderId, current.customerId, latest, hold);
    if (reason) {
      tx.update(orderRef, {
        status: "paid_conflict",
        conflictReason: reason,
        conflictAt: FieldValue.serverTimestamp(),
        refundStatus: capture.providerPaymentId ? "pending" : "not_required",
        refundReason: null,
      });
      tx.create(db.collection(orderStatusEventsCol(orderId)).doc(), { status: "paid_conflict", changedAt: FieldValue.serverTimestamp() });
      if (paymentSnap) tx.update(paymentSnap.ref, captured);
      return conflict(reason, false);
    }

    // Orders half-settled by the old, non-atomic code already have their sale.
    const salePosted = (await tx.get(db.collection(Collections.artistSales).doc(saleKey))).exists;
    // TDS depends on what the artist has already sold this financial year, so it
    // is decided in the same transaction that posts the ledger entries. This
    // is the last read: everything after it writes.
    const sale = salePosted
      ? null
      : await postArtistSaleInTx(db, tx, {
          artistId: pricing.artistId,
          artistPricePaise: pricing.artistPricePaise,
          channel: "marketplace",
          rates: version.rates,
          saleKey,
          orderId,
          build: (tdsApplies) =>
            marketplaceCheckoutPostings({
              artistId: pricing.artistId,
              artistPricePaise: pricing.artistPricePaise,
              rates: version.rates,
              tdsApplies,
              couponDiscountPaise,
            }),
        });

    tx.update(orderRef, { status: "paid", settledAt: FieldValue.serverTimestamp(), refundReason: null });
    tx.create(db.collection(orderStatusEventsCol(orderId)).doc(), { status: "paid", changedAt: FieldValue.serverTimestamp() });
    if (paymentSnap) tx.update(paymentSnap.ref, captured);
    // A one-of-a-kind original can't be bought twice: it leaves the marketplace
    // in the same commit that takes the money.
    if (latest?.status !== "sold") {
      artworkStateMachine.assertTransition(latest?.status ?? "draft", "sold");
      tx.create(db.collection(artworkStatusEventsCol(order.artworkId)).doc(), {
        status: "sold",
        changedBy: null,
        reason: saleKey,
        changedAt: FieldValue.serverTimestamp(),
      });
      if (artworkExists) {
        tx.update(artworkRef, { "listing.status": "sold", "listing.onMarketplace": false, "listing.updatedAt": FieldValue.serverTimestamp() });
      }
    }
    tx.delete(holdRef);
    return { kind: "settled" as const, transactionId: sale?.transactionId ?? null, revived: current.status === "cancelled", otherPaymentId };
  });

  if (outcome.otherPaymentId) {
    await recordOrphanPayment(db, {
      orderId,
      customerId: order.customerId,
      artworkId: order.artworkId,
      providerOrderId: null,
      providerPaymentId: outcome.otherPaymentId,
      amountPaise: order.totalPaise,
      method: capture.method,
      rawPayload: capture.rawWebhookPayload ?? null,
    });
  }
  if (outcome.kind === "conflict") throw outcome.error;

  const confirmation = await confirmationFor(db, orderId, order, outcome.kind === "settled" ? outcome.transactionId : null);
  if (outcome.kind === "settled") {
    if (outcome.revived) {
      console.warn(JSON.stringify({ event: "orders.paid.revived_from_cancelled", orderId, providerPaymentId: capture.providerPaymentId }));
    }
    // Before the follow-ups below: a retry would find the order settled and stay quiet.
    onSettled?.(confirmation);
  }

  // Title passes on payment (user decision 2026-09-13; plan.md §3.2 said
  // delivery). Both steps are idempotent and also run again for an order still
  // at "paid", which repairs a settlement that died right after its commit.
  if (outcome.kind === "settled" || outcome.status === "paid") {
    await recordSaleTransfer(db, { artworkId: order.artworkId, orderId, buyerId: order.customerId });
    // Rebuild the listing projection, or the piece stays advertised as for-sale
    // on the public marketplace after it has been bought (two sold pieces sat
    // there for 25 hours before this was found).
    await refreshListing(db, order.artworkId, version.rates);
  }

  if (outcome.kind === "settled" && order.couponCode) {
    try {
      const { discountPaise } = await db.runTransaction(async (tx) =>
        redeemCouponTx(db, tx, {
          code: order.couponCode!,
          refId: orderId,
          subtotalPaise: order.displayPricePaise,
          context: { channel: "marketplace", artistId: pricing.artistId, userId: order.customerId },
        }),
      );
      if (discountPaise !== couponDiscountPaise) {
        // Should never happen — createOrder validated and froze the amount.
        // If the admin edited the coupon between order creation and capture,
        // honour the ORIGINAL stamp (the buyer saw that price) and log.
        console.warn(
          JSON.stringify({ event: "coupon.discount_drift", orderId, code: order.couponCode, stamped: couponDiscountPaise, recomputed: discountPaise }),
        );
      }
    } catch (error) {
      // Cap-exceeded, status flipped to paused, or validity window closed
      // between order creation and capture. The customer already paid via
      // Razorpay for the discounted total; refusing here would strand the
      // sale. Honour the stamped discount anyway (so the settlement still makes
      // sense) and flag it, so an admin sees that the coupon's count is short.
      console.error(JSON.stringify({ event: "coupon.redeem.failed", orderId, code: order.couponCode, error: String(error) }));
      const flag: ReconciliationFlagDoc = {
        kind: "coupon_redeem_failed",
        orderId,
        couponCode: order.couponCode,
        discountPaise: couponDiscountPaise,
        error: String(error),
        createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
      };
      // Never fail a settled sale over the note about it.
      await db
        .collection(Collections.reconciliationFlags)
        .doc(`coupon_${orderId}`)
        .set(flag)
        .catch((flagError: unknown) => console.error(JSON.stringify({ event: "reconciliation_flag.write_failed", orderId, error: String(flagError) })));
    }
  }

  return outcome.otherPaymentId ? { ...confirmation, orphanedPaymentId: outcome.otherPaymentId } : confirmation;
}

async function confirmationFor(db: Firestore, orderId: string, order: OrderDoc, transactionId: string | null): Promise<PaymentConfirmation> {
  const [artworkSnap, pricingSnap] = await Promise.all([
    db.collection(Collections.artworks).doc(order.artworkId).get(),
    db.collection(artworkPricingCol(order.artworkId)).doc("data").get(),
  ]);
  const live = pricingSnap.data() as ArtworkPricingDoc | undefined;
  const pricing = live && settlementPricingOf(order, live);
  const rateStore = new FirestoreRateConfigStore(db);
  const version = await rateStore.getActiveVersion(order.createdAt.toDate());
  const artworkTitle = (artworkSnap.data() as { title?: string } | undefined)?.title ?? "your artwork";
  // What was actually paid out is on the sale record. An order paid before
  // sales were recorded has none; it falls back to the artist's price, which
  // the old rules only ever moved by 0.1% TDS.
  const sale = await getArtistSale(db, `order:${orderId}`);
  return {
    transactionId: transactionId ?? `order:${orderId}`,
    orderId,
    customerId: order.customerId,
    artistId: pricing?.artistId ?? "",
    artworkId: order.artworkId,
    artworkTitle,
    totalPaise: order.totalPaise,
    artistNetPaise: sale?.netPaise ?? (pricing && version ? artistSettlementOf(pricing.artistPricePaise, "marketplace", version.rates).net : 0),
  };
}
