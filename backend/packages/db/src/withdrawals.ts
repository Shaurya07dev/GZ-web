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
import { getDeliverableBalance, getWalletBalance } from "./wallets.ts";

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

/**
 * Admin-pushed payout: skips the "pending request from the user" step
 * and does request + approve atomically. Used by the admin "Push payout"
 * button (client flag 31 Dec 2026: marketplace artists had no UI to
 * request and the withdrawals queue was always empty).
 *
 * Differences vs the normal request→approve flow:
 *   - No `meetsMinWithdrawal` gate. The ₹1,000 minimum exists to keep
 *     self-serve payouts operationally sane; an admin pushing by hand
 *     can exercise discretion (e.g. ₹100 year-end cleanup, paying a
 *     tiny creator). Matches the 18 Oct 2026 owner decision
 *     ("admin pushes payouts").
 *   - KYC check still runs — tax compliance isn't discretionary.
 *   - Balance check still runs inside the same lock as a normal approval.
 *   - The row lands in `completed` immediately. `processedBy` is the
 *     admin; `providerUtr` carries the NEFT/IMPS reference they typed.
 *     `providerPayoutId` stays null — that's what distinguishes a
 *     manually-pushed payout from a RazorpayX automated one.
 *
 * Idempotency: `idempotencyPrefix: withdrawal:<newId>` means a retry
 * with a fresh doc ref writes a fresh payout — callers responsible for
 * not clicking the button twice on the same balance. (The PENDING check
 * inside the tx would catch a simultaneous second push, but back-to-back
 * pushes on the same account need UI-side debouncing.)
 */
export async function pushWithdrawalAsAdmin(
  db: Firestore,
  {
    userId,
    accountType,
    amountPaise,
    adminId,
    reference,
  }: {
    userId: string;
    accountType: WithdrawableAccountType;
    amountPaise: number;
    adminId: string;
    /** NEFT / IMPS / RTGS / UTR number from the manual bank transfer the
     *  admin just completed. Stored in providerUtr so the completion
     *  email can surface it and the row matches the shape of
     *  RazorpayX-processed rows. Optional — admin may push then fill
     *  the reference later via a separate edit. */
    reference?: string | null;
  },
): Promise<{ withdrawalId: string; transactionId: string }> {
  if (amountPaise <= 0) {
    throw new WithdrawalError("Amount must be positive.");
  }
  await assertKycForPayout(db, accountType, userId);

  const ref = db.collection(Collections.withdrawalRequests).doc();
  const { transactionId } = await withPayoutLock(db, accountType, userId, async (tx) => {
    // ALL READS FIRST (Firestore transactions refuse a read after any
    // write). getWalletBalance + pendingRequested both read; the
    // account lookup inside postLedgerEntriesInTx also reads. Writes
    // happen only inside alsoInTransaction so they run AFTER every
    // read — same pattern approveWithdrawal uses and the reason this
    // function worked in settlement but 500'd here before this fix.
    const [{ balancePaise, deliverablePaise }, pending] = await Promise.all([
      getDeliverableBalance(db, accountType, userId, tx),
      pendingRequested(db, userId, accountType, tx),
    ]);
    // Deliverable balance = what can actually be paid out right now.
    // Everything the artist earned up to this moment, MINUS money
    // sitting in orders that haven't reached the buyer yet. Owner
    // directive 2 Jan 2027: don't show (and don't let admin send) an
    // artist's payout before delivery. Also subtract any in-flight
    // pending self-request (rare) so we don't double-count.
    const available = deliverablePaise - pending;
    if (amountPaise > available) {
      if (deliverablePaise < balancePaise) {
        throw new WithdrawalError(
          `Amount (₹${amountPaise / 100}) exceeds deliverable balance (₹${available / 100}). Some earnings are still held until the order is marked delivered — the rest (₹${(balancePaise - deliverablePaise) / 100}) will release once those orders land.`,
        );
      }
      throw new WithdrawalError(
        `Amount (₹${amountPaise / 100}) exceeds available balance (₹${available / 100}).`,
      );
    }

    const postings = withdrawalPayoutPostings({ accountType, ownerId: userId, amountPaise });
    return postLedgerEntriesInTx(db, tx, {
      postings,
      idempotencyPrefix: `withdrawal:${ref.id}`,
      alsoInTransaction: () => {
        // Write the withdrawal doc directly in `completed` state —
        // admin is recording a payment they've already made out of
        // band, there's no pending-then-approve dance for them.
        const doc: WithdrawalRequestDoc = {
          userId,
          amountPaise,
          status: "completed",
          requestedAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
          processedAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp | null,
          processedBy: adminId,
          accountType,
          providerUtr: reference ?? null,
        };
        tx.create(ref, doc);
      },
    });
  });

  return { withdrawalId: ref.id, transactionId };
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

/**
 * Admin-approve path for AUTOMATED payouts (RazorpayX). Discharges the
 * ledger and moves the row to `processing` — NOT `completed`. The
 * webhook (markWithdrawalProcessed / markWithdrawalFailed) decides
 * which terminal state it ends at based on what RazorpayX reports.
 *
 * Why not just flip straight to completed and call RazorpayX after?
 * Because an API failure AFTER the ledger has discharged would leave
 * the row saying "paid" with no money moved — a silent bug that
 * compounds every payout attempt. The `processing` state makes that
 * gap visible: the admin can see a stuck row and investigate, instead
 * of a "completed" row that lied.
 *
 * This runs inside the same transaction + lock as the manual path so
 * the balance check is the same. The RazorpayX API call happens
 * OUTSIDE the transaction, after it commits — the controller
 * orchestrates it.
 */
export async function markWithdrawalProcessing(
  db: Firestore,
  withdrawalId: string,
  accountType: WithdrawableAccountType,
  adminId?: string,
): Promise<{ transactionId: string; userId: string; amountPaise: number }> {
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
  await assertKycForPayout(db, accountType, userId);

  const result = await withPayoutLock(db, accountType, userId, async (tx) => {
    const request = (await tx.get(ref)).data() as WithdrawalRequestDoc;
    withdrawalStateMachine.assertTransition(request.status, "processing");

    const { balancePaise } = await getWalletBalance(db, accountType, userId, tx);
    if (request.amountPaise > balancePaise) {
      throw new WithdrawalError(`Requested amount (${request.amountPaise}) exceeds available balance (${balancePaise})`);
    }

    const postings = withdrawalPayoutPostings({ accountType, ownerId: userId, amountPaise: request.amountPaise });
    return postLedgerEntriesInTx(db, tx, {
      postings,
      idempotencyPrefix: `withdrawal:${withdrawalId}`,
      alsoInTransaction: () => tx.update(ref, {
        status: "processing",
        processedAt: FieldValue.serverTimestamp(),
        processedBy: adminId ?? null,
      }),
    });
  });

  return { transactionId: result.transactionId, userId, amountPaise: requestDoc.amountPaise };
}

/**
 * Record a RazorpayX payout id on a processing withdrawal. Called right
 * after the RazorpayX createPayout response is received, so a webhook
 * racing in before this write can find the row by providerPayoutId.
 * Idempotent on providerPayoutId.
 */
export async function attachPayoutId(
  db: Firestore,
  withdrawalId: string,
  input: {
    providerPayoutId: string;
    providerContactId?: string;
    providerFundAccountId?: string;
  },
): Promise<void> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  await ref.update({
    providerPayoutId: input.providerPayoutId,
    ...(input.providerContactId !== undefined ? { providerContactId: input.providerContactId } : {}),
    ...(input.providerFundAccountId !== undefined ? { providerFundAccountId: input.providerFundAccountId } : {}),
    providerStatusUpdatedAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Webhook-side: RazorpayX reports the payout has reached the beneficiary
 * bank. Flip the row to completed and stamp the UTR for the completion
 * email. Idempotent — a double-fire of the processed webhook (replay or
 * retry) is a no-op.
 */
export async function markWithdrawalProcessed(
  db: Firestore,
  withdrawalId: string,
  utr: string,
): Promise<void> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
    const doc = snap.data() as WithdrawalRequestDoc;
    if (doc.status === "completed") return; // idempotent
    withdrawalStateMachine.assertTransition(doc.status, "completed");
    tx.update(ref, {
      status: "completed",
      providerUtr: utr,
      providerStatusUpdatedAt: FieldValue.serverTimestamp(),
    });
  });
}

/**
 * Webhook-side: RazorpayX reports the payout failed (reversed or
 * outright reject). Flip to `failed` AND reverse the ledger — the
 * compensating entries put the money back in the user's payable
 * account so a retry draws from the same balance.
 *
 * Idempotent on the transferId-prefixed idempotency key.
 */
export async function markWithdrawalFailed(
  db: Firestore,
  withdrawalId: string,
  reason: string,
): Promise<void> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  const snap = await ref.get();
  if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
  const doc = snap.data() as WithdrawalRequestDoc;
  if (doc.status === "failed") return; // idempotent
  const accountType = (doc.accountType ?? "artist_payable") as WithdrawableAccountType;
  const { userId, amountPaise } = doc;

  await withPayoutLock(db, accountType, userId, async (tx) => {
    const current = (await tx.get(ref)).data() as WithdrawalRequestDoc;
    if (current.status === "failed") return;
    withdrawalStateMachine.assertTransition(current.status, "failed");

    // Reverse the ledger discharge: positive on the payable side,
    // negative back on escrow. Matches the sign convention of
    // withdrawalPayoutPostings (see settlement.ts) exactly inverted.
    const reversePostings: import("@galleryzone/domain").Posting[] = [
      {
        accountType,
        ownerId: userId,
        amountPaise: -amountPaise,
        reason: "payout_reversed",
      },
      {
        accountType: "gateway_escrow",
        amountPaise: amountPaise,
        reason: "payout_reversal_escrow_return",
      },
    ];
    await postLedgerEntriesInTx(db, tx, {
      postings: reversePostings,
      idempotencyPrefix: `withdrawal-reversal:${withdrawalId}`,
      alsoInTransaction: () => tx.update(ref, {
        status: "failed",
        providerFailureReason: reason.slice(0, 500),
        providerStatusUpdatedAt: FieldValue.serverTimestamp(),
      }),
    });
  });
}

/**
 * Admin-side: move a failed withdrawal back to pending so Approve can
 * re-run (and re-trigger the automated payout). Clears the previous
 * payout id — otherwise the next attachPayoutId would overwrite it
 * mid-flight and the webhook for the old payout would land on the
 * wrong row. Leaves the ledger alone: markWithdrawalFailed already
 * posted the compensating entries, so the balance is intact.
 */
export async function retryFailedWithdrawal(
  db: Firestore,
  withdrawalId: string,
  adminId?: string,
): Promise<void> {
  const ref = db.collection(Collections.withdrawalRequests).doc(withdrawalId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new WithdrawalError(`No withdrawal request ${withdrawalId}`);
    const doc = snap.data() as WithdrawalRequestDoc;
    withdrawalStateMachine.assertTransition(doc.status, "pending");
    tx.update(ref, {
      status: "pending",
      processedAt: null,
      processedBy: adminId ?? null,
      providerPayoutId: null,
      providerUtr: null,
      providerStatusUpdatedAt: null,
    });
  });
}

/**
 * Look up a withdrawal row by its RazorpayX payout id. Used by the
 * webhook to find which request a status update belongs to (the body
 * only carries the payout id, not our withdrawal id; the reference_id
 * we sent on create is one way to cross-reference, but a direct index
 * on providerPayoutId is more reliable when a reference_id gets lost
 * on RazorpayX's side).
 */
export async function findWithdrawalByPayoutId(
  db: Firestore,
  providerPayoutId: string,
): Promise<{ id: string; doc: WithdrawalRequestDoc } | null> {
  const snap = await db
    .collection(Collections.withdrawalRequests)
    .where("providerPayoutId", "==", providerPayoutId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  return { id: snap.docs[0]!.id, doc: snap.docs[0]!.data() as WithdrawalRequestDoc };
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
