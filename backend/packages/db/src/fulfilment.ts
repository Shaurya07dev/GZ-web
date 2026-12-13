// The artist's two steps between a paid marketplace order and the courier
// (BH-12): Confirm (paid -> confirmed) and Ready to ship (confirmed -> packed).
// The courier is booked only after the second.

import { FieldValue, Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";
import { orderStateMachine, type OrderStatus } from "@galleryzone/domain";
import { Collections, orderStatusEventsCol, type ArtworkDoc, type OrderDoc, type OrderPacking } from "./collections.ts";
import { DbError } from "./errors.ts";

export class FulfilmentError extends DbError {}

/** How long a booking or refund holds an order. Longer than one takes, short enough after a crash. */
export const COURIER_CLAIM_MS = 5 * 60_000;

/** The 10 digits a courier can call, or null for a missing or placeholder number. */
export function courierPhone(phone: string | null | undefined): string | null {
  return /^(?:\+?91)?([6-9]\d{9})$/.exec((phone ?? "").replace(/[\s-]/g, ""))?.[1] ?? null;
}

/** ShipRocket, or an admin, has something on record for this order. */
export function hasShipment(order: Pick<OrderDoc, "shiprocketOrderId" | "shiprocketTrackingId">): boolean {
  return Boolean(order.shiprocketOrderId || order.shiprocketTrackingId);
}

/** A courier is coming (or came). */
export function courierBooked(order: Pick<OrderDoc, "shiprocketOrderId" | "shiprocketTrackingId" | "courierPending">): boolean {
  return hasShipment(order) && !order.courierPending;
}

/**
 * Why the order can't be refunded here, or null when it can. A parcel the courier
 * has had needs return (RTO) handling, which waits on the client's policy (N17).
 */
export function refundRefusal(order: Pick<OrderDoc, "status" | "shiprocketStage" | "fulfilmentException">): "collected" | "not_refundable" | null {
  if (order.status === "transit" || order.status === "delivered") return "collected";
  if (order.status !== "paid" && order.status !== "confirmed" && order.status !== "packed") return "not_refundable";
  if (order.shiprocketStage && order.shiprocketStage !== "pickup") return "collected";
  const sinceCollection = ["rto", "rto_delivered", "lost", "damaged"];
  return sinceCollection.includes(order.fulfilmentException ?? "") ? "collected" : null;
}

/**
 * Holds the order while its courier is called off and the money goes back, so no
 * booking (Ready to ship, the sweep, an admin) or second refund can start.
 */
export async function claimForRefund(db: Firestore, orderId: string): Promise<OrderDoc> {
  const ref = db.collection(Collections.orders).doc(orderId);
  return db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as OrderDoc | undefined;
    if (!order) throw new FulfilmentError(`No order ${orderId}`);
    if (refundRefusal(order)) throw new FulfilmentError("This order can no longer be refunded here");
    if ((order.bookingClaimedUntil?.toMillis() ?? 0) > Date.now()) throw new FulfilmentError("A courier booking or refund is running for this order; try again in a few minutes");
    tx.update(ref, { bookingClaimedUntil: Timestamp.fromMillis(Date.now() + COURIER_CLAIM_MS) });
    return order;
  });
}

export async function releaseRefundClaim(db: Firestore, orderId: string): Promise<void> {
  await db.collection(Collections.orders).doc(orderId).update({ bookingClaimedUntil: null });
}

/** No courier is coming any more, and nothing books this order again. */
export async function recordShipmentCancelled(db: Firestore, orderId: string): Promise<void> {
  await db.collection(Collections.orders).doc(orderId).update({
    shiprocketCancelledAt: FieldValue.serverTimestamp(),
    courierPending: true,
    bookingFailed: false,
  });
}

export interface ArtistOrder {
  order: OrderDoc;
  artwork: ArtworkDoc;
}

/** The order, only for the artist who made its piece. "No order" reads as 404, so ids can't be probed. */
export async function getArtistOrder(db: Firestore, orderId: string, artistId: string, tx?: Transaction): Promise<ArtistOrder> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  const order = (await (tx ? tx.get(orderRef) : orderRef.get())).data() as OrderDoc | undefined;
  if (!order) throw new FulfilmentError(`No order ${orderId}`);
  const artworkRef = db.collection(Collections.artworks).doc(order.artworkId);
  const artwork = (await (tx ? tx.get(artworkRef) : artworkRef.get())).data() as ArtworkDoc | undefined;
  if (!artwork || artwork.artistId !== artistId) throw new FulfilmentError(`No order ${orderId}`);
  return { order, artwork };
}

function moveTo(db: Firestore, tx: Transaction, orderId: string, status: OrderStatus, patch: Partial<OrderDoc> = {}): void {
  tx.update(db.collection(Collections.orders).doc(orderId), { ...patch, status });
  tx.set(db.collection(orderStatusEventsCol(orderId)).doc(), { status, changedAt: FieldValue.serverTimestamp() });
}

/** paid -> confirmed. Confirming twice changes nothing. */
export async function confirmOrder(db: Firestore, orderId: string, artistId: string): Promise<ArtistOrder & { changed: boolean }> {
  return db.runTransaction(async (tx) => {
    const found = await getArtistOrder(db, orderId, artistId, tx);
    if (found.order.status === "confirmed") return { ...found, changed: false };
    orderStateMachine.assertTransition(found.order.status, "confirmed");
    moveTo(db, tx, orderId, "confirmed");
    return { ...found, changed: true };
  });
}

/**
 * confirmed -> packed, with the parcel's measurements. Sent again for a packed
 * order, it corrects the measurements while no courier is booked, and after
 * that changes nothing.
 */
export async function markOrderPacked(db: Firestore, orderId: string, artistId: string, packing: OrderPacking): Promise<ArtistOrder & { changed: boolean }> {
  return db.runTransaction(async (tx) => {
    const found = await getArtistOrder(db, orderId, artistId, tx);
    if (found.order.status === "packed") {
      if (!hasShipment(found.order)) tx.update(db.collection(Collections.orders).doc(orderId), { packing });
      return { ...found, changed: false };
    }
    orderStateMachine.assertTransition(found.order.status, "packed");
    moveTo(db, tx, orderId, "packed", { packing });
    return { ...found, changed: true };
  });
}

/**
 * An admin booked the courier outside the API and enters its AWB (BH-13). Only
 * for a packed order with no courier coming, and not while a booking is running.
 */
export async function recordManualBooking(db: Firestore, orderId: string, input: { awb: string; carrier: string }): Promise<void> {
  const ref = db.collection(Collections.orders).doc(orderId);
  await db.runTransaction(async (tx) => {
    const order = (await tx.get(ref)).data() as OrderDoc | undefined;
    if (!order) throw new FulfilmentError(`No order ${orderId}`);
    if (order.status !== "packed") throw new FulfilmentError(`Only a packed order can be booked; this one is "${order.status}"`);
    if (order.shiprocketTrackingId && !order.courierPending) throw new FulfilmentError(`This order already has AWB ${order.shiprocketTrackingId}`);
    if ((order.bookingClaimedUntil?.toMillis() ?? 0) > Date.now()) throw new FulfilmentError("A booking is running for this order; try again in a few minutes");
    tx.update(ref, {
      shiprocketTrackingId: input.awb,
      shiprocketCarrier: input.carrier,
      shiprocketStage: "pickup",
      shiprocketTrackedAt: FieldValue.serverTimestamp(),
      courierPending: false,
      bookingFailed: false,
      courierBookedByHand: true,
      shiprocketCancelledAt: null,
    });
  });
}
