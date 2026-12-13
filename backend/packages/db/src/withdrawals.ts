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
import { hasApprovedKyc } from "./profiles.ts";
import { getWalletBalance } from "./wallets.ts";

export class WithdrawalError extends DbError {}

export type WithdrawableAccountType = Extract<LedgerAccountDoc["type"], "artist_payable" | "aggregator_payable" | "customer_wallet">;

async function assertKycForPayout(db: Firestore, accountType: WithdrawableAccountType, userId: string): Promise<void> {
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
async function pendingRequested(db: Firestore, userId: string, tx: Transaction): Promise<number> {
  const snap = await tx.get(db.collection(Collections.withdrawalRequests).where("userId", "==", userId).where("status", "==", "pending"));
  return snap.docs.reduce((total, doc) => total + (doc.data() as WithdrawalRequestDoc).amountPaise, 0);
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
  };
  await withPayoutLock(db, accountType, userId, async (tx) => {
    const [{ balancePaise }, pending] = await Promise.all([getWalletBalance(db, accountType, userId, tx), pendingRequested(db, userId, tx)]);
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
}

/** The user's own withdrawal requests, newest first. */
export async function listWithdrawalRequests(db: Firestore, userId: string): Promise<WithdrawalRequestView[]> {
  const snap = await db.collection(Collections.withdrawalRequests).where("userId", "==", userId).get();
  return snap.docs
    .map((d) => {
      const w = d.data() as WithdrawalRequestDoc;
      return { id: d.id, amountPaise: w.amountPaise, status: w.status, requestedAt: w.requestedAt?.toDate() ?? new Date(0), processedAt: w.processedAt?.toDate() ?? null };
    })
    .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
}

export async function approveWithdrawal(db: Firestore, withdrawalId: string, accountType: WithdrawableAccountType, adminId?: string): Promise<{ transactionId: string }> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  const snap = await ref.get();
  if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
  const { userId } = snap.data() as WithdrawalRequestDoc;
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
