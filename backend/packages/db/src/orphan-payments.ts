// Money the gateway captured for an order that was already cancelled by
// the time the webhook arrived. Each row is a reconciliation task for
// admin -- either refund the buyer (via Razorpay dashboard) or, if the
// artwork is still available and the buyer still wants it, reinstate
// the order and ship.
//
// Written from payments.controller's webhook catch path when settle()
// throws because the order status machine refused cancelled -> paid.
// Nobody should have to grep logs to find these.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  Collections,
  type OrphanPaymentDoc,
  type OrphanPaymentStatus,
} from "./collections.ts";
import { DbError } from "./errors.ts";

export class OrphanPaymentError extends DbError {}

export const orphanPaymentStatuses = ["new", "refunded", "reinstated", "ignored"] as const satisfies readonly OrphanPaymentStatus[];

export interface OrphanPaymentView {
  id: string;
  orderId: string;
  customerId: string | null;
  artworkId: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  method: string | null;
  status: OrphanPaymentStatus;
  adminNote: string | null;
  detectedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

/** Idempotent on providerPaymentId -- a webhook retry with the same
 *  capture must not create a second row. Uses tx.create() on a
 *  deterministic doc id derived from the payment id so a concurrent
 *  retry hits ALREADY_EXISTS and is a no-op. */
export async function recordOrphanPayment(
  db: Firestore,
  input: Omit<OrphanPaymentDoc, "status" | "adminNote" | "detectedAt" | "resolvedAt" | "resolvedBy">,
): Promise<{ id: string; created: boolean }> {
  // Deterministic id: prefer the payment id, fall back to orderId+random
  // slug if the webhook arrived without a payment id for some reason.
  const docId = input.providerPaymentId
    ? `pp_${input.providerPaymentId}`
    : `po_${input.orderId}_${Date.now()}`;
  const ref = db.collection(Collections.orphanPayments).doc(docId);
  const payload: OrphanPaymentDoc = {
    ...input,
    status: "new",
    adminNote: null,
    detectedAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    resolvedAt: null,
    resolvedBy: null,
  };
  try {
    await ref.create(payload);
    return { id: docId, created: true };
  } catch (error) {
    // ALREADY_EXISTS (Firestore code 6): we recorded this one already,
    // which is the point -- webhook retries are harmless.
    const code = (error as { code?: number }).code;
    if (code === 6) return { id: docId, created: false };
    throw error;
  }
}

const iso = (t: FirebaseFirestore.Timestamp | null | undefined): string | null =>
  t && typeof t.toDate === "function" ? t.toDate().toISOString() : null;

export async function listOrphanPayments(db: Firestore, limit = 200): Promise<OrphanPaymentView[]> {
  const snap = await db
    .collection(Collections.orphanPayments)
    .orderBy("detectedAt", "desc")
    .limit(limit)
    .get();
  return snap.docs.map((d) => {
    const doc = d.data() as OrphanPaymentDoc;
    return {
      id: d.id,
      orderId: doc.orderId,
      customerId: doc.customerId,
      artworkId: doc.artworkId,
      providerOrderId: doc.providerOrderId,
      providerPaymentId: doc.providerPaymentId,
      amountPaise: doc.amountPaise,
      method: doc.method,
      status: doc.status,
      adminNote: doc.adminNote,
      detectedAt: iso(doc.detectedAt) ?? new Date(0).toISOString(),
      resolvedAt: iso(doc.resolvedAt),
      resolvedBy: doc.resolvedBy,
    } satisfies OrphanPaymentView;
  });
}

export async function setOrphanPaymentStatus(
  db: Firestore,
  id: string,
  status: OrphanPaymentStatus,
  adminId: string,
  adminNote: string | null,
): Promise<void> {
  const ref = db.collection(Collections.orphanPayments).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new OrphanPaymentError(`No orphan payment ${id}`);
  const terminal = status !== "new";
  await ref.update({
    status,
    adminNote: adminNote ?? null,
    resolvedAt: terminal ? FieldValue.serverTimestamp() : null,
    resolvedBy: terminal ? adminId : null,
  });
}
