// Order listing reads — Firestore version.

import type { Firestore } from "firebase-admin/firestore";
import { artistSalesByOrder } from "./artist-sales.ts";
import { Collections, artworkPricingCol, orderStatusEventsCol, type ArtworkDoc, type ArtworkPricingDoc, type OrderDoc, type OrderStatusEventDoc, type PaymentDoc } from "./collections.ts";

export interface OrderView extends OrderDoc {
  id: string;
  /** What was bought — enough for a row/card without a second read. */
  artwork: { title: string; artistName: string; artistId: string; thumbnailUrl: string | null; productCode: string } | null;
  /** Latest capture attempt, if any — never the gateway's raw payload. */
  payment: { method: string | null; providerPaymentId: string | null; status: string } | null;
  statusHistory: { status: string; changedAt: string }[];
}

/**
 * "paid_conflict" (payment returned, BH-02) reads as "cancelled" to clients: the
 * released app throws on a status it does not know. The refund fields travel
 * with the order, and admins list conflicts at /v1/admin/orders/conflicts.
 */
const forClients = <S extends string>(status: S) => (status === "paid_conflict" ? "cancelled" : status);

export async function decorate(db: Firestore, id: string, order: OrderDoc): Promise<OrderView> {
  const [paySnap, eventsSnap, artworkSnap] = await Promise.all([
    db.collection(Collections.payments).where("orderId", "==", id).limit(1).get(),
    db.collection(orderStatusEventsCol(id)).orderBy("changedAt", "asc").get(),
    db.collection(Collections.artworks).doc(order.artworkId).get(),
  ]);
  const pay = paySnap.docs[0]?.data() as PaymentDoc | undefined;
  const artwork = artworkSnap.data() as ArtworkDoc | undefined;
  // The label and packing photos show the artist's address, so they are not
  // part of the shared view; listArtistOrders adds them back for the artist.
  //
  // `artistPricePaise` + `artistId` are the artist's own price and identity --
  // meant to stay private. Spreading the whole order into the buyer view
  // leaked them to anyone fetching /v1/orders or an order detail: comparing
  // artistPricePaise with displayPricePaise shows the platform's margin on
  // every piece. Strip them here; listArtistOrders adds them back for the
  // artist / admin (issue #83, 13 Dec 2026). Companion price-leak guard for
  // artworks: `check:price-leak`.
  const { packing: _packing, shiprocketLabelUrl: _label, artistPricePaise: _artistPrice, artistId: _artistId, ...view } = {
    id,
    ...order,
    status: forClients(order.status),
    artwork: artwork
      ? {
          title: artwork.title,
          artistName: artwork.listing?.artistName ?? "",
          artistId: artwork.artistId,
          thumbnailUrl: artwork.listing?.coverThumbnailUrl ?? artwork.listing?.coverImageUrl ?? null,
          productCode: artwork.productCode,
        }
      : null,
    payment: pay ? { method: pay.method, providerPaymentId: pay.providerPaymentId, status: pay.status } : null,
    // Raw courier scans share the collection but aren't timeline steps.
    statusHistory: eventsSnap.docs.map((d) => d.data() as OrderStatusEventDoc).filter((e) => !e.courierEvent).map((e) => {
      return { status: forClients(e.status), changedAt: e.changedAt?.toDate().toISOString() ?? new Date(0).toISOString() };
    }),
  };
  return view;
}

export async function listCustomerOrders(db: Firestore, customerId: string): Promise<OrderView[]> {
  // NOTE: the stale-pending sweep used to live here but has moved to the
  // controller (14 Nov 2026 pm). The sweep needs to double-check with
  // Razorpay that no payment was actually captured before abandoning —
  // that cross-check requires the Razorpay client which is NestJS-level
  // plumbing, and this file is the pure DB layer. Controller runs the
  // sweep before calling this; what we return is already post-sweep.
  const snap = await db.collection(Collections.orders).where("customerId", "==", customerId).orderBy("createdAt", "desc").get();
  const all = await Promise.all(snap.docs.map((d) => decorate(db, d.id, d.data() as OrderDoc)));
  // Hide pending orders entirely — they belong in the checkout flow, not the
  // orders history. A buyer who abandoned payment will find the artwork back
  // in their cart; the invisible pending doc either completes next time or
  // the sweep above abandons it.
  return all.filter((o) => o.status !== "pending");
}

/** Orders for artworks this artist made, newest first. */
export async function listArtistOrders(db: Firestore, artistId: string): Promise<(OrderView & { artistNetPaise: number })[]> {
  const artworksSnap = await db.collection(Collections.artworks).where("artistId", "==", artistId).select().get();
  const ids = artworksSnap.docs.map((d) => d.id);
  if (!ids.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
  const snaps = await Promise.all(chunks.map((chunk) => db.collection(Collections.orders).where("artworkId", "in", chunk).get()));
  const sales = await artistSalesByOrder(db, artistId);
  const rows = await Promise.all(
    snaps.flatMap((s) => s.docs).map(async (d) => {
      const order = d.data() as OrderDoc;
      const pricingSnap = await db.collection(artworkPricingCol(order.artworkId)).doc("data").get();
      const pricing = pricingSnap.data() as ArtworkPricingDoc | undefined;
      const view = await decorate(db, d.id, order);
      // What the sale actually paid out (less any TDS). An order from before
      // sales were recorded has no record: the artist's price, which the old
      // rules only ever moved by 0.1%.
      return {
        ...view,
        packing: order.packing ?? null,
        shiprocketLabelUrl: order.shiprocketLabelUrl ?? null,
        // Re-added here: stripped in decorate() to stop buyers reading them,
        // but the artist's own order view legitimately needs both. Both are
        // optional on OrderDoc (legacy pre-30-Oct-2026 orders predate the
        // columns); conditional spread keeps the field types narrow. Issue #83.
        ...(order.artistId !== undefined ? { artistId: order.artistId } : {}),
        ...(order.artistPricePaise !== undefined ? { artistPricePaise: order.artistPricePaise } : {}),
        artistNetPaise: sales.get(d.id)?.netPaise ?? pricing?.artistPricePaise ?? 0,
      };
    }),
  );
  return rows.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
}

export async function getOrder(db: Firestore, orderId: string): Promise<OrderView | null> {
  const snap = await db.collection(Collections.orders).doc(orderId).get();
  return snap.exists ? decorate(db, snap.id, snap.data() as OrderDoc) : null;
}

