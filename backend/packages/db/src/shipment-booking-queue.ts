// Fire-and-forget Shiprocket bookings fail silently today — if
// Shiprocket is down when an aggregator finalises a reservation,
// `bookInboundShipment(...).catch(logger)` runs and the holding
// exists but no courier is ever called. Nothing picks it back up.
//
// This queue persists the retry intent. On booking failure, write a
// doc here. A sweep (holding-expiry.ts tick, which already runs every
// 15 min) walks the queue, retries each entry, marks it done or
// bumps attempt count. Give up after 24h of failures — admin is
// paged via log at that point. Audit 6.1, 28 Nov 2026.

import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { Collections, type OrderDoc } from "./collections.ts";
import { courierBooked } from "./fulfilment.ts";

export type ShipmentBookingKind = "inbound" | "return" | "outbound_order" | "outbound_sale";

export interface ShipmentBookingQueueDoc {
  kind: ShipmentBookingKind;
  /** The id of the holding / order / sale this booking is for. Doc id
   *  is `${kind}:${subjectId}` so a retry of the same booking can't
   *  create a dupe queue entry. */
  subjectId: string;
  attempts: number;
  lastAttemptAt: FirebaseFirestore.Timestamp;
  lastError: string;
  createdAt: FirebaseFirestore.Timestamp;
  /** Doc expires (and is skipped by the sweep) after 24h — if we
   *  haven't succeeded by then, this is a human problem. */
  giveUpAt: FirebaseFirestore.Timestamp;
  /** The order has been flagged for an admin, so later sweeps leave it. */
  flagged?: boolean;
}

const QUEUE_COLLECTION = "shipmentBookingQueue";
const GIVE_UP_MS = 24 * 60 * 60 * 1000;

function docIdFor(kind: ShipmentBookingKind, subjectId: string): string {
  return `${kind}:${subjectId}`;
}

/** Add a pending booking to the queue. Idempotent — if a doc for the
 *  same (kind, subjectId) exists, bump its attempts and lastError
 *  rather than overwriting the createdAt. */
export async function enqueueShipmentBooking(
  db: Firestore,
  input: { kind: ShipmentBookingKind; subjectId: string; error: string },
): Promise<void> {
  const ref = db.collection(QUEUE_COLLECTION).doc(docIdFor(input.kind, input.subjectId));
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const existing = snap.data() as ShipmentBookingQueueDoc;
      tx.update(ref, {
        attempts: existing.attempts + 1,
        lastAttemptAt: FieldValue.serverTimestamp(),
        lastError: input.error.slice(0, 500),
      });
    } else {
      const now = Date.now();
      tx.set(ref, {
        kind: input.kind,
        subjectId: input.subjectId,
        attempts: 1,
        lastAttemptAt: FieldValue.serverTimestamp(),
        lastError: input.error.slice(0, 500),
        createdAt: FieldValue.serverTimestamp(),
        giveUpAt: Timestamp.fromMillis(now + GIVE_UP_MS),
      });
    }
  });
}

/** Pull the queue of bookings that need another try. Skips entries
 *  whose giveUpAt has passed, and flags a marketplace order among them
 *  `bookingFailed` for an admin (BH-13). */
export async function pickDueShipmentBookings(
  db: Firestore,
  now: Date = new Date(),
): Promise<Array<{ id: string; doc: ShipmentBookingQueueDoc }>> {
  const snap = await db.collection(QUEUE_COLLECTION).get();
  const due: Array<{ id: string; doc: ShipmentBookingQueueDoc }> = [];
  for (const d of snap.docs) {
    const doc = d.data() as ShipmentBookingQueueDoc;
    if (doc.giveUpAt.toMillis() < now.getTime()) {
      if (doc.kind === "outbound_order" && !doc.flagged) await giveUpOnOrder(db, d.ref, doc.subjectId);
      continue;
    }
    due.push({ id: d.id, doc });
  }
  return due;
}

/** Flags the order if it still needs a courier; otherwise drops the entry. */
async function giveUpOnOrder(db: Firestore, queueRef: FirebaseFirestore.DocumentReference, orderId: string): Promise<void> {
  const orderRef = db.collection(Collections.orders).doc(orderId);
  await db.runTransaction(async (tx) => {
    const order = (await tx.get(orderRef)).data() as OrderDoc | undefined;
    if (order?.status !== "packed" || courierBooked(order)) {
      tx.delete(queueRef);
      return;
    }
    tx.update(orderRef, { bookingFailed: true });
    tx.update(queueRef, { flagged: true });
  });
}

/** Called by the sweep after a retry succeeds. Deletes the queue entry. */
export async function completeShipmentBooking(
  db: Firestore,
  kind: ShipmentBookingKind,
  subjectId: string,
): Promise<void> {
  await db.collection(QUEUE_COLLECTION).doc(docIdFor(kind, subjectId)).delete();
}

/** Admin visibility: everything the sweep is currently retrying OR has
 *  given up on in the last 24h. */
export async function listShipmentBookingQueue(
  db: Firestore,
): Promise<Array<{ id: string; doc: ShipmentBookingQueueDoc }>> {
  const snap = await db.collection(QUEUE_COLLECTION).get();
  return snap.docs.map((d) => ({
    id: d.id,
    doc: d.data() as ShipmentBookingQueueDoc,
  }));
}
