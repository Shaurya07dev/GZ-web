# GalleryZone — Money Model

**Audience:** Backend engineers touching ledger, settlement, or any
checkout / reservation path. Written to satisfy audit 13.2 — the code
in `packages/domain/settlement.ts` and `packages/db/ledger-repository.ts`
had the primitives but no prose explanation.

## Core idea

Every rupee that moves through GalleryZone is a posting on a
double-entry ledger. Every API call that moves money writes a BALANCED
set of postings (the sum of amountPaise across a single business event
is always zero) inside a Firestore transaction. There is no way to
credit one account without debiting another, and there is no path that
bypasses the ledger — `postLedgerEntries` is the only writer.

A posting that sums to anything other than zero is rejected
server-side by `assertBalanced()` in `ledger-repository.ts`. The
Postgres version of this backend relied on a `CONSTRAINT TRIGGER` for
the same guarantee; Firestore has no triggers, so the assertion runs
in-process on every write.

## Account types

Defined in `packages/domain/settlement.ts`:

| Account type | Owner | Purpose |
| --- | --- | --- |
| `gateway_escrow` | null (singleton) | Money captured by Razorpay, before it's been earned by anyone. |
| `aggregator_payable` | aggregator uid | Wallet balance an aggregator can withdraw. |
| `aggregator_held` | aggregator uid | Advance locked against a specific holding; moves to `aggregator_payable` on a sale. |
| `artist_payable` | artist uid | Settlement owed to an artist. |
| `platform_revenue` | null | GalleryZone's residual — the difference between what the buyer paid and what everyone else gets. Absorbs coupons and delivery pass-through. |

Accounts auto-create on first use (`getOrCreateAccountId`). `ownerId`
is `null` for singletons (`gateway_escrow`, `platform_revenue`) and
the uid of the user for per-user types.

## Invariants

1. **Balanced postings.** Every business event writes postings whose
   `amountPaise` sum to zero. Enforced by `assertBalanced()` on both
   the caller's static input and inside the transaction after the
   decider function runs.

2. **Idempotency by key.** Each posting's Firestore doc id is
   `${idempotencyPrefix}:${index}` and written with `tx.create()`,
   not `tx.set()`. A replay (webhook retry, user-double-click) throws
   `ALREADY_EXISTS` and leaves the ledger untouched.

3. **One writer.** Only `postLedgerEntries` writes `ledgerEntries`
   docs. No controller or helper may add a direct `.set()` — this is
   what lets the balanced invariant be a hard guarantee rather than a
   hope.

4. **`platform_revenue` is the residual.** It is computed as
   `displayPrice - artistPayable - aggregatorCommission - deliveryCost
   - couponDiscount`. If it's negative, something is wrong (a
   posting's math broke); `settlement.ts`'s random-sequence check
   (`check:settlement`) covers 7000 balanced-ledger scenarios across
   1000 random orderings every CI run.

5. **Reconciliation.** The stamped `SettlementDoc.platformRevenuePaise`
   must equal the sum of `platform_revenue` ledger entries for the
   same window. `reconcilePlatformRevenue` (`packages/db/ledger-reconciliation.ts`)
   compares them and is exposed at `GET /v1/admin/settlements/reconciliation`.
   A nonzero delta is a bug, not a rounding artefact — paise ints
   throughout, no floats.

## The two major flows

### Marketplace sale (artist → buyer)

1. Buyer pays Razorpay. Webhook captures.
2. `markOrderPaid` posts: `gateway_escrow` += totalPaid;
   `artist_payable` -= artistAmount; `platform_revenue` -= residual.
   Delivery charge goes to platform_revenue as pass-through.
3. After release window, admin marks settlement processed. Payout
   transfers from `artist_payable` out of band (bank transfer or
   RazorpayX); the ledger stamps the exit with a `-artistAmount`
   posting to `artist_payable` balanced by an increase in
   `gateway_escrow` (the money we already held).

### Aggregator reservation (holding → eventual sale or return)

Each step below is a single balanced posting set.

1. **Finalize reservation intent.** Buyer pays advance+deposit to
   Razorpay. `finalizeReservationIntent` posts
   `aggregatorHoldPostings`: `gateway_escrow` += payment;
   `aggregator_held` -= advance; `aggregator_payable` -= deposit
   (refundable). A lost-race finalize flips to `needs_refund` instead;
   the retry sweep in `holding-expiry.ts` drains stuck refunds every
   15 minutes via the Razorpay refund API.

2. **Hold during display window.** No ledger movement. 30-day clock
   starts from `receivedAt` (not `assignedAt`), driven by the
   Shiprocket "delivered" webhook.

3. **Sale at the gallery.** `postAggregatorSale` posts: sale price
   splits between `artist_payable` and `aggregator_payable`
   (commission released); `aggregator_held` releases; delivery
   deposit reverses.

4. **Unsold return.** `returnHolding` posts
   `aggregatorReturnPostings`: `aggregator_held` releases back to
   `aggregator_payable`; delivery deposit is forfeited to
   `platform_revenue`.

## Rate-config and version pinning

Every price uses `PricingRates` from the currently-active
`RateConfigVersionDoc`. `FirestoreRateConfigStore.getActiveVersion()`
pins the first result PER-INSTANCE so a single checkout request can
never see two different `platformMarkupPercent` values mid-flight
(audit 7.2). Admins rotate rates by proposing + approving a new
version; the previous version stays readable for historical reads of
older orders.

## What's NOT on the ledger

- Firebase Auth tokens, session cache (`shiprocketSessions`,
  `ewayBillSessions`): server-side caches only.
- Tax invoice / delivery challan / purchase bill snapshots: PDFs
  rendered from frozen OrderDoc / HoldingDoc fields. They're the
  compliance artefact; the ledger is the money truth.
- Shipping cost: appears on the ledger as part of
  `platform_revenue`'s pass-through math (the buyer paid for it; the
  courier's bill is paid outside the ledger via the Shiprocket
  wallet). Delivery deposit on aggregator holdings is different — it
  IS on the ledger because we hold it as refundable.

## When touching this

1. Never write to `ledgerEntries` directly. Always go through
   `postLedgerEntries`.
2. Write a `check:*` test covering any new posting arrangement — add
   it to `backend/packages/domain/src/settlement.check.ts`.
3. If you change a posting's math, update
   `reconcilePlatformRevenue` and this doc.
4. The audit log (`auditLog` collection) is separate — admin actions
   write there, not to the ledger.
