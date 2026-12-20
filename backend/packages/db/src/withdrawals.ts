// Withdrawal requests — Firestore version. requestWithdrawal() checks the
// requester's actual ledger balance (summed live from ledgerEntries, see
// getWalletBalance) before creating a request; approveWithdrawal() posts the
// real withdrawalPayoutPostings through the ledger repository. Both, and
// rejectWithdrawal(), run as one transaction under the account's lock.

import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { meetsMinWithdrawal, withdrawalPayoutPostings, withdrawalStateMachine, type PricingRates } from "@galleryzone/domain";
import { postLedgerEntriesInTx } from "./ledger-repository.ts";
import { Collections, type LedgerAccountDoc, type WithdrawalRequestDoc } from "./collections.ts";
import { DbError, isContentionError } from "./errors.ts";
import { hasApprovedKyc, hasOeuvreBankAccount } from "./profiles.ts";
import { getWalletBalance } from "./wallets.ts";

export class WithdrawalError extends DbError {}

export type WithdrawableAccountType = Extract<
  LedgerAccountDoc["type"],
  "artist_payable" | "aggregator_payable" | "customer_wallet" | "oeuvre_artist_payable"
>;

async function assertKycForPayout(db: Firestore, accountType: WithdrawableAccountType, userId: string): Promise<void> {
  // Oeuvre uses a lighter payout eligibility check — no full KYC
  // moderation, just a bank account on the user's profile (the 2%
  // royalty destination). KYC for Aadhaar / PAN is .in-only. See
  // settlement.ts comment on oeuvreResaleFeePostings for the split
  // reasoning.
  if (accountType === "oeuvre_artist_payable") {
    if (!(await hasOeuvreBankAccount(db, userId))) {
      throw new WithdrawalError(
        "Add your bank account from the Profile page before requesting a payout.",
      );
    }
    return;
  }
  if (accountType !== "customer_wallet" && !(await hasApprovedKyc(db, userId))) {
    throw new WithdrawalError("Withdrawals open once your KYC is approved. Complete it from your profile.");
  }
}

/**
 * Runs `work` as one transaction that owns the account's balance. A query can't
 * lock a request or a ledger entry that doesn't exist yet, so without the lock
 * doc two concurrent payouts each see the full balance. `work` does all its
 * reads before its first write.
 */
function withPayoutLock<T>(db: Firestore, accountType: WithdrawableAccountType, userId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
  const lock = db.collection(Collections.withdrawalLocks).doc(`${accountType}_${userId}`);
  return db
    .runTransaction(async (tx) => {
      await tx.get(lock);
      const result = await work(tx);
      tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
      return result;
    })
    .catch((error: unknown) => {
      if (isContentionError(error)) throw new WithdrawalError("Another payout on this account is being processed. Please try again.");
      throw error;
    });
}

/**
 * Money already spoken for by requests that haven't been paid out yet.
 *
 * A pending request posts nothing to the ledger — only approval does — so
 * the raw ledger balance says the money is still there. Without this, an
 * artist with a ₹10,000 balance could file five ₹10,000 requests and an
 * admin approving them all would drive the account ₹40,000 negative.
 */
async function pendingRequested(
  db: Firestore,
  userId: string,
  accountType: WithdrawableAccountType,
  tx: Transaction,
): Promise<number> {
  const snap = await tx.get(db.collection(Collections.withdrawalRequests).where("userId", "==", userId).where("status", "==", "pending"));
  // Scope by accountType so a pending Oeuvre payout doesn't eat into a
  // marketplace-artist balance (and vice versa). Pre-18 Dec 2026 docs
  // lack the field entirely — they're all artist_payable from before
  // Oeuvre existed. Same fallback for safety; serialising tests cover it.
  return snap.docs
    .map((d) => d.data() as WithdrawalRequestDoc)
    .filter((w) => (w.accountType ?? "artist_payable") === accountType)
    .reduce((total, w) => total + w.amountPaise, 0);
}

export async function requestWithdrawal({
  db,
  userId,
  accountType,
  amountPaise,
  rates,
}: {
  db: Firestore;
  userId: string;
  accountType: WithdrawableAccountType;
  amountPaise: number;
  rates: PricingRates;
}): Promise<{ withdrawalId: string }> {
  if (!meetsMinWithdrawal(amountPaise, rates)) {
    throw new WithdrawalError(`Amount is below the minimum withdrawal (₹${rates.minWithdrawalPaise / 100})`);
  }
  await assertKycForPayout(db, accountType, userId);

  const ref = db.collection(Collections.withdrawalRequests).doc();
  const doc: WithdrawalRequestDoc = {
    userId,
    amountPaise,
    status: "pending",
    requestedAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    processedAt: null,
    accountType,
  };
  await withPayoutLock(db, accountType, userId, async (tx) => {
    const [{ balancePaise }, pending] = await Promise.all([getWalletBalance(db, accountType, userId, tx), pendingRequested(db, userId, accountType, tx)]);
    // Ledger balance minus anything already requested and not yet settled.
    const available = balancePaise - pending;
    if (amountPaise > available) {
      throw new WithdrawalError(`Requested amount (${amountPaise}) exceeds available balance (${available})`);
    }
    tx.create(ref, doc);
  });
  return { withdrawalId: ref.id };
}

export interface WithdrawalRequestView {
  id: string;
  amountPaise: number;
  status: WithdrawalRequestDoc["status"];
  requestedAt: Date;
  processedAt: Date | null;
  accountType: WithdrawableAccountType;
}

/** The user's own withdrawal requests, newest first. Pass [accountType]
 *  to scope the list (e.g. Oeuvre earnings page only wants the resale
 *  payouts, not marketplace ones a dual-role user might also have). */
export async function listWithdrawalRequests(
  db: Firestore,
  userId: string,
  accountType?: WithdrawableAccountType,
): Promise<WithdrawalRequestView[]> {
  const snap = await db.collection(Collections.withdrawalRequests).where("userId", "==", userId).get();
  return snap.docs
    .map((d) => {
      const w = d.data() as WithdrawalRequestDoc;
      return {
        id: d.id,
        amountPaise: w.amountPaise,
        status: w.status,
        requestedAt: w.requestedAt?.toDate() ?? new Date(0),
        processedAt: w.processedAt?.toDate() ?? null,
        accountType: (w.accountType ?? "artist_payable") as WithdrawableAccountType,
      };
    })
    .filter((w) => accountType === undefined || w.accountType === accountType)
    .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
}

export async function approveWithdrawal(
  db: Firestore,
  withdrawalId: string,
  /** Explicit expected account type. The request's stored accountType
   *  must match; a mismatch is a programming error (admin console wiring
   *  the wrong route), not a user-recoverable failure, so it 409s rather
   *  than silently resolving. Historical requests (pre-18 Dec 2026) have
   *  no accountType field — they default to artist_payable. */
  accountType: WithdrawableAccountType,
  adminId?: string,
): Promise<{ transactionId: string }> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  const snap = await ref.get();
  if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
  const requestDoc = snap.data() as WithdrawalRequestDoc;
  const { userId } = requestDoc;
  const storedAccountType = (requestDoc.accountType ?? "artist_payable") as WithdrawableAccountType;
  if (storedAccountType !== accountType) {
    throw new WithdrawalError(
      `Withdrawal is for ${storedAccountType}, not ${accountType}. Approve from the right queue.`,
    );
  }
  // Again here: this is where money leaves, and KYC can have been rejected since the request.
  await assertKycForPayout(db, accountType, userId);

  return withPayoutLock(db, accountType, userId, async (tx) => {
    const request = (await tx.get(ref)).data() as WithdrawalRequestDoc;
    withdrawalStateMachine.assertTransition(request.status, "completed");

    // Re-check at approval, not just at request time: the balance can have
    // moved since (a reversal, an external-sale fee, another approval), and
    // this is the point where real money leaves. Nothing else stops the
    // ledger going negative.
    const { balancePaise } = await getWalletBalance(db, accountType, userId, tx);
    if (request.amountPaise > balancePaise) {
      throw new WithdrawalError(`Requested amount (${request.amountPaise}) exceeds available balance (${balancePaise})`);
    }

    const postings = withdrawalPayoutPostings({ accountType, ownerId: userId, amountPaise: request.amountPaise });
    return postLedgerEntriesInTx(db, tx, {
      postings,
      idempotencyPrefix: `withdrawal:${withdrawalId}`,
      alsoInTransaction: () => tx.update(ref, { status: "completed", processedAt: FieldValue.serverTimestamp(), processedBy: adminId ?? null }),
    });
  });
}

/** Read the stored accountType off a pending request. Admin endpoints use
 *  this to route approve/reject through the right code path without the
 *  console needing to track which type each row is. */
export async function withdrawalAccountType(
  db: Firestore,
  withdrawalId: string,
): Promise<WithdrawableAccountType | null> {
  const snap = await db.collection(Collections.withdrawalRequests).doc(withdrawalId).get();
  if (!snap.exists) return null;
  const doc = snap.data() as WithdrawalRequestDoc;
  return (doc.accountType ?? "artist_payable") as WithdrawableAccountType;
}

export async function rejectWithdrawal(db: Firestore, withdrawalId: string, adminId?: string): Promise<void> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  // In a transaction so it can't overwrite an approval that has just paid the money out.
  await db
    .runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
      withdrawalStateMachine.assertTransition((snap.data() as WithdrawalRequestDoc).status, "rejected");
      tx.update(ref, { status: "rejected", processedAt: FieldValue.serverTimestamp(), processedBy: adminId ?? null });
    })
    .catch((error: unknown) => {
      if (isContentionError(error)) throw new WithdrawalError("This withdrawal is already being processed. Please try again.");
      throw error;
    });
}
