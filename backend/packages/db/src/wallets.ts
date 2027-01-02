// Wallet balance reads — Firestore version. Same sign-flip convention as
// withdrawals.ts's currentBalance() (kept as a separate, tiny
// implementation here rather than importing that one, since this module
// intentionally has no other dependency on withdrawals.ts).

import { FieldValue, type Firestore, type Query, type Transaction } from "firebase-admin/firestore";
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
import { DbError } from "./errors.ts";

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

/** Subset of a payable balance that is SAFE to pay out. See the
 *  `deliverablePaise` field on PositivePayableBalance for the full
 *  story. Marketplace sales only count once their order status is
 *  "delivered"; non-order entries (commission, royalty, writeoffs,
 *  payouts) count immediately. */
export async function getDeliverableBalance(
  db: Firestore,
  accountType: WalletAccountType,
  ownerId: string,
  tx?: Transaction,
): Promise<{ balancePaise: number; deliverablePaise: number }> {
  const read = (query: Query) => (tx ? tx.get(query) : query.get());
  const accountSnap = await read(
    db
      .collection(Collections.ledgerAccounts)
      .where("type", "==", accountType)
      .where("ownerId", "==", ownerId)
      .limit(1),
  );
  if (accountSnap.empty) return { balancePaise: 0, deliverablePaise: 0 };
  const accountId = accountSnap.docs[0]!.id;
  const entriesSnap = await read(
    db.collection(Collections.ledgerEntries).where("accountId", "==", accountId),
  );
  const entries = entriesSnap.docs.map((d) => d.data() as LedgerEntryDoc);
  const balancePaise = -entries.reduce((total, e) => total + e.amountPaise, 0);

  const orderIds = Array.from(
    new Set(
      entries
        .map((e) => e.relatedOrderId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );
  const deliveredOrderIds = new Set<string>();
  if (orderIds.length > 0) {
    const orderSnaps = await Promise.all(
      orderIds.map((id) => {
        const ref = db.collection(Collections.orders).doc(id);
        return tx ? tx.get(ref) : ref.get();
      }),
    );
    for (const snap of orderSnaps) {
      const data = snap.data() as { status?: string } | undefined;
      if (data?.status === "delivered") deliveredOrderIds.add(snap.id);
    }
  }
  const deliverablePaise = -entries.reduce((total, e) => {
    if (!e.relatedOrderId) return total + e.amountPaise;
    if (deliveredOrderIds.has(e.relatedOrderId)) return total + e.amountPaise;
    return total;
  }, 0);
  return { balancePaise, deliverablePaise };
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
  /** Total credit sitting in the ledger — includes both delivered
   *  order earnings and undelivered-but-captured ones. Displayed as
   *  "Total owed" on the admin page. */
  balancePaise: number;
  pendingRequestedPaise: number;
  availablePaise: number;
  /** Subset of `balancePaise` that is SAFE to pay out. Marketplace
   *  sales only count here once their order status is "delivered";
   *  non-order entries (aggregator commission, Oeuvre royalty,
   *  manual write-offs, admin-push payouts) count immediately since
   *  delivery doesn't apply to them. Owner directive 2 Jan 2027:
   *  "order is yet to be delivered… still your name is on the list
   *  from now itself" — admin should not see an artist as payable
   *  until their order has actually reached the buyer. Also used as
   *  the upper bound in the push-payout check. */
  deliverablePaise: number;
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

  // Group account docs by ownerId FIRST. The previous version returned
  // one row per ledger-account doc — a bug when a user somehow has
  // multiple accounts of the same type (race-condition write in
  // getOrCreateAccountId, or legacy backfill): admin saw the same
  // artist three times with the same row. Client flag 1 Jan 2027
  // ("how do we have so many owed"). Sum entries across EVERY account
  // a user owns of this type so they appear exactly once.
  const accountsByOwner = new Map<string, string[]>();
  for (const accountDoc of accountSnap.docs) {
    const account = accountDoc.data() as LedgerAccountDoc;
    if (!account.ownerId) continue;
    const existing = accountsByOwner.get(account.ownerId) ?? [];
    existing.push(accountDoc.id);
    accountsByOwner.set(account.ownerId, existing);
  }

  const rows = await Promise.all(
    Array.from(accountsByOwner.entries()).map(async ([ownerId, accountIds]) => {
      // Sum entries across every account this user holds of the type.
      const entriesSnaps = await Promise.all(
        accountIds.map((accountId) =>
          db.collection(Collections.ledgerEntries).where("accountId", "==", accountId).get(),
        ),
      );
      const allEntries: LedgerEntryDoc[] = [];
      for (const snap of entriesSnaps) {
        for (const doc of snap.docs) allEntries.push(doc.data() as LedgerEntryDoc);
      }
      const balancePaise = -allEntries.reduce((total, e) => total + e.amountPaise, 0);
      if (balancePaise <= 0) return null;

      // --- Delivery gate ------------------------------------------
      // Marketplace entries carry a relatedOrderId — they can only
      // be paid out once that order is "delivered". Non-order
      // entries (aggregator commission via relatedHoldingId, Oeuvre
      // royalty, manual admin writeoffs/payouts) have no delivery
      // concept and count immediately. Owner directive 2 Jan 2027.
      const orderIds = Array.from(
        new Set(
          allEntries
            .map((e) => e.relatedOrderId)
            .filter((id): id is string => typeof id === "string" && id.length > 0),
        ),
      );
      const deliveredOrderIds = new Set<string>();
      if (orderIds.length > 0) {
        // Batched parallel reads — Firestore has no efficient
        // where-in > 30, and per-doc get is cheap at this scale.
        const orderSnaps = await Promise.all(
          orderIds.map((id) => db.collection(Collections.orders).doc(id).get()),
        );
        for (const snap of orderSnaps) {
          const data = snap.data() as { status?: string } | undefined;
          if (data?.status === "delivered") deliveredOrderIds.add(snap.id);
        }
      }
      const deliverablePaise = -allEntries.reduce((total, e) => {
        // Entries without a relatedOrderId → include (non-marketplace).
        // Entries WITH a relatedOrderId → include only when that
        // order's status is delivered.
        if (!e.relatedOrderId) return total + e.amountPaise;
        if (deliveredOrderIds.has(e.relatedOrderId)) return total + e.amountPaise;
        return total;
      }, 0);
      // Hide rows where there's nothing safe to pay yet. Owner
      // directive: don't show the artist at all until they're
      // payable.
      if (deliverablePaise <= 0) return null;

      const [pendingSnap, userSnap, profileSnap] = await Promise.all([
        db
          .collection(Collections.withdrawalRequests)
          .where("userId", "==", ownerId)
          .where("status", "==", "pending")
          .get(),
        db.collection(Collections.users).doc(ownerId).get(),
        db.collection(userProfileCol(ownerId)).doc("data").get(),
      ]);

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
        deliverablePaise,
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

/**
 * Zero out a user's payable balance by posting a balanced
 * compensating entry. Purpose: wipe test/seed data that showed up on
 * the admin Artist-balances page as "owed" but never represented a
 * real sale (client 1 Jan 2027 flagged seven such rows).
 *
 * Accounting: we add an entry that cancels the net credit on the
 * user's payable account, and an offsetting entry to platform_revenue
 * for the same amount. So:
 *   - user's payable balance → 0 (they drop off the Artist balances
 *     page, nothing more is owed)
 *   - platform_revenue picks up the amount as a write-off credit —
 *     the reporting side can filter by reason "admin_writeoff_*" to
 *     separate real revenue from write-offs, but the ledger stays
 *     balanced without needing a new account type.
 *
 * Audit trail: every write-off writes an audit log entry with the
 * admin's uid and their typed reason, so "why was ANUSH's ₹200 zeroed
 * two months ago" is answerable from the admin console later. Same
 * withPayoutLock the payout path uses — a concurrent push + writeoff
 * on the same account serialize.
 */
export class PayableWriteOffError extends DbError {}

export async function writeOffPayableBalance(
  db: Firestore,
  {
    userId,
    accountType,
    adminId,
    reason,
  }: {
    userId: string;
    accountType: WalletAccountType;
    adminId: string;
    reason: string;
  },
): Promise<{ transactionId: string; zeroedPaise: number }> {
  if (!reason.trim()) {
    throw new PayableWriteOffError("A reason is required — it lands in the audit log.");
  }
  // Import lazily — pulling the whole ledger-repository into wallets.ts
  // would reintroduce a cycle (wallets was kept dependency-free so the
  // balance helpers don't pull in the posting machinery).
  const { postLedgerEntriesInTx } = await import("./ledger-repository.ts");

  const lockRef = db.collection(Collections.withdrawalLocks).doc(`${accountType}_${userId}`);
  let zeroedPaise = 0;
  const { transactionId } = await db
    .runTransaction(async (tx) => {
      await tx.get(lockRef);
      const { balancePaise } = await getWalletBalance(db, accountType, userId, tx);
      if (balancePaise <= 0) {
        throw new PayableWriteOffError(
          "This user's balance is already zero or negative — nothing to write off.",
        );
      }
      zeroedPaise = balancePaise;
      const postings = [
        // Sign-flip matches the rest of settlement.ts: a credit to a
        // payable account is a NEGATIVE amount. Writing it off means
        // adding a POSITIVE amount to cancel the debt.
        { accountType, ownerId: userId, amountPaise: balancePaise, reason: "admin_writeoff_balance" },
        { accountType: "platform_revenue" as const, amountPaise: -balancePaise, reason: "admin_writeoff_offset" },
      ];
      const result = await postLedgerEntriesInTx(db, tx, {
        postings,
        idempotencyPrefix: `writeoff:${userId}:${Date.now()}`,
        alsoInTransaction: (innerTx) => {
          const auditRef = db.collection(Collections.auditLog).doc();
          innerTx.create(auditRef, {
            adminId,
            action: "payable.writeoff",
            entityType: "user",
            entityId: userId,
            entityLabel: null,
            detail: { accountType, amountPaise: balancePaise, reason },
            createdAt: new Date(),
          });
        },
      });
      tx.set(lockRef, { updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return result;
    })
    .catch((error: unknown) => {
      // Wrap Firestore contention in the same message style as
      // withPayoutLock so the admin UI can surface a useful toast.
      if (error instanceof Error && /CONTENTION|contention|ABORTED/i.test(error.message)) {
        throw new PayableWriteOffError(
          "Another admin is touching this balance right now. Try again in a moment.",
        );
      }
      throw error;
    });

  return { transactionId, zeroedPaise };
}

/**
 * Every ledger entry that makes up a user's balance on the given
 * payable account — the detail view admin needs to know what they're
 * paying for. Joins relatedOrderId so admin can see "this ₹200 came
 * from order o-abc-123 on 30 Dec" rather than a bare amount. Sums of
 * these entries equal the balance listPositivePayableBalances reports
 * for the same user + type.
 */
export interface PayableAccountTransaction {
  id: string;
  amountPaise: number;
  reason: string;
  relatedOrderId: string | null;
  relatedHoldingId: string | null;
  createdAt: Date;
}

export async function listPayableAccountTransactionsForAdmin(
  db: Firestore,
  accountType: WalletAccountType,
  ownerId: string,
): Promise<PayableAccountTransaction[]> {
  const accountSnap = await db
    .collection(Collections.ledgerAccounts)
    .where("type", "==", accountType)
    .where("ownerId", "==", ownerId)
    .get();
  if (accountSnap.empty) return [];

  const accountIds = accountSnap.docs.map((d) => d.id);
  // Same union reasoning as listPositivePayableBalances — one user can
  // hold multiple accounts of the same type if a race ever created a
  // duplicate; show every entry across all of them.
  const entriesSnaps = await Promise.all(
    accountIds.map((accountId) =>
      db.collection(Collections.ledgerEntries).where("accountId", "==", accountId).get(),
    ),
  );
  const rows: PayableAccountTransaction[] = [];
  for (const snap of entriesSnaps) {
    for (const doc of snap.docs) {
      const data = doc.data() as LedgerEntryDoc;
      rows.push({
        id: doc.id,
        // Sign-flip same as getWalletBalance: credit to a payable
        // account is a negative ledger entry; expose positive amounts
        // as "money credited to this user".
        amountPaise: -data.amountPaise,
        reason: data.reason,
        relatedOrderId: data.relatedOrderId ?? null,
        relatedHoldingId: data.relatedHoldingId ?? null,
        createdAt: data.createdAt?.toDate() ?? new Date(0),
      });
    }
  }
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return rows;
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
