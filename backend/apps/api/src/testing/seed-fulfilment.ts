// A marketplace order as the courier steps find it. Load it with `await import`
// after GCLOUD_PROJECT is set, like the harness it wraps.

import type { Firestore } from "firebase-admin/firestore";
import { seedArtist, seedArtwork, seedPendingOrder, seedUser } from "@galleryzone/db/src/testing/emulator.ts";

export interface SeededOrder {
  orderId: string;
  artworkId: string;
  artistId: string;
  buyerId: string;
}

/**
 * A paid order (override with `order`) for a piece with a locked NFC tag, from
 * an artist who has a pickup address and a phone.
 */
export async function seedMarketplaceOrder(db: Firestore, order: Record<string, unknown> = {}): Promise<SeededOrder> {
  const artist = await seedArtist(db);
  await db.collection(`users/${artist.uid}/profile`).doc("data").set({ pickupLine1: "1 Studio Road", pickupCity: "Mumbai", pickupState: "Maharashtra", pickupPincode: "400001" });
  const buyer = await seedUser(db);
  const { artworkId } = await seedArtwork(db, { artistId: artist.uid, status: "sold" });
  await db.collection("artworks").doc(artworkId).update({ nfcLinkedAt: new Date(), nfcLockedAt: new Date() });
  const { orderId } = await seedPendingOrder(db, { customerId: buyer.uid, artworkId, addressId: buyer.addressId });
  await db.collection("orders").doc(orderId).update({ status: "paid", ...order });
  return { orderId, artworkId, artistId: artist.uid, buyerId: buyer.uid };
}
