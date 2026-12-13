// Resale — PARITY scope (seller-list-only), Firestore version. There is no
// buyer checkout for a resale yet, so a listing can be opened and withdrawn
// but not completed (see completeResaleSale).

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { resaleListingStateMachine } from "@galleryzone/domain";
import { postLedgerEntries } from "./ledger-repository.ts";
import { Collections, type LedgerAccountDoc, type LedgerEntryDoc, type ResaleListingDoc } from "./collections.ts";
import { getCurrentOwner } from "./ownership.ts";
import { DbError } from "./errors.ts";
import { getWalletBalance } from "./wallets.ts";

export class ResaleError extends DbError {}

export async function listMyResaleListings(db: Firestore, sellerId: string): Promise<(ResaleListingDoc & { id: string })[]> {
  const snap = await db.collection(Collections.resaleListings).where("sellerId", "==", sellerId).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as ResaleListingDoc) }));
}

export async function createResaleListing(db: Firestore, sellerId: string, artworkId: string, listedPricePaise: number): Promise<{ id: string }> {
  // Nothing used to check the seller owned the piece, so any collector could
  // list somebody else's artwork. Ownership is the provenance record's
  // projection, so ask that.
  const owner = await getCurrentOwner(db, artworkId).catch(() => null);
  if (!owner || owner.userId !== sellerId) {
    throw new ResaleError(`Artwork ${artworkId} is not yours to list`);
  }
  // One live listing per piece, for the same reason an original can only be
  // in one checkout at a time.
  const existing = await db.collection(Collections.resaleListings).where("artworkId", "==", artworkId).where("status", "==", "active").limit(1).get();
  if (!existing.empty) throw new ResaleError(`Artwork ${artworkId} is already listed for resale`);

  const ref = db.collection(Collections.resaleListings).doc();
  const doc: ResaleListingDoc = { sellerId, artworkId, listedPricePaise, status: "active", listedAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp };
  await ref.set(doc);
  return { id: ref.id };
}

async function getOwnedListing(db: Firestore, sellerId: string, listingId: string): Promise<ResaleListingDoc> {
  const snap = await db.collection(Collections.resaleListings).doc(listingId).get();
  if (!snap.exists || (snap.data() as ResaleListingDoc).sellerId !== sellerId) {
    throw new ResaleError(`No resale listing ${listingId} for seller ${sellerId}`);
  }
  return snap.data() as ResaleListingDoc;
}

export async function withdrawResaleListing(db: Firestore, sellerId: string, listingId: string): Promise<void> {
  const listing = await getOwnedListing(db, sellerId, listingId);
  resaleListingStateMachine.assertTransition(listing.status, "withdrawn");
  await db.collection(Collections.resaleListings).doc(listingId).update({ status: "withdrawn" });
}

/**
 * A resale completes only when a buyer's payment has been captured, in the same
 * commit that moves ownership. Nothing takes that payment yet, so nothing
 * completes. This used to let the seller do it, which credited their
 * withdrawable wallet with money nobody had paid (BH-05).
 */
export async function completeResaleSale(db: Firestore, sellerId: string, listingId: string): Promise<never> {
  await getOwnedListing(db, sellerId, listingId); // somebody else's listing is still a 404
  throw new ResaleError("Resale sales can't be completed yet. Your listing stays up.");
}

export interface UnpaidResaleCredit {
  listingId: string;
  sellerId: string;
  amountPaise: number;
  creditedAt: Date | null;
  /** The seller's wallet now. Below amountPaise on an unreversed row means some of it has already left. */
  walletBalancePaise: number;
  reversed: boolean;
}

/**
 * Every wallet credit the old seller-side completion posted. None has a captured
 * payment behind it, because no code ever took one for a resale. Reports only,
 * unless `apply`, which posts the mirror pair once per listing.
 */
export async function reverseUnpaidResaleCredits(db: Firestore, { apply = false }: { apply?: boolean } = {}): Promise<UnpaidResaleCredit[]> {
  const snap = await db.collection(Collections.ledgerEntries).where("reason", "==", "resale_credit").get();
  const rows: UnpaidResaleCredit[] = [];
  for (const doc of snap.docs) {
    const entry = doc.data() as LedgerEntryDoc;
    const listingId = doc.id.split(":")[1]!; // the id is `resale:<listingId>:<leg>`
    const sellerId = ((await db.collection(Collections.ledgerAccounts).doc(entry.accountId).get()).data() as LedgerAccountDoc).ownerId!;
    const amountPaise = -entry.amountPaise;
    const reversalPrefix = `resale-reversal:${listingId}`;
    let reversed = (await db.collection(Collections.ledgerEntries).doc(`${reversalPrefix}:0`).get()).exists;
    if (apply && !reversed) {
      await postLedgerEntries(db, {
        postings: [
          { accountType: "gateway_escrow", amountPaise: -amountPaise, reason: "resale_capture_reversal" },
          { accountType: "customer_wallet", ownerId: sellerId, amountPaise, reason: "resale_credit_reversal" },
        ],
        idempotencyPrefix: reversalPrefix,
      });
      reversed = true;
    }
    const { balancePaise } = await getWalletBalance(db, "customer_wallet", sellerId);
    rows.push({ listingId, sellerId, amountPaise, creditedAt: entry.createdAt?.toDate() ?? null, walletBalancePaise: balancePaise, reversed });
  }
  return rows;
}
