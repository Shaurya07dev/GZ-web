// RazorpayX adapter — the send-money side of Razorpay's APIs. Separate
// product, separate endpoint, separate credentials from the regular
// Razorpay checkout client in razorpay.ts.
//
// Flow for a single payout:
//   1. Upsert a Contact (the artist).
//   2. Upsert a Fund Account (their bank) linked to that Contact.
//   3. Create a Payout against that Fund Account from our virtual
//      account (RAZORPAYX_ACCOUNT_NUMBER).
//
// The payout returns immediately with `status: "queued" | "processing"`;
// it reaches "processed" | "reversed" | "failed" asynchronously and the
// webhook tells us when. We also record the referenceId we sent so a
// retry doesn't double-send.
//
// Amounts are PAISE on both sides.
//
// Disabled (null credentials) when the keys aren't set; callers answer
// 503 in that case rather than the process refusing to boot. This mirrors
// the Razorpay checkout client's optional-credential pattern so a
// RazorpayX outage never blocks the collection side.

import { Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import type { AppEnv } from "@galleryzone/config";
import { razorpayWebhookSignature, signaturesMatch } from "@galleryzone/domain";
import { ENV } from "../db.module.ts";

const BASE_URL = "https://api.razorpay.com/v1";

export interface RazorpayxContact {
  id: string;
  name: string;
  email: string | null;
  contact: string | null;
  type: string;
  reference_id: string | null;
  active: boolean;
}

export interface RazorpayxFundAccount {
  id: string;
  contact_id: string;
  account_type: "bank_account" | "vpa";
  bank_account: {
    name: string;
    ifsc: string;
    account_number: string;
  } | null;
  active: boolean;
}

/**
 * The Razorpay Payouts API answers with these statuses:
 *   - "queued": accepted by RazorpayX, hasn't tried the beneficiary bank yet
 *   - "pending" | "scheduled": transit states
 *   - "processing": sent to RBI / beneficiary bank
 *   - "processed": money has left RazorpayX; UTR is final
 *   - "rejected": RazorpayX refused (insufficient balance, invalid fund account)
 *   - "reversed": beneficiary bank bounced it; balance credited back to our account
 *   - "failed": terminal technical failure
 */
export interface RazorpayxPayout {
  id: string;
  entity: "payout";
  fund_account_id: string;
  amount: number;
  currency: string;
  mode: "IMPS" | "NEFT" | "RTGS" | "UPI" | "card";
  purpose: string;
  reference_id: string | null;
  narration: string | null;
  status:
    | "queued"
    | "pending"
    | "scheduled"
    | "processing"
    | "processed"
    | "rejected"
    | "reversed"
    | "failed";
  utr: string | null;
  failure_reason: string | null;
  created_at: number;
}

@Injectable()
export class RazorpayX {
  private readonly logger = new Logger(RazorpayX.name);
  readonly keyId: string | null;
  private readonly keySecret: string | null;
  readonly accountNumber: string | null;
  private readonly webhookSecret: string | null;

  constructor(@Inject(ENV) env: AppEnv) {
    this.keyId = env.razorpayxKeyId;
    this.keySecret = env.razorpayxKeySecret;
    this.accountNumber = env.razorpayxAccountNumber;
    this.webhookSecret = env.razorpayxWebhookSecret;
    if (!this.keyId || !this.keySecret || !this.accountNumber) {
      this.logger.warn("RAZORPAYX_KEY_ID / KEY_SECRET / ACCOUNT_NUMBER not set — automated payouts unavailable; admin flow falls back to manual bank transfers");
    } else if (!this.webhookSecret) {
      this.logger.warn("RAZORPAYX_WEBHOOK_SECRET not set — payout status updates will not reconcile automatically");
    }
  }

  get enabled(): boolean {
    return Boolean(this.keyId && this.keySecret && this.accountNumber);
  }

  private require(): { keyId: string; keySecret: string; accountNumber: string } {
    if (!this.keyId || !this.keySecret || !this.accountNumber) {
      throw new ServiceUnavailableException({
        type: "about:blank",
        title: "Automated payouts are not configured — do this transfer manually from the Razorpay dashboard and mark it paid out-of-band",
        status: 503,
        code: "payouts_unavailable",
      });
    }
    return { keyId: this.keyId, keySecret: this.keySecret, accountNumber: this.accountNumber };
  }

  private authHeader(): string {
    const { keyId, keySecret } = this.require();
    return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  }

  /** Create a Contact for the beneficiary. `reference_id` MUST be our
   *  stable per-user key — RazorpayX enforces uniqueness on it (first
   *  write wins). A repeated call with the same reference_id for the
   *  same user returns the SAME contact id, which is what we want. */
  async upsertContact(input: {
    userId: string;
    name: string;
    email: string | null;
    phone: string | null;
  }): Promise<RazorpayxContact> {
    // Search by reference_id first — cheaper than a create-then-409
    // dance when the contact already exists.
    const existing = await this.get<{ items: RazorpayxContact[] }>(
      `/contacts?reference_id=${encodeURIComponent(`gz-${input.userId}`)}`,
    );
    if (existing.items.length > 0) return existing.items[0]!;

    return this.post<RazorpayxContact>("/contacts", {
      name: input.name.slice(0, 50),
      email: input.email ?? undefined,
      contact: input.phone ?? undefined,
      type: "vendor",
      reference_id: `gz-${input.userId}`,
      notes: { gzUserId: input.userId },
    });
  }

  /** Create a Fund Account against a Contact. These are append-only on
   *  RazorpayX's side — we never need to update one; a new bank account
   *  is a new fund account. The caller stores the returned id on the
   *  profile so a payout reuses it instead of creating a duplicate. */
  async createFundAccount(input: {
    contactId: string;
    accountHolderName: string;
    accountNumber: string;
    ifsc: string;
  }): Promise<RazorpayxFundAccount> {
    return this.post<RazorpayxFundAccount>("/fund_accounts", {
      contact_id: input.contactId,
      account_type: "bank_account",
      bank_account: {
        name: input.accountHolderName.slice(0, 50),
        ifsc: input.ifsc.toUpperCase(),
        account_number: input.accountNumber,
      },
    });
  }

  /** Create a Payout. RazorpayX idempotency header makes a retry with
   *  the same key return the ORIGINAL payout rather than issuing a
   *  second one — we key by withdrawalId so a transient network error
   *  during approval can be safely retried. */
  async createPayout(input: {
    fundAccountId: string;
    amountPaise: number;
    withdrawalId: string;
    purpose: "payout" | "vendor advance" | "refund" | "cashback";
    narration: string;
  }): Promise<RazorpayxPayout> {
    const { accountNumber } = this.require();
    return this.post<RazorpayxPayout>(
      "/payouts",
      {
        account_number: accountNumber,
        fund_account_id: input.fundAccountId,
        amount: input.amountPaise,
        currency: "INR",
        mode: "IMPS",
        purpose: input.purpose,
        queue_if_low_balance: true,
        reference_id: `gz-withdrawal-${input.withdrawalId}`.slice(0, 40),
        narration: input.narration.slice(0, 30),
        notes: { gzWithdrawalId: input.withdrawalId },
      },
      { idempotencyKey: `gz-withdrawal-${input.withdrawalId}` },
    );
  }

  async fetchPayout(payoutId: string): Promise<RazorpayxPayout> {
    return this.get<RazorpayxPayout>(`/payouts/${encodeURIComponent(payoutId)}`);
  }

  /** `true` iff the X-Razorpay-Signature header matches an HMAC-SHA256
   *  of the raw request body under the webhook secret. */
  verifyWebhookSignature(rawBody: string | Buffer, header: string | undefined): boolean {
    if (!this.webhookSecret) return false;
    const expected = razorpayWebhookSignature(rawBody, this.webhookSecret);
    return signaturesMatch(expected, header);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "GET",
      headers: { Authorization: this.authHeader(), Accept: "application/json" },
    });
    return this.parse<T>(res);
  }

  private async post<T>(
    path: string,
    body: Record<string, unknown>,
    options: { idempotencyKey?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: this.authHeader(),
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (options.idempotencyKey) headers["X-Payout-Idempotency"] = options.idempotencyKey;
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return this.parse<T>(res);
  }

  private async parse<T>(res: Response): Promise<T> {
    const body = (await res.json().catch(() => ({}))) as T & { error?: { description?: string; code?: string } };
    if (!res.ok) {
      const error = body.error;
      const description = error?.description ?? `RazorpayX returned HTTP ${res.status}`;
      this.logger.error(`RazorpayX ${res.status}: ${description} (code=${error?.code ?? "?"})`);
      throw new ServiceUnavailableException({
        type: "about:blank",
        title: `Automated payout failed: ${description}`,
        status: 503,
        code: "razorpayx_error",
        detail: error?.code ?? undefined,
      });
    }
    return body;
  }
}
