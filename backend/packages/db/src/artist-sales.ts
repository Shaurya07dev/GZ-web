// An artist's sales in the financial year, for §194-O TDS: withheld only once
// the year's sales pass ₹5 lakh (client, 30 Sep 2026), so every sale needs to
// know what came before it.
//
// The decision and the write have to agree, and two sales for one artist can
// land at once (a marketplace order and an aggregator sale). So the year's
// total is read INSIDE the same Firestore transaction that posts the sale's
// ledger entries and creates its ArtistSaleDoc: a second sale that read the
// same total makes the transaction retry, and sees the first one the second
// time. The sale record's id is the sale's idempotency key, so a replayed
// webhook can neither post twice nor count twice.
//
// The total is a query over the artist's sales for the year, not a stored
// counter: nothing to keep in step, and an artist has tens of sales a year.
// The query is two equality filters, which Firestore serves without a
// composite index.

import { FieldValue, Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";
import { financialYearStart, tdsAppliesOnSale, type PricingRates, type Posting } from "@galleryzone/domain";
import { Collections, type ArtistSaleDoc, type LedgerAccountDoc, type LedgerEntryDoc } from "./collections.ts";
import { postLedgerEntriesInTx } from "./ledger-repository.ts";

/** "2026-27" for any moment from 1 April 2026 to 31 March 2027, India time. */
export function financialYearKey(asOf: Date): string {
  const start = new Date(financialYearStart(asOf).getTime() + 330 * 60_000); // back to IST wall clock
  const year = start.getUTCFullYear();
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

const salesInYear = (db: Firestore, artistId: string, fyKey: string) =>
  db.collection(Collections.artistSales).where("artistId", "==", artistId).where("fyKey", "==", fyKey);

/** A refunded sale never happened, as far as the year's total goes. */
const totalOf = (docs: { data(): unknown }[]) =>
  docs.map((d) => d.data() as ArtistSaleDoc).reduce((sum, sale) => sum + (sale.refundedAt ? 0 : sale.artistPricePaise), 0);

/** The artist's sales so far this financial year, for an estimate. Not for deciding a real sale: see postArtistSale. */
export async function artistSalesSoFar(db: Firestore, artistId: string, asOf: Date = new Date()): Promise<number> {
  if (!artistId) return 0;
  return totalOf((await salesInYear(db, artistId, financialYearKey(asOf)).get()).docs);
}

export interface PostArtistSaleInput {
  artistId: string;
  artistPricePaise: number;
  channel: ArtistSaleDoc["channel"];
  rates: PricingRates;
  /** Unique per sale, and the sale record's id: `order:<id>` or `holding:<id>`. */
  saleKey: string;
  orderId?: string;
  holdingId?: string;
  /** The postings for this sale, given whether TDS is withheld from it. */
  build: (tdsApplies: boolean) => Posting[];
  now?: Date;
}

export interface PostedArtistSale {
  transactionId: string;
  tdsApplies: boolean;
  tdsPaise: number;
  /** What the sale credited to the artist's payable. */
  netPaise: number;
}

export function postArtistSale(db: Firestore, input: PostArtistSaleInput): Promise<PostedArtistSale> {
  return db.runTransaction((tx) => postArtistSaleInTx(db, tx, input));
}

/** The same, inside the caller's transaction. Do all of your own reads first: this writes. */
export async function postArtistSaleInTx(db: Firestore, tx: Transaction, input: PostArtistSaleInput): Promise<PostedArtistSale> {
  const now = input.now ?? new Date();
  const fyKey = financialYearKey(now);
  let outcome = { tdsApplies: false, tdsPaise: 0, netPaise: 0 };

  const { transactionId } = await postLedgerEntriesInTx(db, tx, {
    postings: async () => {
      const soFar = totalOf((await tx.get(salesInYear(db, input.artistId, fyKey))).docs);
      const tdsApplies = tdsAppliesOnSale(soFar, input.artistPricePaise, input.rates);
      const postings = input.build(tdsApplies);
      // Read back from what is being posted, so the record can't drift from the ledger.
      const amountOf = (accountType: Posting["accountType"], ownerId?: string) =>
        -(postings.find((p) => p.accountType === accountType && p.ownerId === ownerId)?.amountPaise ?? 0);
      outcome = { tdsApplies, tdsPaise: amountOf("tds_payable"), netPaise: amountOf("artist_payable", input.artistId) };
      return postings;
    },
    idempotencyPrefix: input.saleKey,
    ...(input.orderId ? { relatedOrderId: input.orderId } : {}),
    ...(input.holdingId ? { relatedHoldingId: input.holdingId } : {}),
    alsoInTransaction: (tx) => {
      const doc: ArtistSaleDoc = {
        artistId: input.artistId,
        fyKey,
        channel: input.channel,
        artistPricePaise: input.artistPricePaise,
        tdsPaise: outcome.tdsPaise,
        netPaise: outcome.netPaise,
        orderId: input.orderId ?? null,
        holdingId: input.holdingId ?? null,
        soldAt: Timestamp.fromDate(now),
      };
      tx.create(db.collection(Collections.artistSales).doc(input.saleKey), doc);
      tx.set(
        db.collection(Collections.publicProfiles).doc(input.artistId),
        { tier3FirstSale: true },
        { merge: true },
      );
    },
  });

  return { transactionId, ...outcome };
}

/**
 * Undoes a refunded order's sale inside the caller's transaction: the mirror of every entry it posted
 * (artist, platform, GST, TDS, escrow), and the sale stops counting toward the year's TDS total.
 * Do all of your own reads first: this writes. A sale that posted nothing is left alone.
 */
export async function reverseOrderSaleInTx(db: Firestore, tx: Transaction, orderId: string): Promise<void> {
  const saleKey = `order:${orderId}`;
  const saleRef = db.collection(Collections.artistSales).doc(saleKey);
  const sale = await tx.get(saleRef);

  await postLedgerEntriesInTx(db, tx, {
    postings: async () => {
      const posted = (await tx.get(db.collection(Collections.ledgerEntries).where("relatedOrderId", "==", orderId))).docs
        .map((d) => d.data() as LedgerEntryDoc)
        .filter((entry) => entry.idempotencyKey.startsWith(`${saleKey}:`));
      return Promise.all(
        posted.map(async (entry) => {
          const account = (await tx.get(db.collection(Collections.ledgerAccounts).doc(entry.accountId))).data() as LedgerAccountDoc;
          return {
            accountType: account.type as Posting["accountType"],
            ...(account.ownerId ? { ownerId: account.ownerId } : {}),
            amountPaise: -entry.amountPaise,
            reason: `${entry.reason}_reversal`,
          };
        }),
      );
    },
    idempotencyPrefix: `refund:${saleKey}`,
    relatedOrderId: orderId,
    alsoInTransaction: (tx) => {
      if (sale.exists) tx.update(saleRef, { refundedAt: FieldValue.serverTimestamp() });
    },
  });
}

/** The recorded outcome of a sale, or null for one made before sales were recorded. */
export async function getArtistSale(db: Firestore, saleKey: string): Promise<ArtistSaleDoc | null> {
  const snap = await db.collection(Collections.artistSales).doc(saleKey).get();
  return snap.exists ? (snap.data() as ArtistSaleDoc) : null;
}

/** Every recorded sale by this artist, keyed by order id, for the artist's order list. */
export async function artistSalesByOrder(db: Firestore, artistId: string): Promise<Map<string, ArtistSaleDoc>> {
  const snap = await db.collection(Collections.artistSales).where("artistId", "==", artistId).get();
  const byOrder = new Map<string, ArtistSaleDoc>();
  for (const d of snap.docs) {
    const sale = d.data() as ArtistSaleDoc;
    // A refunded sale paid the artist nothing.
    if (sale.orderId) byOrder.set(sale.orderId, sale.refundedAt ? { ...sale, netPaise: 0 } : sale);
  }
  return byOrder;
}
