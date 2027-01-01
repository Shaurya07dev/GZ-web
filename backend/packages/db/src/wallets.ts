// Wallet balance reads — Firestore version. Same sign-flip convention as
// withdrawals.ts's currentBalance() (kept as a separate, tiny
// implementation here rather than importing that one, since this module
// intentionally has no other dependency on withdrawals.ts).

import type { Firestore, Query, Transaction } from "firebase-admin/firestore";
import {
  Collections,
  userProfileCol,
  type LedgerAccountDoc,
  type LedgerEntryDoc,
  type ProfileDoc,
  type UserDoc,
  type UserRole,
  type WithdrawalRequestDoc,
} from "./collections.ts";

export type WalletAccountType =
  | "artist_payable"
  | "aggregator_payable"
  | "aggregator_held"
  | "customer_wallet"
  | "oeuvre_artist_payable";

export interface WalletBalance {
  accountType: WalletAccountType;
  balancePaise: number;
}

/** Pass `tx` to read inside a transaction, so a decision made on the balance and the write that follows see the same money. */
export async function getWalletBalance(db: Firestore, accountType: WalletAccountType, ownerId: string, tx?: Transaction): Promise<WalletBalance> {
  const read = (query: Query) => (tx ? tx.get(query) : query.get());
  const accountSnap = await read(db.collection(Collections.ledgerAccounts).where("type", "==", accountType).where("ownerId", "==", ownerId).limit(1));
  if (accountSnap.empty) return { accountType, balancePaise: 0 };
  const accountId = accountSnap.docs[0]!.id;

  const entriesSnap = await read(db.collection(Collections.ledgerEntries).where("accountId", "==", accountId));
  const sum = entriesSnap.docs.reduce((total, doc) => total + (doc.data() as LedgerEntryDoc).amountPaise, 0);
  return { accountType, balancePaise: -sum || 0 };
}

export interface WalletTransaction {
  id: string;
  amountPaise: number;
  reason: string;
  /** The reservation this entry belongs to, when it does. */
  relatedHoldingId: string | null;
  createdAt: Date;
}

/**
 * Every user with a positive balance on the given payable account type —
 * the list the admin "Push payout" page reads.
 *
 * Why this exists: the 18 Oct 2026 owner decision said artists don't
 * request payouts (`wallet-overview.tsx:27-31`), admin pushes them. But
 * `listWithdrawalsForAdmin` only returns docs from `withdrawalRequests`,
 * and nothing creates those for marketplace artists (the UI deliberately
 * hides the request button). So admin's withdrawals queue was always
 * empty and money sat in escrow forever. Client flagged this 31 Dec 2026
 * ("artist has ₹100 payout not shown to admin"). This helper scans the
 * ledger directly so admin can see what's owed without needing the
 * artist to file a request.
 *
 * `pendingRequestedPaise` is subtracted from the displayed balance's
 * "available" number so admin doesn't try to push money the artist has
 * already filed a request for (would fail at the approve check anyway).
 *
 * N+1 reads per account are acceptable at this dashboard's scale (admin
 * tool, expected dozens–hundreds of artists). If that ever changes, the
 * per-account reads parallelise cleanly via Promise.all.
 */
export interface PositivePayableBalance {
  userId: string;
  userName: string;
  userRole: UserRole;
  balancePaise: number;
  pendingRequestedPaise: number;
  availablePaise: number;
  hasBankOnFile: boolean;
  bankAccountMasked: string | null;
}

export async function listPositivePayableBalances(
  db: Firestore,
  accountType: WalletAccountType,
): Promise<PositivePayableBalance[]> {
  const accountSnap = await db
    .collection(Collections.ledgerAccounts)
    .where("type", "==", accountType)
    .get();

  const rows = await Promise.all(
    accountSnap.docs.map(async (accountDoc) => {
      const account = accountDoc.data() as LedgerAccountDoc;
      const ownerId = account.ownerId;
      if (!ownerId) return null;

      const [entriesSnap, pendingSnap, userSnap, profileSnap] =
        await Promise.all([
          db.collection(Collections.ledgerEntries).where("accountId", "==", accountDoc.id).get(),
          db
            .collection(Collections.withdrawalRequests)
            .where("userId", "==", ownerId)
            .where("status", "==", "pending")
            .get(),
          db.collection(Collections.users).doc(ownerId).get(),
          db.collection(userProfileCol(ownerId)).doc("data").get(),
        ]);

      const balancePaise = -entriesSnap.docs.reduce(
        (total, doc) => total + (doc.data() as LedgerEntryDoc).amountPaise,
        0,
      );
      if (balancePaise <= 0) return null;

      // Scope pending by accountType the same way pendingRequested in
      // withdrawals.ts does — an Oeuvre pending request doesn't eat
      // into a marketplace artist_payable balance.
      const pendingRequestedPaise = pendingSnap.docs
        .map((d) => d.data() as WithdrawalRequestDoc)
        .filter((w) => (w.accountType ?? "artist_payable") === accountType)
        .reduce((total, w) => total + w.amountPaise, 0);

      const user = userSnap.data() as UserDoc | undefined;
      const profile = profileSnap.data() as Partial<ProfileDoc> | undefined;

      return {
        userId: ownerId,
        userName: user?.name ?? ownerId,
        userRole: user?.role ?? "artist",
        balancePaise,
        pendingRequestedPaise,
        availablePaise: balancePaise - pendingRequestedPaise,
        hasBankOnFile: !!profile?.bankAccountMasked && !!profile?.ifsc,
        bankAccountMasked: profile?.bankAccountMasked ?? null,
      };
    }),
  );

  const positive: PositivePayableBalance[] = [];
  for (const row of rows) {
    if (row !== null) positive.push(row);
  }
  positive.sort((a, b) => b.balancePaise - a.balancePaise);
  return positive;
}

export async function listWalletTransactions(db: Firestore, accountType: WalletAccountType, ownerId: string): Promise<WalletTransaction[]> {
  const accountSnap = await db.collection(Collections.ledgerAccounts).where("type", "==", accountType).where("ownerId", "==", ownerId).limit(1).get();
  if (accountSnap.empty) return [];
  const accountId = accountSnap.docs[0]!.id;

  // Sorted in memory: where(accountId) + orderBy(createdAt) needs a composite
  // index that is declared but not created in production, so this query would
  // have thrown FAILED_PRECONDITION and 500'd the wallet page for the first
  // artist to actually have transactions. It reads clean today only because
  // an account with no entries returns above. One account's entries is a
  // small read; the page must not wait on an index deploy.
  const entriesSnap = await db.collection(Collections.ledgerEntries).where("accountId", "==", accountId).get();
  return entriesSnap.docs
    .map((doc) => {
      const data = doc.data() as LedgerEntryDoc;
      return { id: doc.id, amountPaise: -data.amountPaise, reason: data.reason, relatedHoldingId: data.relatedHoldingId ?? null, createdAt: data.createdAt?.toDate() ?? new Date(0) };
    })
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}
