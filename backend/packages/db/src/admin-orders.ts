// Admin order detail + fulfillment status transitions — Firestore version.

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { orderStateMachine, type OrderStatus } from "@galleryzone/domain";
import { Collections, orderStatusEventsCol, type AddressDoc, type ArtworkDoc, type OrderDoc, type ReconciliationFlagDoc } from "./collections.ts";
import { decorate, type OrderView } from "./order-listings.ts";
import { assertNfcDispatchAllowed } from "./nfc.ts";
import { DbError, isContentionError } from "./errors.ts";

export class AdminOrderError extends DbError {}

/**
 * An order as the admin queue sees it: the tag state of the piece, so a dispatch that the
 * NFC gate would stop shows a red "Unlocked" chip before anyone clicks Advance (§5.3).
 */
export interface AdminOrderView extends OrderView {
  nfc: { linked: boolean; locked: boolean; gateOverridden: boolean };
}

async function withNfc(db: Firestore, views: OrderView[]): Promise<AdminOrderView[]> {
  const ids = [...new Set(views.map((v) => v.artworkId))];
  const snaps = ids.length ? await db.getAll(...ids.map((id) => db.collection(Collections.artworks).doc(id))) : [];
  const byId = new Map(snaps.map((s) => [s.id, s.data() as ArtworkDoc | undefined]));
  return views.map((v) => {
    const a = byId.get(v.artworkId);
    return { ...v, nfc: { linked: Boolean(a?.nfcLinkedAt), locked: Boolean(a?.nfcLockedAt), gateOverridden: Boolean(a?.nfcShipmentGateOverrideAt) } };
  });
}

/** Admin orders list. `limit` defaults to a sane page size — audit 9.5
 *  flagged unbounded reads as a perf risk once order volume scales.
 *  Callers that genuinely need every row (exports) can pass
 *  `limit: Infinity` explicitly. */
export async function listOrdersAdmin(
  db: Firestore,
  opts: { limit?: number } = {},
): Promise<AdminOrderView[]> {
  const limit = opts.limit ?? 100;
  let query: FirebaseFirestore.Query = db.collection(Collections.orders).orderBy("createdAt", "desc");
  if (Number.isFinite(limit)) query = query.limit(limit);
  const snap = await query.get();
  // decorate() strips artist-only fields for the buyer view (issue #83); admin
  // needs them for ledger + settlement work, so add them back here with the
  // original doc as source of truth. Conditional spread keeps the field types
  // narrow on legacy orders where artistId/artistPricePaise is absent.
  return withNfc(
    db,
    await Promise.all(
      snap.docs.map(async (d) => {
        const order = d.data() as OrderDoc;
        return {
          ...(await decorate(db, d.id, order)),
          ...(order.artistId !== undefined ? { artistId: order.artistId } : {}),
          ...(order.artistPricePaise !== undefined ? { artistPricePaise: order.artistPricePaise } : {}),
        };
      }),
    ),
  );
}

export async function getOrderAdmin(db: Firestore, orderId: string): Promise<AdminOrderView | null> {
  const snap = await db.collection(Collections.orders).doc(orderId).get();
  if (!snap.exists) return null;
  const order = snap.data() as OrderDoc;
  // decorate() leaves the label + artist price out of the shared view; an
  // admin may need to print the label and sees the artist's own price for
  // reconciliation. Add them back from the order doc. Issue #83.
  const [view] = await withNfc(db, [
    {
      ...(await decorate(db, snap.id, order)),
      shiprocketLabelUrl: order.shiprocketLabelUrl ?? null,
      ...(order.artistId !== undefined ? { artistId: order.artistId } : {}),
      ...(order.artistPricePaise !== undefined ? { artistPricePaise: order.artistPricePaise } : {}),
    },
  ]);
  return view ?? null;
}

export async function getAddressAdmin(db: Firestore, addressId: string): Promise<(AddressDoc & { id: string }) | null> {
  const snap = await db.collection(Collections.addresses).doc(addressId).get();
  return snap.exists ? { id: snap.id, ...(snap.data() as AddressDoc) } : null;
}

export interface PaymentConflictRow {
  orderId: string;
  customerId: string;
  artworkId: string;
  totalPaise: number;
  reason: string | null;
  /** See OrderDoc.refundStatus. Anything but "processed" or "not_required" may still need a person. */
  refundStatus: string | null;
  providerRefundId: string | null;
  providerPaymentId: string | null;
  detectedAt: string | null;
}

/** Payments captured for a piece the order could no longer have (BH-02), newest first. */
export async function listPaymentConflicts(db: Firestore): Promise<PaymentConflictRow[]> {
  // Sorted here: conflicts are rare, and a status filter plus an order-by would need a composite index.
  const snap = await db.collection(Collections.orders).where("status", "==", "paid_conflict").get();
  const rows = await Promise.all(
    snap.docs.map(async (d) => {
      const order = d.data() as OrderDoc;
      const payment = await db.collection(Collections.payments).where("orderId", "==", d.id).limit(1).get();
      return {
        orderId: d.id,
        customerId: order.customerId,
        artworkId: order.artworkId,
        totalPaise: order.totalPaise,
        reason: order.conflictReason ?? null,
        refundStatus: order.refundStatus ?? null,
        providerRefundId: order.providerRefundId ?? null,
        providerPaymentId: (payment.docs[0]?.get("providerPaymentId") as string | null | undefined) ?? null,
        detectedAt: order.conflictAt?.toDate().toISOString() ?? null,
      };
    }),
  );
  return rows.sort((a, b) => (b.detectedAt ?? "").localeCompare(a.detectedAt ?? ""));
}

export type ReconciliationFlagRow = Omit<ReconciliationFlagDoc, "createdAt"> & { id: string; createdAt: string | null };

/** Sales whose follow-up bookkeeping failed (BH-19), newest first. */
export async function listReconciliationFlags(db: Firestore): Promise<ReconciliationFlagRow[]> {
  const snap = await db.collection(Collections.reconciliationFlags).orderBy("createdAt", "desc").limit(200).get();
  return snap.docs.map((d) => {
    const flag = d.data() as ReconciliationFlagDoc;
    return { ...flag, id: d.id, createdAt: flag.createdAt?.toDate().toISOString() ?? null };
  });
}

/**
 * Advances real order fulfillment — confirmed→packed→transit→delivered, or cancelled from an early state.
 * `changed` is false when the order was already there (a repeat click, or the second of two admins):
 * no event was written, and nobody should be mailed.
 */
export async function advanceOrderStatus(db: Firestore, orderId: string, to: OrderStatus): Promise<{ changed: boolean }> {
  const ref = db.collection(Collections.orders).doc(orderId);
  // Only a verified payment (markOrderPaid) may set "paid": it posts the ledger and moves title.
  // Setting it here would mark an unpaid order paid and leave the artist never credited.
  if (to === "paid") throw new AdminOrderError("An order is marked paid only by its payment, never by hand");
  // Likewise "paid_conflict": only settlement knows there is money to give back.
  if (to === "paid_conflict") throw new AdminOrderError("A payment conflict is recorded only by the payment itself");

  // Transit is the point of no return: once the courier has the piece nobody can lock the
  // chip any more, whereas packing still happens at the artist's (NFC_IMPLEMENTATION.md §5.1).
  // Checked before the transaction: it may write an audit row, which a retry would repeat.
  if (to === "transit") {
    const order = (await ref.get()).data() as OrderDoc | undefined;
    if (order && order.status !== to) {
      orderStateMachine.assertTransition(order.status, to);
      await assertNfcDispatchAllowed(db, order.artworkId, { channel: "marketplace", refId: orderId });
    }
  }

  return db
    .runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new AdminOrderError(`No order ${orderId}`);
      const order = snap.data() as OrderDoc;
      // Idempotent — a repeated "Mark delivered" click on the admin panel
      // used to write a second status-history row + fire a second email.
      // Audit 2.3, 28 Nov 2026.
      if (order.status === to) return { changed: false };
      // Cancelling an order the buyer has paid for is a refund: only the Refund
      // action sends the money back and reverses the sale. Done here it would
      // keep the buyer's money and the artist's credit, and Refund would then
      // refuse the cancelled order.
      if (to === "cancelled" && order.status !== "pending") {
        throw new AdminOrderError("A paid order is cancelled by refunding it. Use Refund instead.");
      }
      orderStateMachine.assertTransition(order.status, to);
      tx.update(ref, { status: to });
      tx.set(db.collection(orderStatusEventsCol(orderId)).doc(), { status: to, changedAt: FieldValue.serverTimestamp() });
      return { changed: true };
    })
    .catch((error: unknown) => {
      if (isContentionError(error)) throw new AdminOrderError("This order is already being updated. Please reload and try again.");
      throw error;
    });
}
