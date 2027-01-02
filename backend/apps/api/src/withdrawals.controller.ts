// Withdrawal requests. @galleryzone/db's requestWithdrawal/approveWithdrawal/
// rejectWithdrawal do the real work (real ledger-balance check, real
// payout postings) — verified directly in withdrawals.check.ts against
// real Postgres.

import { Body, ConflictException, Controller, Get, Inject, Logger, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import {
  Collections,
  requestWithdrawal,
  approveWithdrawal,
  attachPayoutId,
  cacheRazorpayxIds,
  decryptField,
  getBankDetailsForPayout,
  listPayableAccountTransactionsForAdmin,
  listPositivePayableBalances,
  PayableWriteOffError,
  writeOffPayableBalance,
  markWithdrawalFailed,
  markWithdrawalProcessing,
  pushWithdrawalAsAdmin,
  rejectWithdrawal,
  retryFailedWithdrawal,
  withdrawalAccountType,
  FirestoreRateConfigStore,
  WithdrawalError,
  type Db,
  type PayableAccountTransaction,
  type PositivePayableBalance,
  type WithdrawalRequestDoc,
} from "@galleryzone/db";
import { IllegalTransitionError } from "@galleryzone/domain";
import { loadActiveRates } from "@galleryzone/config";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Emails } from "./mail/emails.ts";
import { RazorpayX } from "./payments/razorpayx.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const requestSchema = z.object({ amountPaise: z.number().int().positive() }).strict();
type RequestBody = z.infer<typeof requestSchema>;

// These errors are the two an artist actually hits — below the minimum, and
// more than the balance — and both used to fall through the filter as a 500,
// so the form showed a generic failure instead of the reason.
function rethrow(error: unknown): never {
  if (error instanceof WithdrawalError) {
    if (error.message.startsWith("No withdrawal request")) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "withdrawal_rejected" });
  }
  if (error instanceof IllegalTransitionError) {
    throw new ConflictException({ type: "about:blank", title: error.message, status: 409, code: "illegal_transition" });
  }
  throw error;
}

@Controller("v1/artist/withdrawals")
export class WithdrawalsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  @Roles("artist")
  @Post()
  async request(@Req() req: AuthenticatedRequest, @Body(new ZodValidationPipe(requestSchema)) body: RequestBody) {
    const rates = await loadActiveRates(new FirestoreRateConfigStore(this.db));
    let result: { withdrawalId: string };
    try {
      result = await requestWithdrawal({ db: this.db, userId: req.authUser.uid, accountType: "artist_payable", amountPaise: body.amountPaise, rates });
    } catch (error) {
      rethrow(error);
    }
    void this.emails.withdrawalRequested({ withdrawalId: result.withdrawalId, userId: req.authUser.uid, amountPaise: body.amountPaise }).catch(this.emails.swallow("withdrawal mail"));
    return result;
  }
}

@Controller("v1/admin/withdrawals")
export class AdminWithdrawalsController {
  private readonly logger = new Logger(AdminWithdrawalsController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
    private readonly razorpayx: RazorpayX,
  ) {}

  @Roles("admin")
  @Post(":id/approve")
  async approve(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    // Read the accountType off the request itself so the admin console
    // doesn't have to carry it. Supports both marketplace artist payouts
    // (artist_payable, the only variant pre-18 Dec 2026) and Oeuvre
    // resale royalties (oeuvre_artist_payable) through the same URL.
    const accountType = await withdrawalAccountType(this.db, id);
    if (!accountType) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }
    const request = await this.withdrawalOf(id);
    if (!request) {
      throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    }

    // Oeuvre payouts go through RazorpayX when it's configured. The
    // marketplace artist payouts stay on the existing manual path (admin
    // transfers money from the dashboard) — that migration is a separate
    // decision and not blocking anything today.
    const useAutomation = accountType === "oeuvre_artist_payable" && this.razorpayx.enabled;
    if (useAutomation) {
      return this.approveAutomated(id, accountType, request, req.authUser.uid);
    }
    return this.approveManual(id, accountType, request, req.authUser.uid);
  }

  /**
   * Legacy / marketplace path: ledger discharged + row flipped to
   * "completed" in one transaction. Admin does the bank transfer out of
   * band. Also the fallback when RazorpayX credentials aren't set — a
   * missing env should degrade gracefully, not block payouts.
   */
  private async approveManual(
    id: string,
    accountType: Awaited<ReturnType<typeof withdrawalAccountType>> & {},
    request: WithdrawalRequestDoc,
    adminId: string,
  ) {
    let result: { transactionId: string };
    try {
      result = await approveWithdrawal(this.db, id, accountType, adminId);
    } catch (error) {
      rethrow(error);
    }
    this.sendApprovalEmail(id, accountType, request, /*approved*/ true, /*utr*/ null);
    return result;
  }

  /**
   * Automated path: ledger discharged + row moved to "processing", THEN
   * RazorpayX is called OUTSIDE the transaction. Failure modes:
   *   - RazorpayX returns the payout → write providerPayoutId. Webhook
   *     drives the row to completed/failed later. "Processed" email with
   *     UTR fires from the webhook.
   *   - RazorpayX refuses (insufficient balance / invalid fund account /
   *     network error) → markWithdrawalFailed reverses the ledger.
   *     Admin sees the failure reason in /admin/oeuvre/withdrawals and
   *     can retry after fixing the fund account.
   *
   * Idempotency: both markWithdrawalProcessing (postLedgerEntriesInTx
   * keyed by withdrawalId) and createPayout (X-Payout-Idempotency keyed
   * by withdrawalId) are safe to re-run, so a double-click on Approve
   * just returns the original result.
   */
  private async approveAutomated(
    id: string,
    accountType: "oeuvre_artist_payable",
    request: WithdrawalRequestDoc,
    adminId: string,
  ) {
    const bank = await getBankDetailsForPayout(this.db, request.userId);
    if (!bank) {
      throw new ConflictException({
        type: "about:blank",
        title: "The user hasn't completed their bank account — can't send a payout.",
        status: 409,
        code: "bank_missing",
      });
    }
    const user = (await this.db.collection(Collections.users).doc(request.userId).get()).data() as { name: string; email: string; phone?: string } | undefined;

    // Step 1: discharge the ledger + move to "processing" transactionally.
    let moved: { transactionId: string; userId: string; amountPaise: number };
    try {
      moved = await markWithdrawalProcessing(this.db, id, accountType, adminId);
    } catch (error) {
      rethrow(error);
    }

    // Step 2: RazorpayX contact + fund account (idempotent, cached on
    // the profile). Any failure here reverses the ledger via
    // markWithdrawalFailed — otherwise we'd leave a row stuck in
    // processing with no payout id to recover with.
    try {
      const contact = bank.razorpayxContactId
        ? { id: bank.razorpayxContactId }
        : await this.razorpayx.upsertContact({
            userId: moved.userId,
            name: bank.holderName,
            email: user?.email ?? null,
            phone: user?.phone ?? null,
          });
      const fundAccount = bank.razorpayxFundAccountId
        ? { id: bank.razorpayxFundAccountId }
        : await this.razorpayx.createFundAccount({
            contactId: contact.id,
            accountHolderName: bank.holderName,
            accountNumber: bank.accountNumber,
            ifsc: bank.ifsc,
          });
      if (!bank.razorpayxContactId || !bank.razorpayxFundAccountId) {
        await cacheRazorpayxIds(this.db, moved.userId, {
          contactId: contact.id,
          fundAccountId: fundAccount.id,
        });
      }

      // Step 3: the payout itself.
      const payout = await this.razorpayx.createPayout({
        fundAccountId: fundAccount.id,
        amountPaise: moved.amountPaise,
        withdrawalId: id,
        purpose: "payout",
        narration: "GZ Oeuvre royalty",
      });

      await attachPayoutId(this.db, id, {
        providerPayoutId: payout.id,
        providerContactId: contact.id,
        providerFundAccountId: fundAccount.id,
      });

      return { transactionId: moved.transactionId, providerPayoutId: payout.id, status: payout.status };
    } catch (error) {
      // Reverse the ledger — put the money back in the user's payable
      // account so a retry has the balance to draw from. The admin UI
      // will show status: failed with the reason.
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`RazorpayX payout failed for withdrawal ${id}: ${reason}`);
      try {
        await markWithdrawalFailed(this.db, id, reason);
      } catch (reversalError) {
        // A reversal failure is a page-the-humans event — the row is
        // stuck "processing" with no money moved. Logged here; admin
        // UI's "stale processing" row flags it.
        this.logger.error(`CRITICAL: ledger reversal ALSO failed for ${id}: ${reversalError}`);
      }
      this.sendApprovalEmail(id, accountType, request, /*approved*/ false, /*utr*/ null);
      throw new ConflictException({
        type: "about:blank",
        title: `Automated payout refused by RazorpayX: ${reason}`,
        status: 409,
        code: "payout_failed",
      });
    }
  }

  private sendApprovalEmail(
    withdrawalId: string,
    accountType: Awaited<ReturnType<typeof withdrawalAccountType>>,
    request: WithdrawalRequestDoc,
    approved: boolean,
    _utr: string | null,
  ) {
    if (accountType === "oeuvre_artist_payable") {
      void this.emails
        .oeuvreWithdrawalDecided({ withdrawalId, userId: request.userId, amountPaise: request.amountPaise, approved })
        .catch(this.emails.swallow("oeuvre withdrawal mail"));
    } else {
      void this.emails
        .withdrawalDecided({ withdrawalId, userId: request.userId, amountPaise: request.amountPaise, approved })
        .catch(this.emails.swallow("withdrawal mail"));
    }
  }

  @Roles("admin")
  @Post(":id/reject")
  async reject(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    const accountType = await withdrawalAccountType(this.db, id);
    const request = await this.withdrawalOf(id);
    try {
      await rejectWithdrawal(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
    if (request) {
      if (accountType === "oeuvre_artist_payable") {
        void this.emails
          .oeuvreWithdrawalDecided({ withdrawalId: id, userId: request.userId, amountPaise: request.amountPaise, approved: false })
          .catch(this.emails.swallow("oeuvre withdrawal mail"));
      } else {
        void this.emails
          .withdrawalDecided({ withdrawalId: id, userId: request.userId, amountPaise: request.amountPaise, approved: false })
          .catch(this.emails.swallow("withdrawal mail"));
      }
    }
    return { status: "rejected" };
  }

  /**
   * Move a failed automated payout back to pending so Approve can
   * re-trigger RazorpayX against the (presumably-fixed) fund account.
   * Does NOT touch the ledger — markWithdrawalFailed already reversed
   * the discharge, so the balance is intact and the retry draws from
   * the real available amount.
   */
  @Roles("admin")
  @Post(":id/retry")
  async retry(@Param("id") id: string, @Req() req: AuthenticatedRequest) {
    try {
      await retryFailedWithdrawal(this.db, id, req.authUser.uid);
    } catch (error) {
      rethrow(error);
    }
    return { status: "pending" };
  }

  private async withdrawalOf(id: string): Promise<WithdrawalRequestDoc | null> {
    const snap = await this.db.collection(Collections.withdrawalRequests).doc(id).get();
    return (snap.data() as WithdrawalRequestDoc | undefined) ?? null;
  }
}

// Admin "Push payout" flow — lists every user with a positive payable
// balance and lets admin push a payout without waiting for the user to
// file a request. Fills the gap between the 18 Oct 2026 owner decision
// ("admin pushes payouts") and the UI actually letting them do that
// (client flag 31 Dec 2026: marketplace artists had ₹100 invisible to
// admin because nobody created a withdrawalRequest doc).

const balanceAccountTypesForAdmin = ["artist_payable", "aggregator_payable", "oeuvre_artist_payable"] as const;

const writeoffSchemaEarly = z
  .object({
    accountType: z.enum(balanceAccountTypesForAdmin),
    reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
  })
  .strict();
type WriteoffBodyEarly = z.infer<typeof writeoffSchemaEarly>;

@Controller("v1/admin/payable-balances")
export class AdminPayableBalancesController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  @Roles("admin")
  @Get()
  async list(@Query("accountType") accountTypeRaw?: string): Promise<{ balances: PositivePayableBalance[] }> {
    const accountType = parseBalanceAccountType(accountTypeRaw);
    const balances = await listPositivePayableBalances(this.db, accountType);
    return { balances };
  }

  /** Zero a user's payable balance with a balanced compensating
   *  posting. Reason REQUIRED + audit-logged (client 1 Jan 2027:
   *  cleaning seven rows of test/seed data off the Artist balances
   *  page). Amount to write off is computed server-side from the
   *  current ledger balance — the client has no say in it, so admin
   *  can't underpay by accident and leave residue. */
  @Roles("admin")
  @Post(":ownerId/writeoff")
  async writeoff(
    @Req() req: AuthenticatedRequest,
    @Param("ownerId") ownerId: string,
    @Body(new ZodValidationPipe(writeoffSchemaEarly)) body: WriteoffBodyEarly,
  ): Promise<{ zeroedRupees: number }> {
    try {
      const { zeroedPaise } = await writeOffPayableBalance(this.db, {
        userId: ownerId,
        accountType: body.accountType,
        adminId: req.authUser.uid,
        reason: body.reason,
      });
      return { zeroedRupees: zeroedPaise / 100 };
    } catch (error) {
      if (error instanceof PayableWriteOffError) {
        throw new ConflictException({
          type: "about:blank",
          title: error.message,
          status: 409,
          code: "writeoff_rejected",
        });
      }
      throw error;
    }
  }

  /** Admin-only — full bank details for a specific user so admin can
   *  actually do the NEFT/IMPS transfer. Profile exposes only the
   *  masked account number everywhere else. Audit-logged as PII
   *  access. Returns null on every field if the user has no bank
   *  details saved. Client flag 2 Jan 2027: "How should I do payment
   *  when I can't see the bank account number or IFSC info?" */
  @Roles("admin")
  @Get(":ownerId/bank-details")
  async bankDetails(
    @Req() req: AuthenticatedRequest,
    @Param("ownerId") ownerId: string,
  ): Promise<{
    accountNumber: string | null;
    ifsc: string | null;
    holderName: string | null;
  }> {
    // Read each field INDEPENDENTLY. getBankDetailsForPayout returns
    // null if ANY one is missing (it's built for RazorpayX which
    // needs all three) — which meant a user who saved account+IFSC
    // but not holder-name showed up as "incomplete" in the admin
    // dialog. For an admin doing a manual NEFT, partial details are
    // still useful. Client 2 Jan 2027: Sai Mudhiraj had a saved
    // payout account (approved) with account ••••7921 + IFSC
    // FDRL0007777 but no holder name, and the dialog refused to
    // show anything.
    const [profileSnap, financialSnap] = await Promise.all([
      this.db.doc(`users/${ownerId}/profile/data`).get(),
      this.db.doc(`users/${ownerId}/financial/data`).get(),
    ]);
    const profile = profileSnap.data() as
      | {
          ifsc?: string | null;
          bankHolderName?: string | null;
          aadhaarVerification?: { verifiedName?: string | null } | null;
        }
      | undefined;
    const financial = financialSnap.data() as
      | { bankAccountEncrypted?: string | null }
      | undefined;
    const ifsc = profile?.ifsc?.trim() || null;
    // Prefer the explicitly-saved bankHolderName (user typed it against
    // their bank account); fall back to the Aadhaar-verified name so
    // admin still sees a trustworthy name to match the transfer receipt
    // against. The user row's display name is a weaker fallback
    // (anyone can type anything there), so only use it if neither of
    // the first two is present.
    const holderName =
      profile?.bankHolderName?.trim() ||
      profile?.aadhaarVerification?.verifiedName?.trim() ||
      null;
    const encrypted = financial?.bankAccountEncrypted ?? null;
    const accountNumber = encrypted ? decryptField(encrypted) : null;

    void this.db
      .collection("auditLog")
      .add({
        adminId: req.authUser.uid,
        action: "bank_details.revealed",
        entityType: "user",
        entityId: ownerId,
        entityLabel: null,
        detail: {
          hasAccount: !!accountNumber,
          hasIfsc: !!ifsc,
          hasHolder: !!holderName,
        },
        createdAt: new Date(),
      })
      .catch(() => {});

    return { accountNumber, ifsc, holderName };
  }

  /** The ledger entries that add up to a user's balance on the given
   *  account — the "where did this money come from" drawer. Client
   *  flag 1 Jan 2027: admin saw ₹1,12,320 owed to a user and
   *  couldn't tell if it was from real sales or test data. */
  @Roles("admin")
  @Get(":ownerId/transactions")
  async transactions(
    @Param("ownerId") ownerId: string,
    @Query("accountType") accountTypeRaw?: string,
  ): Promise<{ transactions: PayableAccountTransaction[] }> {
    const accountType = parseBalanceAccountType(accountTypeRaw);
    const transactions = await listPayableAccountTransactionsForAdmin(this.db, accountType, ownerId);
    return { transactions };
  }
}

const balanceAccountTypes = ["artist_payable", "aggregator_payable", "oeuvre_artist_payable"] as const;
type BalanceAccountType = (typeof balanceAccountTypes)[number];

function parseBalanceAccountType(raw: string | undefined): BalanceAccountType {
  const value = raw ?? "artist_payable";
  if (!balanceAccountTypes.includes(value as BalanceAccountType)) {
    throw new ConflictException({
      type: "about:blank",
      title: `accountType must be one of ${balanceAccountTypes.join(", ")}`,
      status: 400,
      code: "invalid_account_type",
    });
  }
  return value as BalanceAccountType;
}

const pushPayoutSchema = z
  .object({
    userId: z.string().min(1),
    accountType: z.enum(balanceAccountTypes),
    amountPaise: z.number().int().positive(),
    reference: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
type PushPayoutBody = z.infer<typeof pushPayoutSchema>;

@Controller("v1/admin/payouts")
export class AdminPushPayoutController {
  private readonly pushLogger = new Logger(AdminPushPayoutController.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly emails: Emails,
  ) {}

  /**
   * Admin pushes a payout for the named user + account. One atomic
   * step — the ledger discharges and the withdrawal row lands in
   * `completed` in the same transaction, no separate request/approve
   * dance. The NEFT/IMPS reference the admin typed (after doing the
   * bank transfer manually) is recorded in providerUtr so the
   * completion email includes it.
   *
   * Min-withdrawal rate does NOT apply here — admin is exercising
   * discretion (year-end cleanup, small-balance sweep). KYC and
   * balance checks still run.
   */
  @Roles("admin")
  @Post("push")
  async push(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(pushPayoutSchema)) body: PushPayoutBody,
  ): Promise<{ withdrawalId: string; transactionId: string }> {
    let result: { withdrawalId: string; transactionId: string };
    try {
      result = await pushWithdrawalAsAdmin(this.db, {
        userId: body.userId,
        accountType: body.accountType,
        amountPaise: body.amountPaise,
        adminId: req.authUser.uid,
        reference: body.reference ?? null,
      });
    } catch (error) {
      // Log the raw cause so Railway logs name the real problem even
      // when rethrow wraps it. Admin-only route; no customer sees this.
      this.pushLogger.error(
        `push payout failed for ${body.userId} (${body.accountType}, ₹${body.amountPaise / 100}): ` +
          (error instanceof Error ? error.stack ?? error.message : String(error)),
      );
      rethrow(error);
    }
    // Completion email — same template as the approve path, best-effort,
    // never blocks the response. NEFT reference is stored on the doc
    // (providerUtr) but not yet rendered in the mail template; that's a
    // follow-up once the "push" volume justifies it.
    if (body.accountType === "oeuvre_artist_payable") {
      void this.emails
        .oeuvreWithdrawalDecided({
          withdrawalId: result.withdrawalId,
          userId: body.userId,
          amountPaise: body.amountPaise,
          approved: true,
        })
        .catch(this.emails.swallow("oeuvre withdrawal mail"));
    } else {
      void this.emails
        .withdrawalDecided({
          withdrawalId: result.withdrawalId,
          userId: body.userId,
          amountPaise: body.amountPaise,
          approved: true,
        })
        .catch(this.emails.swallow("withdrawal mail"));
    }
    return result;
  }
}
