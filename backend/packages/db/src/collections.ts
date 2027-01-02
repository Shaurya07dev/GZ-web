// Firestore collection layout — replaces the Drizzle schema/*.ts files
// from the Postgres version. Every collection name + document shape a
// module in this package writes to or reads from is declared here once,
// so the mapping between "what plan.md's data model calls a table" and
// "what Firestore actually calls a collection" stays in one reviewable
// place, the same job schema/*.ts did before.
//
// Design notes carried over from the Postgres schema (see git history for
// the original, fuller comments per field if you need the "why"):
//   - Money is still BIGINT-equivalent: plain `number` in paise, never a
//     float rupee amount.
//   - Append-only collections (statusEvents, ledgerEntries, auditLog) are
//     enforced by firestore.rules (`allow write: if false` for clients) +
//     this package never issuing an update/delete against them itself —
//     there's no DB-level trigger to fall back on the way Postgres's
//     CONSTRAINT TRIGGER was, so this convention is the whole guarantee.
//     Treat any code that updates a doc in one of these collections as a
//     bug. ownershipEvents is the one exception: a transfer is one doc
//     whose status moves pending -> accepted | cancelled (ownership.ts is
//     the only writer, via transferStateMachine); once settled it is
//     immutable, and it is never deleted.
//   - artistPricePaise lives in a `pricing` subcollection under each
//     artwork doc, never on the artwork doc itself — see firestore.rules'
//     own comment on why.

import type {
  ArtworkStatus,
  TransferStatus,
  HoldingStatus,
  OrderStatus,
  PenaltyStatus,
  ResaleListingStatus,
  ReviewStatus,
  SettlementStatus,
  ShipmentStatus,
  WithdrawalStatus,
} from "@galleryzone/domain";

export const userRoleValues = ["artist", "aggregator", "customer", "admin", "oeuvre"] as const;
export type UserRole = (typeof userRoleValues)[number];

export const userStatusValues = ["pending", "active", "suspended", "blocked", "deleted"] as const;
export type UserStatus = (typeof userStatusValues)[number];

export type RoleGrant = "platform_admin" | "finance_admin" | "moderation_admin";
export type ListingType = "marketplace_only" | "aggregator_only" | "marketplace_and_aggregator";
export const artworkRarityValues = ["R", "U", "O", "S", "G"] as const;
export type ArtworkRarity = (typeof artworkRarityValues)[number];

/**
 * Standard used to be "N" (Normal); documents ranked before the rename still
 * carry it. Returns null for anything else — publicRank() applies the General
 * fallback for buyer-facing display, admin screens show it as unranked.
 */
export function normalizeRarity(value: string | null | undefined): ArtworkRarity | null {
  if (value === "N") return "S";
  return (artworkRarityValues as readonly string[]).includes(value ?? "") ? (value as ArtworkRarity) : null;
}

/**
 * The rank a buyer sees. Every piece shows one: approval encourages setting
 * R/U/O/S, but anything unranked (or ranked before this field existed) reads
 * as "General" (G) on buyer-facing surfaces so cards never render without a
 * stamp. Admin screens use normalizeRarity, so they still show it as unranked.
 */
export function publicRank(value: string | null | undefined): ArtworkRarity {
  return normalizeRarity(value) ?? "G";
}

// --- Collection name constants -------------------------------------------------
// Firestore has no schema enforcement, so these constants are the only
// thing stopping a typo from silently creating collection "artwork"
// alongside the real "artworks".

export const Collections = {
  users: "users",
  publicProfiles: "publicProfiles",
  addresses: "addresses",
  artworks: "artworks",
  artworkNfc: "artworkNfc",
  categories: "categories",
  externalSalePenalties: "externalSalePenalties",
  physicalCoaRequests: "physicalCoaRequests",
  orders: "orders",
  payments: "payments",
  walletTopups: "walletTopups",
  earlyAccessEmails: "earlyAccessEmails",
  ledgerAccounts: "ledgerAccounts",
  ledgerEntries: "ledgerEntries",
  settlements: "settlements",
  withdrawalRequests: "withdrawalRequests",
  /** One doc per payout account. Every transaction that spends its balance reads and writes it, so two collide. */
  withdrawalLocks: "withdrawalLocks",
  /** The same, one per artwork, for starting a manual ownership transfer. */
  ownershipTransferLocks: "ownershipTransferLocks",
  aggregatorHoldings: "aggregatorHoldings",
  aggregatorSales: "aggregatorSales",
  gallerySpaces: "gallerySpaces",
  buyerInvites: "buyerInvites",
  auditLog: "auditLog",
  /** Pending Secure ID sessions, mapping a verification_id back to the user who started it. */
  verificationSessions: "verificationSessions",
  disputes: "disputes",
  rateConfigVersions: "rateConfigVersions",
  messageThreads: "messageThreads",
  broadcasts: "broadcasts",
  enquiries: "enquiries",
  artistReviews: "artistReviews",
  resaleListings: "resaleListings",
  artistSales: "artistSales",
  supportTickets: "supportTickets",
  /** User-filed bug reports from the "Report an issue" button in the
   *  header. Separate from supportTickets because bugs have a fixed
   *  category taxonomy and get triaged by engineering, not support. */
  bugReports: "bugReports",
  /** Razorpay captures that landed AFTER we already cancelled the
   *  order (buyer closed the sheet fast, our /abandon raced the
   *  webhook). Each row is money sitting in Razorpay with no paid
   *  order to attach it to — admin reconciles via refund or
   *  reinstate. Written from the webhook catch path so an operator
   *  sees these on the admin page rather than digging through logs. */
  orphanPayments: "orphanPayments",
  /** Money-side bookkeeping that failed after a sale and needs a person to square it (BH-19). */
  reconciliationFlags: "reconciliation_flags",
  artistConnections: "artistConnections",
  affiliateProducts: "affiliateProducts",
  blogs: "blogs",
  holdingReports: "holdingReports",
  reservationIntents: "reservationIntents",
  /** Monotonic invoice-number counters, one doc per fiscal year (`FY2026-27`). */
  invoiceCounters: "invoiceCounters",
  /** Monotonic counter for Oeuvre registration-fee invoice numbers
   *  (`GZO-R-26-27-000001`). One doc per fiscal year. Separate from
   *  invoiceCounters because Oeuvre registration fees are a distinct
   *  service invoice series from the marketplace product invoices —
   *  keeping them in their own counter means the sequence stays clean
   *  per product and a marketplace-volume surge can't skip numbers
   *  in the Oeuvre series or vice versa. Added 1 Jan 2027. */
  oeuvreRegistrationInvoiceCounters: "oeuvreRegistrationInvoiceCounters",
  /** Monotonic counter for Oeuvre transfer-fee invoice numbers
   *  (`GZO-T-26-27-000001`). Separate doc from the registration
   *  counter so the two Oeuvre service-invoice series don't share
   *  numbering. Added 2 Jan 2027. */
  oeuvreTransferFeeInvoiceCounters: "oeuvreTransferFeeInvoiceCounters",
  /** Monotonic delivery-challan counter, one doc per fiscal year.
   *  Separate from invoiceCounters because Rule 55 challans have their
   *  own numbering series ("GZ/DC/26-27/000001") distinct from the GST
   *  invoice series. Added 22 Nov 2026 so every non-sale Shiprocket leg
   *  (artist→aggregator, aggregator→artist return, rotation) ships with
   *  the legally required document. */
  deliveryChallanCounters: "deliveryChallanCounters",
  /** Monotonic payment-voucher counter (Rule 52 purchase-cum-payment
   *  bills GZ issues to the artist when releasing their settlement).
   *  Own series "GZ/PV/26-27/000001" distinct from tax invoices and
   *  delivery challans. Added 22 Nov 2026 — artist pays nothing for
   *  this doc but it's legally required when paying an unregistered
   *  supplier. */
  paymentVoucherCounters: "paymentVoucherCounters",
  /** Monotonic aggregator-commission-invoice counter — the self-invoice
   *  GZ generates on behalf of the aggregator for their tier share of
   *  the markup pool on a facilitated counter sale (MOU Clause 9.6
   *  v2026.4). Own series "GZ/AC/26-27/000001" distinct from tax
   *  invoices, delivery challans and payment vouchers. Added 22 Nov
   *  2026. The aggregator agrees to the invoice contents in-portal;
   *  acceptance timestamp + IP is stamped on the snapshot. */
  aggregatorCommissionInvoiceCounters: "aggregatorCommissionInvoiceCounters",
  /**
   * Account-wide uniqueness index for personally-identifying fields:
   * email, phone, PAN, GSTIN, bank account number, Aadhaar. One doc per
   * claimed value — doc id is `${scope}:${normalisedValue}` for
   * non-sensitive scopes, `${scope}:${sha256(value)}` for sensitive
   * ones (bankAccount, aadhaar) so Firestore exports don't leak the
   * raw value. Enforced transactionally — see
   * packages/db/src/unique-identifiers.ts.
   */
  uniqueIdentifiers: "uniqueIdentifiers",
  /**
   * Masters India (WhiteBooks GSP) e-way bill session cache. One doc
   * per `(gstin, mode)` tuple — the session is a server-side
   * authorization at WhiteBooks keyed on the headers + warm-up call.
   * Expires after ~6 hours; `expiresAt` is the Timestamp before which
   * no fresh authenticate call is needed. Prevents every outbound
   * request from re-authenticating (NIC rate-limits that).
   */
  ewayBillSessions: "ewayBillSessions",
  /**
   * Cached Shiprocket auth tokens, keyed by a config fingerprint so a
   * swap of credentials in Railway env invalidates the cache cleanly.
   * Persists across restarts so the first post-restart booking doesn't
   * eat a ~500ms /auth/login round-trip. Audit 11.2.
   */
  shiprocketSessions: "shiprocketSessions",
  /**
   * Audit trail for every e-way bill API call we make — one row per
   * attempt (success OR failure), keyed by autoID. Admin
   * `/admin/eway-bills` reads from this collection to show the full
   * history, retry failed bills, and cancel/extend existing ones. The
   * challan's `ewayBill` snapshot carries the SUCCESS result; this
   * collection carries the attempt log including failures.
   */
  ewayBillEvents: "ewayBillEvents",
  aggregatorRemittances: "aggregatorRemittances",
  /** Per-user shopping cart doc (one per uid). */
  carts: "carts",
  /**
   * Short-lived hold on a one-of-a-kind artwork while a buyer walks to
   * Razorpay. One doc per artworkId. Added 16 Nov 2026 to prevent two
   * buyers racing to pay for the same original: whoever reserves first
   * has ~10 minutes to complete payment, everyone else sees a "reserved
   * by another collector" notice. Expired docs get cleared lazily by
   * createOrder's own transaction.
   */
  artworkReservations: "artworkReservations",
  /**
   * Per-user wishlist (saved artworks). One doc per uid, same shape as
   * carts: owned by the user, read/write only by them. Added 8 Nov 2026 —
   * client-only wishlist on web+mobile was not syncing across devices.
   */
  wishlists: "wishlists",
  /**
   * Per-user follows (artist IDs the user subscribes to). One doc per uid.
   * Added 8 Nov 2026 alongside wishlists for the same reason.
   */
  follows: "follows",
  /**
   * Email + phone one-time passwords (OTP). Doc id is the hashed identifier
   * (email or `+91XXXXXXXXXX`), so a second request for the same identifier
   * replaces the pending code and takes its attempt count with it.
   */
  otps: "otps",
  /**
   * Admin-created marketplace discount codes. Doc id is the lowercased
   * code so the lookup is a direct `get()` — codes are case-insensitive
   * by convention (e.g. "DIWALI25" and "diwali25" are the same coupon).
   * Discount is absorbed by platform_revenue; artist payouts never move.
   */
  coupons: "coupons",
  /**
   * Oeuvre (self-custody collector platform, galleryzone.art) — one
   * row per artwork a user has registered in their personal collection.
   * Separate from the marketplace `artworks` collection so the two
   * products stay cleanly decoupled (an oeuvre piece never appears in
   * the marketplace feed; a marketplace piece never crosses over to
   * self-custody). See docs/OEUVRE_PLAN.md. Added 15 Dec 2026, Phase 1.
   */
  oeuvreArtworks: "oeuvre_artworks",
  /**
   * Public-readable passport doc keyed by passportId. What the NFC/QR
   * scan resolves to for an oeuvre piece — shows current owner display
   * name + the full chain of past owners. Mirror of marketplace
   * `artworkNfc` but for self-custody.
   */
  oeuvrePassports: "oeuvre_passports",
  /**
   * Server-only NFC tag state for oeuvre pieces (UID, link/lock
   * timestamps, 48h/5d/7d reminder stamps). Backend-only — never
   * exposed to the client.
   */
  oeuvreNfc: "oeuvre_nfc",
  /**
   * Ownership transfer requests between two oeuvre users. 30-day
   * expiry; status moves pending → accepted|rejected|expired|cancelled.
   */
  oeuvreTransfers: "oeuvre_transfers",
  /**
   * Oeuvre resale settlement ledger. One row per captured resale fee —
   * the 5% split into 2% artist royalty + 3% platform, pinned at
   * capture time so a later rate change doesn't rewrite history.
   */
  oeuvreSettlements: "oeuvre_settlements",
} as const;

// Subcollection path helpers — Firestore subcollections are addressed as
// `${parentCollection}/${parentId}/${subcollectionName}`, not a top-level
// constant, so these are functions rather than strings.
export const artworkPricingCol = (artworkId: string) => `artworks/${artworkId}/pricing`;
export const artworkImagesCol = (artworkId: string) => `artworks/${artworkId}/images`;
export const artworkStatusEventsCol = (artworkId: string) => `artworks/${artworkId}/statusEvents`;
export const artworkOwnershipEventsCol = (artworkId: string) => `artworks/${artworkId}/ownershipEvents`;
export const orderStatusEventsCol = (orderId: string) => `orders/${orderId}/statusEvents`;

/** Per-coupon redemption ledger. */
export const couponRedemptionsCol = (code: string) => `coupons/${code}/redemptions`;
export const userProfileCol = (userId: string) => `users/${userId}/profile`;
export const userFinancialCol = (userId: string) => `users/${userId}/financial`;

// --- Document shapes ---------------------------------------------------------

export interface UserDoc {
  firebaseUid: string; // == the Firestore doc ID for this collection
  role: UserRole;
  status: UserStatus;
  name: string;
  email: string;
  phone: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  lastLoginAt: FirebaseFirestore.Timestamp | null;
  roleGrants: string[]; // RoleGrant values, kept as string[] for forward-compat with a grant not yet in the RoleGrant union
  /**
   * Roles this account is additionally allowed to use on top of its
   * primary `role`. Multi-role users (e.g. a marketplace artist who
   * also opted into Oeuvre self-custody) have ["oeuvre", ...] here;
   * the mode-switcher in the app reads this to decide which surfaces
   * to show. Absent on legacy single-role accounts — read as
   * `roles ?? [role]` so callers can always iterate. Added 15 Dec 2026
   * alongside the Oeuvre platform launch. Audit 11.3.
   */
  roles?: UserRole[];
  /**
   * Artists who are listing on GalleryZone through an external platform
   * rather than directly — the "TR" (technology-register) partners. Admin
   * sets this by hand; it drives a small TR badge in the admin console so
   * internal views can tell partner-sourced artists from native ones.
   * Optional for backward compatibility with user docs written before the
   * field existed — absent reads as false.
   */
  externalArtist?: boolean;
  /**
   * Set when the signed-up user has entered the 6-digit code sent to their
   * email. Firebase Auth's own emailVerified flag is only flipped when the
   * user clicks a one-time magic link, which we no longer send; this is the
   * app-level truth. Owner directive 3 Nov 2026.
   */
  emailVerifiedAt?: FirebaseFirestore.Timestamp | null;
  /**
   * Set when the user has entered the 6-digit code sent via MSG91 SMS to the
   * phone number on this account. The number itself is on `phone`. Separate
   * from `emailVerifiedAt` because the two steps are independent.
   */
  phoneVerifiedAt?: FirebaseFirestore.Timestamp | null;
}

/**
 * One machine identity/registry check, kept for the admin who decides and for
 * any later audit. Written by verification.ts; read by the admin panes.
 */
export interface VerificationEvidence {
  /** Which check produced this: "cashfree_gstin" | "cashfree_digilocker". */
  provider: string;
  outcome: "valid" | "invalid" | "failed";
  /** Cashfree's reference, so a result can be traced back in their dashboard. */
  referenceId: string | null;
  /** The name the registry or DigiLocker returned, for the admin to compare against the artist's own. */
  verifiedName: string | null;
  detail: Record<string, unknown> | null;
  checkedAt: FirebaseFirestore.Timestamp;
  /** When the provider says the event happened (its signed webhook timestamp), so a replayed or late older event can't overwrite a newer outcome. */
  eventAtMs?: number | null;
}

export type TourId = "customer" | "artist" | "aggregator" | "admin";

export interface ProfileDoc {
  bio: string | null;
  profileImageUrl: string | null;
  headline: string | null;
  location: string | null;
  instagram: string | null;
  website: string | null;
  pan: string | null;
  gstin: string | null;
  gstStatus: ReviewStatus | null;
  aadhaarStatus: ReviewStatus | null;
  /** The reviewer's reason for the latest rejection, shown to the applicant; null once approved. */
  gstReviewNote?: string | null;
  aadhaarReviewNote?: string | null;
  /** Onboarding tours finished, by tour → the step-set version seen, so a revised tour shows again. */
  toursCompleted?: Partial<Record<TourId, number>>;
  aadhaarMasked: string | null;
  /**
   * What Cashfree Secure ID said, if it was ever asked. Evidence for the admin
   * who decides gstStatus/aadhaarStatus — never an approval in itself
   * (verification.ts explains why).
   */
  gstVerification?: VerificationEvidence | null;
  aadhaarVerification?: VerificationEvidence | null;
  bankAccountMasked: string | null;
  ifsc: string | null;
  /** Account holder name on the bank account — needed by RazorpayX's
   *  createFundAccount, and shown to the admin so they can verify the
   *  payout destination. Optional on pre-18 Dec 2026 docs; new writes
   *  from .art / mobile profile save this. */
  bankHolderName?: string | null;
  /** RazorpayX identifiers cached on the profile so a payout doesn't
   *  create a new contact + fund account every time. Cleared when the
   *  bank account changes (bankAccountMasked write path) so a payout
   *  to the new account correctly creates a new fund account id.
   *  Null (or absent) when RazorpayX hasn't been used for this user. */
  razorpayxContactId?: string | null;
  razorpayxFundAccountId?: string | null;
  /**
   * Payout approval — distinct from KYC. Set to "submitted" automatically
   * every time bank account OR IFSC changes (profiles.ts). Admin approves
   * or rejects via /v1/admin/moderation/payout. An artist can only be paid
   * out when this is "approved". Client flag 19 Nov 2026: KYC approval
   * previously covered everything, which meant an admin could mark a KYC
   * approved without ever confirming the payout destination.
   */
  payoutStatus?: ReviewStatus | null;
  /** Rejection reason from the admin, shown to the artist until they resubmit. */
  payoutReviewNote?: string | null;
  pickupLine1: string | null;
  pickupLine2: string | null;
  pickupCity: string | null;
  pickupState: string | null;
  pickupPincode: string | null;
  /** ISO 3166-1 alpha-2 country code. Null on profiles written before
   *  the field existed — those are all Indian and read as "IN". */
  pickupCountry: string | null;
  /**
   * The Shiprocket pickup-location nickname registered for this artist.
   * Each artist is their own Shiprocket warehouse so the courier is
   * routed to THEIR studio, not GalleryZone HQ. Lazy-created on first
   * sale inside `ensureArtistPickupNickname` (apps/api/src/shiprocket-
   * booking.ts). Null until their first order's booking runs. Clear
   * this field + re-register if the artist's pickup address changes.
   * Added 16 Nov 2026 after a live order went out routed to HQ.
   */
  shiprocketPickupNickname?: string | null;
  /**
   * When Shiprocket first accepted the addpickup registration for this
   * nickname. Set by registerUserPickupLocation() right after a
   * successful or already-existed response. Absent means we haven't
   * attempted registration yet — not the same as "unverified"; see
   * shiprocketPickupVerifiedAt. Added 15 Dec 2026 to surface stuck
   * pickups to admin before shipment time (soft-launch day 1 painpoint:
   * artist's pickup address was still UNVERIFIED on Shiprocket when
   * the first shipment tried, courier rejected, PICKUP EXCEPTION).
   */
  shiprocketPickupRegisteredAt?: FirebaseFirestore.Timestamp | null;
  /**
   * When an admin confirmed (via the Shiprocket dashboard's OTP flow)
   * that this pickup address is verified. Null until verified —
   * registered-but-unverified addresses will cause PICKUP EXCEPTION
   * when a courier attempts pickup. Shiprocket's OTP flow is
   * dashboard-only (no public API), so an admin triggers verification
   * on their side and then marks it here via
   * POST /v1/admin/users/:id/pickup-verified. Audit surface:
   * /admin/people shows a ⚠ badge next to any registered-but-
   * unverified artist/aggregator.
   */
  shiprocketPickupVerifiedAt?: FirebaseFirestore.Timestamp | null;
  earningsAbove5L: boolean;
  socialProofVideoUrl: string | null;
  companyName: string | null;
  /**
   * GalleryZone's own 0–10 rating of this artist, set by hand by an admin.
   * One of the three factors in the composite score the artist sees on their
   * dashboard (customer rating + profile completion + this). Admin-only
   * input; never shown to buyers. Null until an admin has rated them.
   */
  galleryzoneRating?: number | null;
  /** Per-channel notification opt-outs. Absent = everything opted in, which
   *  is the safe default for a transactional-only sender. Audit §8. */
  notificationPreferences?: NotificationPreferences;
}

/**
 * What the user has opted out of. Transactional emails (order paid, password
 * reset, settlement failed) ignore these — they're legally/operationally
 * required. Only marketing-adjacent categories (abandoned cart, promotions)
 * check them.
 */
export interface NotificationPreferences {
  /** Reminder when the buyer has pieces sitting in their cart for 24h+. */
  abandonedCart?: boolean;
  /** Platform-wide announcements, new-artist drops, feature releases. */
  marketing?: boolean;
  /** Weekly digest of marketplace activity (artist/aggregator only). */
  weeklyDigest?: boolean;
  /** Push notifications on registered devices for any category. */
  pushEnabled?: boolean;
  /** Account and order updates on WhatsApp. Off until the person confirms their number, where they are told about it. */
  whatsappEnabled?: boolean;
}

/**
 * Live device tokens for FCM. One doc per device, under
 * users/{uid}/fcmTokens/{token}. We keep the token itself as the doc id so
 * registering the same token twice is a no-op. Audit §8.
 */
export interface FcmTokenDoc {
  token: string;
  platform: "ios" | "android" | "web";
  deviceLabel: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  lastSeenAt: FirebaseFirestore.Timestamp;
}

export const userFcmTokensCol = (userId: string) => `users/${userId}/fcmTokens`;

export interface FinancialDoc {
  bankAccountEncrypted: string | null;
  /** SHA-256 of the bank account number (same input the
   *  uniqueIdentifiers doc id uses) so an update can release the
   *  previous claim without storing the raw number anywhere.
   *  Absent on docs written before this field was added — treat
   *  null and undefined the same. Audit 4.3. */
  bankAccountHash?: string | null;
}

export interface PublicProfileDoc {
  name: string;
  headline: string | null;
  bio: string | null;
  location: string | null;
  profileImageUrl: string | null;
  /** Public portfolio URL. Optional because profiles created before this
   * projection existed do not carry it yet. */
  website?: string | null;
  /** Public behind-the-scenes proof video. Instagram remains private. */
  socialProofVideoUrl?: string | null;
  /** Public verification projection; optional on legacy documents. */
  tier1SocialMedia?: boolean;
  tier2ArtistAgreement?: boolean;
  tier3FirstSale?: boolean;
}

export interface AddressDoc {
  userId: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export interface ArtworkDoc {
  productCode: string;
  artistId: string;
  title: string;
  description: string;
  category: string;
  medium: string;
  dimensions: string | null;
  yearCreated: number | null;
  artworkType: string | null;
  listingType: ListingType;
  rarityType: ArtworkRarity | null;
  coaCertificateNumber: string | null;
  /** When the certificate number was issued (coa.ts). Null until then. */
  coaIssuedAt: FirebaseFirestore.Timestamp | null;
  /**
   * The NFC chip on this piece (nfc.ts, NFC_IMPLEMENTATION.md §3): unlinked
   * (both null), linked-unlocked (linkedAt), linked-locked (both; irreversible).
   * firestore.rules lets ANYONE read this document, so it carries only the
   * timestamps. The chip's UID and the admin override note live in
   * artworkNfc/{artworkId}, which no client can read — the doc requires the UID
   * to reach only the artist, the holding aggregator and admins.
   * Pieces from before the feature have neither field until the migration
   * script runs, so reads treat a missing one as null.
   */
  nfcLinkedAt: FirebaseFirestore.Timestamp | null;
  nfcLockedAt: FirebaseFirestore.Timestamp | null;
  /** Admin escape hatch for dispatching a piece whose tag is not locked (legacy pieces). The reason is in artworkNfc and the audit log. */
  nfcShipmentGateOverrideAt?: FirebaseFirestore.Timestamp | null;
  insuranceNumber: string | null;
  insuranceStatus: ReviewStatus | null;
  /** Artist opted into transit insurance (MOU §10). Absent on older docs = false. */
  insuranceOpted?: boolean;
  /** Painting-only sub-classification (e.g. "Abstract"). */
  paintingStyle?: string | null;
  /**
   * Marked exclusive to GalleryZone at submission — the piece is a one-of-a-
   * kind original and the artist agrees not to sell it on any other platform.
   * Set once at submit; the backend refuses patches that try to clear it (a
   * one-way flag). Absent on older docs = false.
   */
  exclusive?: boolean;
  /** Shipping/packaging facts the artist declares at submission. */
  physical?: ArtworkPhysical | null;
  editableUntil: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  /** Denormalised read model (listing-projection.ts). Absent on docs written before it existed — reindex fills it. */
  listing?: ListingProjection;
  /**
   * Admin-set pin-to-top deadline. When this is in the future, the piece
   * floats above the rest of the marketplace grid, sorted by this field
   * descending then createdAt descending. Cleared by setting to null;
   * expires naturally when the deadline passes. Independent of status —
   * pinning a sold piece is pointless but not forbidden. 16 Nov 2026.
   */
  promotedUntil?: FirebaseFirestore.Timestamp | null;
}

/**
 * The private half of an artwork's NFC state, at artworkNfc/{artworkId}. Server-only
 * (the catch-all rule denies clients), the same reason the artist's price lives in
 * a pricing document and not on the artwork. Absent until a tag is first linked.
 */
export interface ArtworkNfcDoc {
  /** 7-byte chip UID, lowercase hex, no separators. Null after an admin unlink. */
  tagUid: string | null;
  shipmentGateOverrideReason: string | null;
  shipmentGateOverrideBy: string | null;
  /** Reminder emails to lock a linked-but-unlocked tag, so each goes out once per link (nfc-reminders.ts). */
  reminder48hAt?: FirebaseFirestore.Timestamp | null;
  reminder5dAt?: FirebaseFirestore.Timestamp | null;
  reminder7dAt?: FirebaseFirestore.Timestamp | null;
}

export interface ArtworkPhysical {
  weightKg: number | null;
  framing: string | null;
  format: string | null;
  hangingHardwareIncluded: boolean;
  packagingConfirmed: boolean;
}

/** Mirrors listing-projection.ts's ListingProjection (declared here to avoid an import cycle).
 *
 *  NOTE (audit 8.4): `displayPricePaise` here is a DERIVED
 *  DENORMALIZATION — the single source of truth is
 *  artworks/{id}/pricing/data.artistPricePaise + the active
 *  rate-config's platformMarkupPercent. refreshListing() is the
 *  only writer; it recomputes from the SoT on every status / price
 *  change. Readers that need the exact money a buyer will pay (order
 *  creation, checkout settlement, aggregator finalize) MUST read
 *  pricing/data directly — the listing field exists for marketplace
 *  browsing (unauth reads that can't see the pricing subcollection)
 *  and nothing else. */
export interface ListingProjection {
  status: ArtworkStatus;
  onMarketplace: boolean;
  displayPricePaise: number;
  artistName: string;
  /** From publicProfiles/{artistId}.location — an artwork has no location of its own. */
  artistLocation: string | null;
  /** Parsed from `dimensions` ("24 x 36 in") into small/medium/large by area; null when unparseable. */
  sizeBand: "small" | "medium" | "large" | null;
  coverImageUrl: string | null;
  coverThumbnailUrl: string | null;
  /** Every photo, cover first (up to 8), so a list card can be swiped through without a request per piece.
   *  Absent on listings written before 18 Nov 2026 until they are rebuilt (reindexAllListings). */
  images?: { url: string; thumbnailUrl: string | null }[];
  imageCount: number;
  updatedAt: FirebaseFirestore.Timestamp;
}

/** Lives at artworkPricingCol(id)/data — never spread into ArtworkDoc's public fields. */
export interface ArtworkPricingDoc {
  artistId: string; // duplicated so firestore.rules can check ownership without a second get()
  artistPricePaise: number;
}

export interface ArtworkImageDoc {
  url: string;
  thumbnailUrl: string | null;
  altText: string | null;
  sortOrder: number;
  storagePath: string;
}

export interface ArtworkStatusEventDoc {
  status: ArtworkStatus;
  changedBy: string | null;
  reason: string | null;
  changedAt: FirebaseFirestore.Timestamp;
}

/**
 * One transfer of legal ownership (or time-boxed display rights) of an
 * artwork. The CURRENT owner is a projection (latest accepted `ownership`
 * event's toUserId, else the artist) — never a field on ArtworkDoc.
 * Sale-triggered transfers (orderId set) are written already-accepted when
 * the order is paid; manual ones start pending and need the recipient.
 */
export interface OwnershipEventDoc {
  kind: "ownership" | "display";
  status: TransferStatus;
  fromUserId: string | null;
  toUserId: string | null;
  /** Manual transfers: the invited recipient before they have an account. Never on the public passport. */
  toEmail: string | null;
  /** Display-name snapshots so the passport needs no user reads (and no PII lookups). */
  fromName: string;
  toName: string;
  /** Set on sale-triggered transfers; makes the payment hook idempotent. */
  orderId: string | null;
  initiatedAt: FirebaseFirestore.Timestamp;
  acceptedAt: FirebaseFirestore.Timestamp | null;
  cancelledAt: FirebaseFirestore.Timestamp | null;
  /** Display transfers: the date the display period opens on. Null for
   *  ownership events, and for older display events that pre-date explicit
   *  start dates (fall back to acceptedAt / initiatedAt on read). */
  displayStartsAt: FirebaseFirestore.Timestamp | null;
  displayEndsAt: FirebaseFirestore.Timestamp | null;
  displayEndedAt: FirebaseFirestore.Timestamp | null;
  /**
   * Resale royalty fields (ownership kind only). What the sender declared
   * the piece is changing hands for, the split (2% artist, 3% platform),
   * the GST on the fee (18%), and the total the sender pays through our
   * gateway. Null on display transfers and on sale-triggered events (the
   * marketplace order already carried its own fee). Older ownership
   * events that pre-date this field are null too; the admin screen treats
   * null the same as 0 for display purposes.
   */
  givingPricePaise?: number | null;
  royaltyPaise?: number | null;
  platformFeeNetPaise?: number | null;
  feeGstPaise?: number | null;
  feeTotalPaise?: number | null;
  /** Razorpay order id for the sender's fee payment. */
  feeProviderOrderId?: string | null;
  /** Captured payment id when the webhook (or verify) marks it paid. */
  feeProviderPaymentId?: string | null;
  feePaidAt?: FirebaseFirestore.Timestamp | null;
  /** The settlement doc that carries the 2% royalty owed to the artist. */
  royaltySettlementId?: string | null;
}

export interface CategoryDoc {
  name: string;
  slug: string;
}

/**
 * An Amazon product GalleryZone recommends, earning a commission on the sale.
 * `url` is the affiliate link exactly as Amazon issued it (it carries the
 * associate tag), so a click is always attributed. No price or rating is
 * stored: the Associates policy allows showing those only from Amazon's own
 * API, refreshed daily, and a stale price shown as current breaks it.
 * Images are Amazon's own CDN URLs, served from Amazon, never re-hosted.
 */
export interface AffiliateProductDoc {
  url: string;
  asin: string | null;
  title: string;
  brand: string | null;
  category: string;
  images: string[];
  active: boolean;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface ExternalSalePenaltyDoc {
  artworkId: string;
  amountPaise: number;
  status: PenaltyStatus;
  createdAt: FirebaseFirestore.Timestamp;
  decidedAt: FirebaseFirestore.Timestamp | null;
  decisionNote: string | null;
  settledAt: FirebaseFirestore.Timestamp | null;
}

export interface PhysicalCoaRequestDoc {
  artworkId: string;
  requestedByUserId: string;
  requestedAt: FirebaseFirestore.Timestamp;
  deliveryLine1: string;
  deliveryCity: string;
  deliveryState: string;
  deliveryPincode: string;
  status: "requested" | "dispatched";
  dispatchedAt: FirebaseFirestore.Timestamp | null;
  courierRef: string | null;
}

/**
 * Snapshot of the live ShipRocket serviceability quote at order-creation time.
 * Null when ShipRocket was unavailable / no serviceable courier / dev-mode;
 * the UI uses `null` to render an "estimated — final at dispatch" badge next
 * to the delivery line. Added 2026-10-30; older orders carry no field at all.
 */
export interface OrderShippingQuote {
  carrier: string;
  ratePaise: number;
  courierCompanyId: number;
  estimatedDeliveryDays: number | null;
}

export interface OrderPacking {
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
  photoUrls: string[];
}

export interface OrderDoc {
  artworkId: string;
  customerId: string;
  addressId: string;
  displayPricePaise: number;
  gstPaise: number;
  deliveryChargePaise: number;
  convenienceFeePaise: number;
  /** 18% service GST on the convenience fee — zero while that fee is zero. */
  convenienceGstPaise: number;
  totalPaise: number;
  status: OrderStatus;
  rateConfigVersionId: string;
  /** Live ShipRocket quote this delivery charge was based on, or null if the flat fallback was used. */
  shippingQuote?: OrderShippingQuote | null;
  /** The artist and their price when the buyer's total was fixed. The sale settles on these, never
   *  on the live price, which the artist may still edit. Absent on orders created before 2026-10-30. */
  artistId?: string;
  artistPricePaise?: number;
  createdAt: FirebaseFirestore.Timestamp;
  /** Tax-invoice snapshot — stamped on first PDF request and never rewritten,
   *  so the invoice number and tax split stay stable regardless of later rate
   *  changes or buyer-address edits. Audit §9. */
  invoice?: InvoiceSnapshot | null;
  /** Delivery-challan snapshot stamped on the SHIPMENT leg from artist
   *  studio to the buyer (marketplace sale) or aggregator venue to the
   *  buyer (aggregator sale). Movement with a sale still needs the tax
   *  invoice attached; the challan is complementary and kept for
   *  internal records. For non-sale legs (artist→aggregator rotation,
   *  returns) see AggregatorHoldingDoc.deliveryChallan. */
  deliveryChallan?: DeliveryChallanSnapshot | null;
  /** Rule 52 purchase-cum-payment bill — stamped at the moment admin
   *  releases the artist's settlement for this order. Carries the
   *  final paid-out amount, the deductions (TDS, convenience,
   *  technology, service GST, delivery, platform facilitation), and
   *  the artist's unregistered/registered status. Downloaded by the
   *  artist from their payouts page + by admin from the settlement
   *  queue. Frozen once stamped. 22 Nov 2026. */
  purchaseBill?: PurchaseBillSnapshot | null;
  /** Set by markOrderRefunded when admin issues a Razorpay refund. The
   *  order status is also moved to "cancelled" in the same write. Absent on
   *  orders that were never refunded. Added 8 Nov 2026. */
  refundedAt?: FirebaseFirestore.Timestamp | null;
  providerRefundId?: string | null;
  refundReason?: string | null;
  /** When the sale settled: set once, in the same transaction that posts the ledger. */
  settledAt?: FirebaseFirestore.Timestamp | null;
  /** Why a captured payment was not settled (status "paid_conflict"), in words the buyer can read. */
  conflictReason?: string | null;
  conflictAt?: FirebaseFirestore.Timestamp | null;
  /** How the automatic refund of a conflicted payment stands: Razorpay's own status, "pending"
   *  until we have asked, "failed" when our call failed (a person must refund it), or
   *  "not_required" when no money was captured. The refund id is in providerRefundId. */
  refundStatus?: string | null;
  /** Live Shiprocket stage for the artist → buyer leg. Null until
   *  bookOutboundOrderShipment has booked the shipment. The webhook
   *  advances it (pickup → in_transit → out_for_delivery → delivered)
   *  and the status machine moves Order.status in lockstep. 9 Nov 2026. */
  shiprocketStage?: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  shiprocketTrackingId?: string | null;
  shiprocketCarrier?: string | null;
  shiprocketTrackedAt?: FirebaseFirestore.Timestamp | null;
  /** The courier's last status as sent (`current_status`, `current_status_id`). */
  shiprocketStatus?: string | null;
  shiprocketStatusId?: string | null;
  /** NDR, RTO, lost, ... from the webhook. Kept apart from `status` so an
   *  exception never rewinds it; null when the shipment is on track. */
  fulfilmentException?: "ndr" | "rto" | "rto_delivered" | "lost" | "damaged" | "pickup_failed" | "delayed" | null;
  /** The courier was called off so the order could be refunded (BH-15); nothing books it again. */
  shiprocketCancelledAt?: FirebaseFirestore.Timestamp | null;
  /** An admin booked this courier outside the API, so only they can call it off. */
  courierBookedByHand?: boolean;
  /** ShipRocket's ids for the booked shipment; cancelling takes their order id. */
  shiprocketOrderId?: number | null;
  shiprocketShipmentId?: number | null;
  /** ShipRocket has the order but no courier is coming yet; a retry carries on from there. */
  courierPending?: boolean;
  /** Held while one caller is booking the courier or refunding the order, so no one else can. */
  bookingClaimedUntil?: FirebaseFirestore.Timestamp | null;
  /** What the artist entered at Ready to ship. Never in a buyer's view (order-listings.ts). */
  packing?: OrderPacking | null;
  /** The courier's label. It carries the artist's address: never in a buyer's view. */
  shiprocketLabelUrl?: string | null;
  /** As ShipRocket sends it ("2026-12-15 12:41:22", IST). */
  pickupScheduledDate?: string | null;
  /** "2026-12-19": the pickup day plus the quoted courier days. */
  estimatedDeliveryDate?: string | null;
  /** No courier is coming and retries won't fix it: an admin retries or enters an AWB (BH-13). */
  bookingFailed?: boolean;
  /** Permanent `order-<state>/<orderId>` keys of the status notices the
   *  courier webhook has already sent, so a repeat never notifies again. */
  notificationKeys?: string[];
  /** Admin-created discount code the buyer applied at checkout, lowercased
   *  to match the coupons/{code} doc id. Absent when no code was used. */
  couponCode?: string | null;
  /** The discount this coupon took off the customer total. Paise.
   *  GalleryZone's platform revenue absorbs it — artist/aggregator
   *  payouts are untouched. Absent when no coupon was used. */
  couponDiscountPaise?: number | null;
}

/** One row of the tax invoice — item name, HSN/SAC, taxable value, rate,
 *  and the GST split the invoice chose for the whole supply. Intra-state
 *  rows carry cgstPaise + sgstPaise; inter-state rows carry igstPaise.
 *  Lines with gstRatePercent = 0 are pass-through (no GST collected on
 *  the buyer, e.g. shipping handled as pure-agent reimbursement). */
export interface InvoiceLine {
  description: string;
  /** HSN for goods (8 digits), SAC for services (6 digits). */
  hsnOrSac: string;
  qty: number;
  /** Pre-tax unit price in paise. */
  unitPricePaise: number;
  /** qty × unitPricePaise. Pre-tax taxable value for this row. */
  taxablePaise: number;
  /** 0, 5, 12, 18, 28. 0 = non-taxable pass-through on the invoice. */
  gstRatePercent: 0 | 5 | 12 | 18 | 28;
  /** Intra-state only. Half of the line's GST (rounding remainder lands on sgst). */
  cgstPaise?: number;
  /** Intra-state only. Labelled SGST by default; relabelled UTGST on the
   *  PDF when the seller is in a UT-without-legislature (see
   *  `InvoiceSnapshot.usesUtgst`). */
  sgstPaise?: number;
  /** Inter-state only. Full GST amount for this row. */
  igstPaise?: number;
}

/** Lives on the order doc so the invoice number can't drift across reads. */
export interface InvoiceSnapshot {
  /** Human-readable invoice number, e.g. "GZ/26-27/000001". Globally unique. */
  number: string;
  /** Fiscal year the counter was drawn from, e.g. "FY2026-27". */
  fiscalYear: string;
  /** Issuer letterhead — GalleryZone itself. The invoice is issued by
   *  GalleryZone (the marketplace / payment collector); the artist who
   *  owns the piece appears separately under `soldBy`. */
  seller: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    gstin: string | null;
    stateCode: string;
  };
  /** The artist who actually sold the art piece — printed as "Sold By"
   *  on the invoice, with their PAN and (when registered) GSTIN. All
   *  fields are frozen at stamp time: later profile edits never change
   *  what was printed. Optional only to cover any order from before this
   *  field was introduced (20 Nov 2026). */
  soldBy?: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    /** Two-letter postal abbreviation, e.g. "TS". */
    stateCode: string;
    /** Official two-digit GST state code, e.g. "36" (Telangana). */
    numericCode: string;
    pan: string | null;
    gstin: string | null;
  };
  /** Buyer identity + place of supply frozen at stamp time. */
  buyer: {
    name: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    /** Buyer's GSTIN when the supply is B2B — pulled from their profile
     *  at stamp time. Null when the buyer has no GSTIN on file. */
    gstin?: string | null;
  };
  /** Buyer-visible order id and the moment they placed it — the invoice
   *  shows both alongside the invoice number/date so the buyer can tie
   *  the invoice back to the order they placed. */
  orderNumber?: string;
  orderDate?: FirebaseFirestore.Timestamp;
  /** Razorpay (or future gateway) payment capture details, frozen onto
   *  the snapshot so the "Payment Transaction ID / Date & Time / Mode"
   *  footer never drifts away from what the buyer actually paid. */
  payment?: {
    transactionId: string | null;
    method: string | null;
    paidAt: FirebaseFirestore.Timestamp | null;
  };
  /** Place of delivery (the buyer's shipping-address state) — for goods
   *  the same as `placeOfSupply`, but kept as a distinct field in case a
   *  future bill-to vs ship-to divergence has to be printed separately. */
  placeOfDelivery?: {
    state: string;
    numericCode: string;
    code: string;
  };
  /** How the GST was split in total across every line. Intra-state carries
   *  cgst + sgst; inter-state carries igst. The per-line amounts in
   *  `lines[]` sum to this (inter-state igst == sum of line igsts; intra
   *  cgst/sgst likewise), so an accountant can audit top-down or line-up.
   *  Older snapshots written before per-line breakdown may omit `lines`. */
  taxBreakdown:
    | { kind: "intra_state"; cgstPaise: number; sgstPaise: number }
    | { kind: "inter_state"; igstPaise: number };
  /** Per-line breakdown. Optional on pre-November-2026 invoices. */
  lines?: InvoiceLine[];
  /** True when the seller is a union territory *without* its own
   *  legislature (Chandigarh, Ladakh, A&N, Lakshadweep, DN&DD): the PDF
   *  then labels the sgst halves as UTGST. SGST states leave it false. */
  usesUtgst?: boolean;
  /** Place of supply per Rule 46: for goods, the state the delivery is
   *  made in (i.e. the buyer address). Optional on older snapshots. */
  placeOfSupply?: {
    state: string;
    /** Official two-digit GST code, e.g. "36" for Telangana. */
    numericCode: string;
    /** Postal abbreviation, e.g. "TS". */
    code: string;
  };
  issuedAt: FirebaseFirestore.Timestamp;
  /** E-way bill stamped on the invoice when the marketplace order
   *  value is ≥ ₹50,000 and the shipment leg has no delivery challan
   *  (artist→buyer uses the tax invoice as the shipping document).
   *  Absent on sub-threshold orders and on orders written before the
   *  invoice-EWB stamping path existed. Audit 1.1. */
  ewayBill?: {
    number: string;
    generatedAt: FirebaseFirestore.Timestamp;
    validUntil: FirebaseFirestore.Timestamp;
  } | null;
}

export interface InvoiceCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

/** Delivery Challan line item (one artwork per challan in practice;
 *  shape is an array so a future multi-piece consignment doesn't need
 *  a schema migration). */
export interface DeliveryChallanLine {
  /** Artwork master id (ART-XXXXXX). */
  artworkId: string;
  title: string;
  artistName: string;
  medium: string | null;
  /** HSN for art is "9701". */
  hsn: string;
  qty: number;
  /** "No." by default. */
  unit: string;
  /** Artist's own price in paise (what GZ would pay if sold at base). */
  artistValuePaise: number;
  /** Listed selling price in paise — the "provisional" declared value
   *  used by insurers and NIC e-way bill. Marked-up from artist value
   *  by the platform commission layer. */
  provisionalValuePaise: number;
}

/** Party on a delivery challan — consignor (GalleryZone), dispatched-
 *  from (artist studio or aggregator venue), or consignee (aggregator
 *  venue or artist studio for returns). Frozen at stamp time. */
export interface DeliveryChallanParty {
  legalName: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  pincode: string;
  /** Postal abbreviation like "TS". Null when state isn't resolvable. */
  stateCode: string | null;
  /** GSTIN when registered; null prints as "Unregistered". */
  gstin: string | null;
}

/** Why the consignment is moving. CGST-recognised vocabulary. */
export type DeliveryChallanReason =
  | "sale_on_approval"
  | "exhibition_display"
  | "return_of_goods"
  | "job_work";

/** Mode of transport, maps 1:1 to NIC e-way bill portal values. */
export type DeliveryChallanTransportMode =
  | "Road"
  | "Rail"
  | "Air"
  | "Ship"
  | "Courier";

/** Lives on OrderDoc or AggregatorHoldingDoc so the challan number
 *  can't drift across reads. Rule 55 requires in-transit documentation
 *  for every goods movement that isn't a supply (display, rotation,
 *  returns); the snapshot is what Shiprocket's courier physically
 *  carries in the parcel. */
export interface DeliveryChallanSnapshot {
  /** "GZ/DC/26-27/000001". Globally unique per fiscal year. */
  number: string;
  fiscalYear: string;
  /** When the challan was first stamped. */
  challanDate: FirebaseFirestore.Timestamp;
  /** Which of the three physical copies this render is for. Shiprocket
   *  gets Duplicate (for transporter); consignor keeps Triplicate;
   *  consignee signs Original on receipt. We stamp once and render the
   *  requested copy on demand. */
  copyLabel: "Original" | "Duplicate" | "Triplicate";
  reason: DeliveryChallanReason;
  /** 6-month display-and-approval deadline per GST Section 31(7). Null
   *  on return legs where no further deadline applies. */
  returnDeadline: FirebaseFirestore.Timestamp | null;
  /** Shorter current window — e.g. aggregator placement of 30 days,
   *  distinct from the overall 6-month cycle. */
  currentDeadline: FirebaseFirestore.Timestamp | null;
  /** E-Way Bill Part A — filled by our ClearTax integration (Phase 2).
   *  All fields null today; renderer prints "NA" when number is null. */
  ewayBill: {
    /** 12-digit EWB number from NIC via ClearTax, or null. */
    number: string | null;
    generatedAt: FirebaseFirestore.Timestamp | null;
    validUntil: FirebaseFirestore.Timestamp | null;
  };
  transport: {
    mode: DeliveryChallanTransportMode;
    transporterName: string;
    /** Vehicle registration, AWB number, or docket number. */
    vehicleOrDocket: string;
  };
  /** Consignor / Billed-From — always GalleryZone (the issuing party). */
  consignor: DeliveryChallanParty;
  /** Physical origin where the courier picks up (artist studio for the
   *  artist→aggregator leg; aggregator venue for returns). */
  dispatchedFrom: DeliveryChallanParty;
  /** Delivery destination (aggregator venue; artist studio for
   *  returns). */
  consignee: DeliveryChallanParty;
  items: DeliveryChallanLine[];
  /** Optional free-text instructions ("fragile, do not stack"). */
  notes?: string | null;
}

/** Fiscal-year counter for the delivery-challan numbering series.
 *  Same shape as InvoiceCounterDoc but a separate collection since
 *  the two series are legally distinct. */
export interface DeliveryChallanCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

/** GalleryZone's own identity on a payment voucher — the registered
 *  recipient/payer that's issuing the voucher to the artist. Separate
 *  from `SellerIdentity` only because this schema file can't import
 *  types from the apps layer (one-way dependency). Mirrors the shape
 *  exactly. */
export interface PurchaseBillPayer {
  legalName: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  pincode: string;
  gstin: string;
  stateCode: string;
  pan: string;
}

/** The artist being paid. GST status is a literal string ("Unregistered
 *  (Below Threshold)" or a GSTIN, etc.) because Rule 52 wants it
 *  printed verbatim, not computed on the render side. */
export interface PurchaseBillPayee {
  fullName: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  pincode: string;
  pan: string | null;
  phone: string | null;
  gstStatus: string;
}

/** Line 1 context — the artwork the payout is against. */
export interface PurchaseBillArtwork {
  id: string;
  title: string;
  medium: string | null;
  /** Always "9701" today (art HSN). Snapshot anyway in case we ever
   *  sell other HSN categories. */
  hsn: string;
}

/** Lives on OrderDoc. Stamped on the artist-settlement release path
 *  and never rewritten. Every field is frozen because Rule 52 payment
 *  vouchers participate in the artist's GST / income-tax filings; a
 *  later profile edit must not back-date the record. */
export interface PurchaseBillSnapshot {
  /** "GZ/PV/26-27/000001". Globally unique per fiscal year. */
  number: string;
  fiscalYear: string;
  /** "marketplace" → only TDS + platform-facilitation deductions.
   *  "aggregator" → adds Convenience (SAC 998599), Technology
   *  (SAC 998319), Service GST @18%, Delivery deductions. */
  channel: "marketplace" | "aggregator";
  voucherDate: FirebaseFirestore.Timestamp;
  /** NEFT / UPI / Cheque / RTGS / Wallet — stamped from the actual
   *  payout rail at release time. */
  paymentMode: "NEFT" | "RTGS" | "UPI" | "Cheque" | "Wallet";
  /** Bank UTR or RazorpayX payout id — audit trail for the artist. */
  paymentRef: string;
  /** Buyer-side order id the payout is against. */
  orderNumber: string;
  /** The customer tax invoice number that corresponds to this payout.
   *  Null if the order hasn't had its tax invoice downloaded yet
   *  (stamp happens on first invoice download); rare in practice. */
  customerInvoiceNumber: string | null;
  payer: PurchaseBillPayer;
  payee: PurchaseBillPayee;
  artwork: PurchaseBillArtwork;
  /** Aggregator venue name when channel === "aggregator" — printed as
   *  context on Line 1. */
  soldViaAggregator?: string | null;
  /** All amounts in paise. Mirrors the renderer's shape 1:1 so the
   *  stamp function can hand the snapshot straight to the renderer. */
  amounts: {
    artistPayoutShare: number;
    tds: number;
    platformFacilitation: number;
    convenience: number;
    convenienceGst: number;
    technology: number;
    technologyGst: number;
    otherCharges: number;
    otherChargesGst: number;
    delivery: number;
    rcmGst: number;
    netPayable: number;
  };
  /** Supply classification (payer state vs payee state) for the service
   *  rows. True → half-split (CGST + SGST), false → IGST single. */
  intraState: boolean;
  issuedAt: FirebaseFirestore.Timestamp;
}

/** Fiscal-year counter for the payment-voucher series. */
export interface PaymentVoucherCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

/** Fiscal-year counter for the aggregator-commission-invoice series
 *  ("GZ/AC/26-27/000001"). One doc per fiscal year; sequence is
 *  allocated in a Firestore transaction, same pattern as invoices and
 *  payment vouchers. */
export interface AggregatorCommissionInvoiceCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

/**
 * Server-side session created on WhiteBooks by an authenticate warm-up
 * call. Doc id = `${gstin}:${mode}` so sandbox + production never share
 * a row. Reused by every subsequent API call until `expiresAt` passes,
 * after which the next caller re-authenticates.
 */
export interface EwayBillSessionDoc {
  gstin: string;
  mode: "sandbox" | "production";
  authenticatedAt: FirebaseFirestore.Timestamp;
  /** NIC EWB sessions are 6 hours (360 minutes). We stamp a 15-minute
   *  safety buffer, re-authenticating at the 5h45m mark. */
  expiresAt: FirebaseFirestore.Timestamp;
}

/**
 * One row per API attempt — success or failure — against the Masters
 * India e-way bill endpoint. Admin audit trail + the source of truth
 * for the /admin/eway-bills retry/cancel/extend screen.
 */
export interface EwayBillEventDoc {
  /** Which internal doc this attempt relates to. */
  subject:
    | { kind: "order_shipment"; orderId: string }
    | { kind: "holding_inbound"; holdingId: string }
    | { kind: "holding_return"; holdingId: string };
  /** The WhiteBooks endpoint called ("genewaybill", "canewb", etc). */
  endpoint: string;
  action: "generate" | "cancel" | "extend" | "update_transporter" | "get";
  requestAt: FirebaseFirestore.Timestamp;
  /** The uid of the admin who initiated this attempt, or null for
   *  server-initiated (shipment-booking) attempts. */
  initiatedBy: string | null;
  /** The HTTP status + the NIC `status_cd` ("1" = success). */
  httpStatus: number;
  statusCd: string | null;
  /** On success: the e-way bill number issued. Null on failure. */
  ewbNo: string | null;
  /** On success: generated-at timestamp returned by WhiteBooks
   *  (string per NIC — stored verbatim for audit). Null on failure. */
  generatedAt: string | null;
  /** On success: valid-until timestamp returned. Null on failure. */
  validUntil: string | null;
  /** On failure: NIC error code + message. */
  errorCode: string | null;
  errorMessage: string | null;
  /** The REDACTED outbound body (no secrets). Kept small for admin
   *  debugging; full requests are in Sentry breadcrumbs if needed. */
  requestSummary: Record<string, unknown>;
  /** The RAW response body. Kept so a post-mortem can reconstruct what
   *  NIC said without re-calling. Size-limited to 8 KB — truncated
   *  responses include `truncated: true`. */
  responseSnippet: string;
}

/**
 * Snapshot of an aggregator commission tax invoice — the self-invoice
 * GalleryZone generates on behalf of the aggregator for their tier
 * share of the markup pool (MOU 9.6 v2026.4). Stored on the aggregator
 * sale doc; the renderer in the api layer owns the "live" Date-based
 * shape and this type is the Firestore-Timestamp variant written to
 * disk.
 *
 * Idempotent — once stamped the fields never change except for the
 * `acceptance` block, which is written by the aggregator tapping
 * "I agree" in the settlement portal.
 */
export interface AggregatorCommissionInvoiceDocSnapshot {
  number: string;
  fiscalYear: string;
  issuedAt: FirebaseFirestore.Timestamp;
  dueDate: FirebaseFirestore.Timestamp;
  servicePeriod: {
    from: FirebaseFirestore.Timestamp;
    to: FirebaseFirestore.Timestamp;
  };
  aggregator: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    stateCode: string;
    numericCode: string;
    phone: string | null;
    email: string | null;
    pan: string | null;
    gstin: string | null;
  };
  billedTo: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    gstin: string;
    stateCode: string;
    pan: string;
  };
  sale: {
    artworkId: string;
    artworkTitle: string;
    artistName: string;
    medium: string | null;
    customerInvoiceNumber: string;
    saleDate: FirebaseFirestore.Timestamp;
    listedSellingPaise: number;
    artistPaise: number;
  };
  commercialShare: {
    tier: 1 | 2 | 3;
    tierPercent: 20 | 35 | 50;
    markupPoolPaise: number;
    grossInclusivePaise: number;
  };
  taxBreakdown:
    | { kind: "intra_state"; taxablePaise: number; cgstPaise: number; sgstPaise: number; ratePercent: 18 }
    | { kind: "inter_state"; taxablePaise: number; igstPaise: number; ratePercent: 18 }
    | { kind: "unregistered"; taxablePaise: number; ratePercent: 0 };
  /** Null until the aggregator presses "I agree" — the PDF still
   *  renders, but with a "Pending acceptance" badge in place of the
   *  signature block. */
  acceptance: {
    acceptedAt: FirebaseFirestore.Timestamp;
    acceptedByIp: string;
    acceptedByUserAgent: string;
  } | null;
}

export interface OrderStatusEventDoc {
  status: OrderStatus;
  changedAt: FirebaseFirestore.Timestamp;
  /** A raw Shiprocket scan (id keyed on AWB, status id and scan time), kept
   *  for ops and off the buyer's timeline. `status` is the order's status
   *  after the scan. */
  courierEvent?: boolean;
}

export interface PaymentDoc {
  orderId: string;
  provider: string;
  providerPaymentId: string | null;
  /** The gateway's own order id (Razorpay generates its own `order_...`), set when a checkout session is opened. */
  providerOrderId?: string | null;
  method: string | null;
  amountPaise: number;
  idempotencyKey: string;
  status: string;
  rawWebhookPayload: unknown;
  /**
   * Razorpay's ACTUAL gateway fee for this specific payment, straight from the
   * `payment.captured` webhook (`payload.payment.entity.fee`). Varies by
   * instrument: UPI 0, debit <₹2k 0.4%, credit 2%, international 3%, etc. We
   * previously estimated a flat 2% + 18% GST at checkout — these fields let
   * the invoice (and admin reconciliation) show the true number.
   * Null on simulated / pre-capture / older payment docs that pre-date this field.
   */
  gatewayFeeActualPaise?: number | null;
  /** The GST Razorpay charged on the fee (same payload: `payload.payment.entity.tax`). */
  gatewayFeeGstActualPaise?: number | null;
  createdAt: FirebaseFirestore.Timestamp;
}

/** One gateway top-up of an aggregator's wallet. Server-only: the catch-all rule denies clients. */
export interface WalletTopupDoc {
  userId: string;
  amountPaise: number;
  status: "pending" | "paid" | "failed";
  /** The gateway's own order id (Razorpay generates its own `order_...`), set when checkout opens. */
  providerOrderId: string | null;
  providerPaymentId: string | null;
  method: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  paidAt: FirebaseFirestore.Timestamp | null;
}

export type LedgerAccountType =
  | "artist_payable"
  | "aggregator_payable"
  | "aggregator_held"
  | "customer_wallet"
  | "platform_revenue"
  | "gateway_escrow"
  // Historical: what "gateway_escrow" was called while the gateway was
  // Razorpay. Kept in the union so ledger entries written before the move to
  // Cashfree still read back typed. Nothing writes it any more; scripts/
  // migrate-escrow-account.ts repoints the old docs.
  | "razorpay_escrow"
  | "gst_payable"
  | "tds_payable"
  // Oeuvre (galleryzone.art) artist royalty wallet. Kept SEPARATE from
  // the marketplace `artist_payable` for two reasons: the audit trail
  // for .in-artist settlements stays untouched by Oeuvre resale fees,
  // and Oeuvre uses a lighter payout flow (bank-on-profile instead of
  // the full .in KYC moderation). Added 18 Dec 2026 with the resale
  // royalty rollout.
  | "oeuvre_artist_payable";

export interface LedgerAccountDoc {
  type: LedgerAccountType;
  ownerId: string | null;
}

export interface LedgerEntryDoc {
  transactionId: string;
  accountId: string;
  amountPaise: number;
  reason: string;
  relatedOrderId: string | null;
  relatedHoldingId: string | null;
  idempotencyKey: string; // enforced unique via idempotencyKey-as-doc-ID, see ledger-repository.ts
  createdAt: FirebaseFirestore.Timestamp;
}

export interface SettlementDoc {
  orderId: string | null;
  holdingId: string | null;
  artistId: string;
  artistAmountPaise: number;
  aggregatorCommissionPaise: number | null;
  platformRevenuePaise: number;
  status: SettlementStatus;
  releaseAfter: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  processedAt: FirebaseFirestore.Timestamp | null;
  /**
   * What the settlement pays for. Absent on docs written before this field
   * existed — admin screens read absent as "sale" to stay backward
   * compatible. "artist_royalty" is the 2% owed to the artist on a resale
   * ownership transfer (see `markTransferFeePaid`); `transferId` names the
   * ownership event it came from.
   */
  kind?: "sale" | "artist_royalty";
  transferId?: string | null;
}

export interface WithdrawalRequestDoc {
  userId: string;
  amountPaise: number;
  status: WithdrawalStatus;
  requestedAt: FirebaseFirestore.Timestamp;
  processedAt: FirebaseFirestore.Timestamp | null;
  /** The admin who approved or rejected it. Absent on requests decided before this was recorded. */
  processedBy?: string | null;
  /** Which payable account this withdrawal discharges. Absent on docs
   *  written before 18 Dec 2026 — those were all `artist_payable`,
   *  which is what serialization/queries fall back to when the field
   *  isn't set. Added for Oeuvre (oeuvre_artist_payable) so a user
   *  with balances in multiple accounts gets separate pending-request
   *  bookkeeping per account. */
  accountType?: Extract<LedgerAccountType, "artist_payable" | "aggregator_payable" | "customer_wallet" | "oeuvre_artist_payable">;

  // --- RazorpayX automated-payout fields (18 Dec 2026) ---
  //
  // Populated on approval when RazorpayX is configured AND the
  // accountType is oeuvre_artist_payable (the first automated route).
  // Absent on marketplace payouts, which continue through the manual
  // admin flow — the admin clicks Approve, the ledger discharges, the
  // admin transfers money by hand and marks the row completed.
  //
  // Null values distinguish "automation didn't fire" (null) from
  // "automation fired, got this value back" (string).

  /** RazorpayX's contact id for this user. Reused across payouts. */
  providerContactId?: string | null;
  /** RazorpayX's fund account id — the specific bank account on file.
   *  Changes when the user updates their bank; a new payout to the
   *  new account creates a new fund account id. */
  providerFundAccountId?: string | null;
  /** RazorpayX payout id. Persists through the processing/completed/
   *  reversed/failed transitions so the webhook can match. */
  providerPayoutId?: string | null;
  /** Bank transfer reference number, filled once RazorpayX returns
   *  status: "processed". Shown to the user in the completion email. */
  providerUtr?: string | null;
  /** RazorpayX's failure_reason, filled when a reversal or outright
   *  failure comes back. Surfaces in the admin UI so the admin can
   *  fix the fund account before retrying. */
  providerFailureReason?: string | null;
  /** Timestamp of the last RazorpayX API response we persisted — used
   *  to bound the "stale processing" dashboard check. */
  providerStatusUpdatedAt?: FirebaseFirestore.Timestamp | null;
}

export interface AggregatorHoldingDoc {
  /** Set once a sale or a return has started (holding-claim.ts); the other is then refused. */
  closingAs?: "sale" | "return";
  artworkId: string;
  aggregatorId: string;
  cycleMonth: number;
  advancePercent: number;
  advanceAmountPaise: number;
  deliveryDepositPaise: number | null;
  /** What the customer sees: sellingPricePaise plus GST. */
  displayPricePaise: number;
  /**
   * The price before GST. Month 1: what the aggregator chose when reserving,
   * never below GalleryZone's offer. Later months: GalleryZone's price, fixed.
   * Absent on holdings from before 30 Sep 2026: displayPricePaise less GST.
   */
  sellingPricePaise?: number;
  /** Month 1 only: priced above GalleryZone's offer. Decides when the next aggregator's monthly drops start. Absent = false. */
  appreciated?: boolean;
  /** Priced far enough above the offer (aggregatorPriceWarnRate) that GalleryZone was warned. */
  priceWarning?: boolean;
  assignmentSource: "self_reserved" | "gz_assigned";
  assignedAt: FirebaseFirestore.Timestamp;
  expiresAt: FirebaseFirestore.Timestamp;
  windowExtended: boolean;
  status: HoldingStatus;
  returnedAt: FirebaseFirestore.Timestamp | null;
  /** The latest request to keep the piece past its window. Only the latest is kept; decisions are also in the audit log. */
  extensionRequest?: HoldingExtensionRequest;
  /**
   * Artist -> aggregator inbound shipment, when GalleryZone is routing it
   * through ShipRocket. Mirror of the outbound tracking fields on
   * AggregatorSaleDoc: the stage comes from ShipRocket webhooks. Absent
   * until a shipment has been booked.
   */
  /** Shiprocket's internal shipment id for the inbound leg — what
   *  their `/courier/generate/pickup` endpoint keys on. Stored at
   *  book time so an admin "Retry Pickup" button can fire the API
   *  without having to look up the shipment from the Shiprocket
   *  dashboard first. Absent on holdings booked before this field
   *  existed; admin falls back to raising a ticket on Shiprocket for
   *  those. 15 Dec 2026. */
  inboundShiprocketShipmentId?: number | null;
  /** Shiprocket's internal order id for the inbound leg. Companion to
   *  shipmentId above; the /orders/cancel endpoint takes this one. */
  inboundShiprocketOrderId?: number | null;
  inboundShiprocketStage?: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  /**
   * When the aggregator PHYSICALLY RECEIVED the piece. Stamped by the
   * Shiprocket webhook the moment inboundShiprocketStage flips to
   * "delivered". From that moment the 30-day display window starts
   * ticking (NOT from the reservation / Razorpay capture, which the
   * aggregator had no control over the courier delay for). Null until
   * the parcel arrives — UI shows "Window starts on delivery" during
   * that period. Audit 9.1, 28 Nov 2026. Client-flagged bug.
   */
  receivedAt?: FirebaseFirestore.Timestamp | null;
  inboundTrackingId?: string | null;
  inboundCarrier?: string | null;
  inboundTrackedAt?: FirebaseFirestore.Timestamp | null;
  /** Return leg (aggregator → artist on an unsold return). Set by
   *  bookReturnShipment and advanced by the courier webhook under the
   *  `return-<holdingId>` reference. Absent on holdings that never
   *  returned. 9 Nov 2026. */
  /** Mirror of inboundShiprocketShipmentId for the return leg. */
  returnShiprocketShipmentId?: number | null;
  returnShiprocketOrderId?: number | null;
  returnShiprocketStage?: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  returnTrackingId?: string | null;
  returnCarrier?: string | null;
  returnTrackedAt?: FirebaseFirestore.Timestamp | null;
  /** Artist asked for the piece back (end-of-6-month-listing path). Stamp
   *  so the UI can hide the button while the return is being arranged and
   *  admin can see artist-initiated vs system-return cases in the audit
   *  log. Stamped only AFTER the Razorpay payment is captured (not when
   *  the quote is created) — until then the artist can walk away without
   *  leaving dangling state. 16 Nov 2026. */
  artistReturnRequestedAt?: FirebaseFirestore.Timestamp | null;
  /**
   * Idempotency marker for the day-20 placement reminder. Set once by
   * flagDueDay20Reminders() when the sweep picks the holding up;
   * subsequent sweeps skip it so the aggregator never gets two
   * reminders for the same window. Null / absent = not yet fired.
   */
  day20ReminderSentAt?: FirebaseFirestore.Timestamp | null;
  /** The last return-shipping quote we created for this holding. Kept
   *  so the UI can resume a half-paid attempt without re-quoting, and
   *  so the verify endpoint can tell which order it's verifying. */
  returnRazorpayOrderId?: string | null;
  /** Captured once the artist pays. Audit record for the reverse leg. */
  returnRazorpayPaymentId?: string | null;
  /** The Shiprocket quote this order was priced against. Paise. */
  returnShippingBasePaise?: number | null;
  /** 2% Razorpay gateway fee on the base. */
  returnConvenienceFeePaise?: number | null;
  /** 18% service GST on the convenience fee. */
  returnConvenienceGstPaise?: number | null;
  /** base + convenience + GST — what we charged Razorpay to collect. */
  returnShippingTotalPaise?: number | null;
  /** Where the artist asked to have the piece delivered. Mirrors the
   *  pickup-address shape the system uses elsewhere so the Shiprocket
   *  booking can lift it unchanged. */
  returnDropAddress?: {
    name: string;
    phone: string | null;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    pincode: string;
  } | null;
  /** Rule 55 delivery challan for the ARTIST→AGGREGATOR inbound leg.
   *  Stamped by bookInboundShipment() just before the Shiprocket book
   *  call. The signed public URL of this challan is what Shiprocket's
   *  courier physically carries in the parcel as a substitute for the
   *  (non-existent) tax invoice — Rule 31(7) treats the movement as
   *  not-a-supply until the piece is sold. */
  deliveryChallan?: DeliveryChallanSnapshot | null;
  /** Rule 55 delivery challan for the AGGREGATOR→ARTIST return leg.
   *  Stamped by bookReturnShipment() when the aggregator returns an
   *  unsold piece. Separate field from the inbound challan because the
   *  consignor/consignee flip and the two numbers belong to different
   *  shipments that may need to be printed independently. */
  returnDeliveryChallan?: DeliveryChallanSnapshot | null;
}

export interface HoldingExtensionRequest {
  requestedAt: FirebaseFirestore.Timestamp;
  /** The aggregator's assurance that the piece will sell. */
  assurance: string;
  status: "pending" | "approved" | "declined";
  decidedAt: FirebaseFirestore.Timestamp | null;
  /** The admin who decided. Null when the window ended before anyone did. */
  decidedBy: string | null;
  note: string | null;
  /** Where the window ended before this request, so a decision can show what changed. */
  previousExpiresAt: FirebaseFirestore.Timestamp;
}

/**
 * One artist sale, kept for §194-O: what counted towards the ₹5 lakh
 * financial-year line and what was withheld on it. Written in the same
 * transaction as the sale's ledger entries (artist-sales.ts), its id is the
 * sale's idempotency key, and it is server-only (firestore.rules denies
 * clients), so nothing here can reach a buyer.
 */
export interface ArtistSaleDoc {
  artistId: string;
  /** Financial year, e.g. "2026-27". */
  fyKey: string;
  channel: "marketplace" | "aggregator";
  artistPricePaise: number;
  tdsPaise: number;
  /** What the sale credited to the artist's payable, after every deduction. */
  netPaise: number;
  orderId: string | null;
  holdingId: string | null;
  soldAt: FirebaseFirestore.Timestamp;
  /** Set when the order was refunded: the ledger entries are reversed and the sale no longer counts. */
  refundedAt?: FirebaseFirestore.Timestamp | null;
}

export interface AggregatorSaleDoc {
  holdingId: string;
  artworkId: string;
  soldPricePaise: number;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string | null;
  deliveryAddress: string | null;
  /** Structured delivery address — populated alongside the flat
   *  `deliveryAddress` string on sales recorded after 9 Nov 2026. Used by
   *  the Shiprocket aggregator-sale booking to resolve the drop party. */
  deliveryAddressLine1?: string | null;
  deliveryAddressLine2?: string | null;
  deliveryCity?: string | null;
  deliveryState?: string | null;
  deliveryPincode?: string | null;
  deliveryMode: "courier" | "self_pickup";
  paymentRoute: "direct_to_galleryzone" | "cash_at_premises";
  remittedAt: FirebaseFirestore.Timestamp | null;
  /** Cash sales: when the full price is due at GalleryZone. Absent on sales recorded before there was a deadline. */
  remitDueAt?: FirebaseFirestore.Timestamp | null;
  /** How the price was paid in: from the aggregator's wallet, by transfer to GalleryZone's bank, or through Razorpay. */
  remittedVia?: "wallet" | "bank" | "razorpay" | null;
  /** Set when the sale was paid in through a Razorpay remittance; points at the parent remittance doc. */
  remittanceId?: string | null;
  shipmentStatus: ShipmentStatus;
  dispatchedAt: FirebaseFirestore.Timestamp | null;
  deliveredAt: FirebaseFirestore.Timestamp | null;
  courierRef: string | null;
  /**
   * ShipRocket tracking, added alongside the existing manual shipmentStatus
   * so both can coexist. Updated by the ShipRocket webhook; stays null when
   * the shipment is handled manually.
   *   pickup           — waybill issued, courier assigned, awaiting pickup
   *   in_transit       — picked up, on the way
   *   out_for_delivery — on the delivery vehicle
   *   delivered        — handed to the recipient
   */
  shiprocketStage?: "pickup" | "in_transit" | "out_for_delivery" | "delivered" | null;
  /** The AWB (waybill) number ShipRocket assigns — what the recipient uses
   *  to track the parcel on the courier's own website. */
  trackingId?: string | null;
  /** Courier picked by ShipRocket (BlueDart, Delhivery, etc). */
  carrier?: string | null;
  /** When the ShipRocket webhook last updated the record. */
  trackedAt?: FirebaseFirestore.Timestamp | null;
  soldAt: FirebaseFirestore.Timestamp;
   /** The commission rate (fraction of markup) actually billed on this sale.
    *  Picked from aggregatorCommissionSlabs at sale time, based on the
    *  immediately previous calendar month's eligible pre-GST listed sales.
    *  Stored for audit so a changed slab table never retroactively
   *  rewrites what was billed. Absent on sales recorded before the slab
   *  feature existed; readers fall back to rates.aggregatorCommissionRate. */
  commissionRate?: number;
  /** Admin coupon the aggregator applied at the counter. */
  couponCode?: string | null;
  /** Discount the coupon took off this sale, paise. Absorbed by platform revenue. */
  couponDiscountPaise?: number | null;
  /**
   * Self-invoice GZ generated on behalf of the aggregator for their
   * GST-inclusive tier share of the markup pool (MOU Clause 9.6 v2026.4).
   * Stamped lazily on first aggregator/admin download — until then the
   * invoice does not legally exist (no number has been allocated).
   * Acceptance is captured when the aggregator taps "I agree" in the
   * settlement portal. Absent on sales that recorded before 22 Nov 2026
   * or have had no download yet.
   */
  commissionInvoice?: AggregatorCommissionInvoiceDocSnapshot;
}

/**
 * One Razorpay-backed cash-remittance order, covering 1..N `cash_at_premises`
 * sales. The aggregator paid in GalleryZone's cash through Razorpay; the
 * webhook+verify path is the same hardened re-read pattern as orders and
 * top-ups. Marked `paid` is what stamps every sale listed under `saleIds` as
 * remitted — the whole batch settles atomically.
 */
export interface AggregatorRemittanceDoc {
  aggregatorId: string;
  saleIds: string[];
  amountPaise: number;
  status: "pending" | "paid" | "failed";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  method: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  paidAt: FirebaseFirestore.Timestamp | null;
}

/**
 * Shopping cart for the signed-in user, one doc per uid (doc id == uid).
 * The entries are a tiny shape — just artworkId + addedAt — so the browser
 * joins to the live artwork at render time; a sold or delisted piece falls
 * out naturally, and nothing goes stale in the cart.
 *
 * Moved from browser localStorage to Firestore on 31 Oct 2026 so the cart
 * syncs across devices (web + mobile parity). Max cap enforced server-side
 * so a tampered client can't fill the doc without bound.
 */
export interface CartEntry {
  artworkId: string;
  /** When the user ticked "add to cart". Drives the abandoned-cart sweep. */
  addedAt: FirebaseFirestore.Timestamp;
}

export interface CartDoc {
  userId: string; // == the Firestore doc ID (users/{uid}/cart would also work; one doc per uid keeps the write path simple)
  entries: CartEntry[];
  updatedAt: FirebaseFirestore.Timestamp;
}

/**
 * Saved artworks (wishlist) and followed artists for the signed-in user.
 * One doc per uid in each collection, same ownership rule as carts.
 *
 * Added 8 Nov 2026 — both were client-local on web and mobile, which meant
 * a saved piece was lost on reinstall and invisible on another device. The
 * entry shape mirrors CartEntry so the abandoned-wishlist sweep (not built
 * yet) can read them the same way.
 */
export interface WishlistEntry {
  artworkId: string;
  addedAt: FirebaseFirestore.Timestamp;
}

export interface WishlistDoc {
  userId: string;
  entries: WishlistEntry[];
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface FollowEntry {
  artistId: string;
  followedAt: FirebaseFirestore.Timestamp;
}

export interface FollowsDoc {
  userId: string;
  entries: FollowEntry[];
  updatedAt: FirebaseFirestore.Timestamp;
}

/**
 * One in-flight OTP, keyed in Firestore by the SHA-256 hash of the channel
 * identifier (`email:you@example.com` or `phone:+919xxxxxxxxx`) so a second
 * request for the same identifier replaces the first. Codes are stored as
 * HMAC-SHA256 hashes, never plain — a dump of this collection cannot be
 * replayed to sign anybody in.
 *
 * Two separate counters: `attempts` is wrong-code tries (lock the OTP after
 * five), `sendsLastHour` is new-code requests (refuse a sixth within an hour
 * to stop SMS/email flooding).
 */
export interface OtpDoc {
  /** "email" or "phone" — picks the delivery channel + the attempt budget. */
  channel: "email" | "phone";
  /** The destination exactly as it was sent (not hashed), for the controller to
   *  compare the typed-in value against. The DOC ID is hashed; this isn't. */
  identifier: string;
  /** HMAC-SHA256(code, OTP_SECRET), base64. The plaintext code is never stored. */
  codeHash: string;
  /** 10 minutes after `createdAt`. The verify endpoint refuses an expired code
   *  even before checking the hash, so a timing side-channel can't leak hits. */
  expiresAt: FirebaseFirestore.Timestamp;
  /** Why the code was issued — the UI uses this to route after success. */
  purpose: "signup_email" | "signup_phone" | "password_reset";
  /** The uid this OTP is for, when known at send time. Password-reset codes
   *  carry it (we look up the account first); sign-up codes don't yet (the
   *  user isn't created until the email code verifies). */
  uid: string | null;
  /** Wrong-code tries so far. Five locks the OTP; a new /send resets it. */
  attempts: number;
  /** Successful `/send`s in the past hour. Caps at 5 — the sixth refuses. */
  sendsLastHour: number;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface GallerySpaceDoc {
  aggregatorId: string;
  name: string;
  addressLine1: string;
  city: string;
  state: string;
  pincode: string;
  capacity: number | null;
  coordinatorName: string | null;
}

export interface BuyerInviteDoc {
  email: string;
  name: string;
  artworkId: string;
  soldPricePaise: number;
  soldAt: FirebaseFirestore.Timestamp;
  source: string;
  claimedAt: FirebaseFirestore.Timestamp | null;
}

export interface AuditLogDoc {
  adminId: string;
  action: string;
  entityType: string;
  entityId: string;
  entityLabel: string | null;
  detail: unknown;
  createdAt: FirebaseFirestore.Timestamp;
}

export interface DisputeDoc {
  orderId: string | null;
  artworkId: string | null;
  raisedByUserId: string;
  reason: string;
  status: string;
  createdAt: FirebaseFirestore.Timestamp;
  resolvedAt: FirebaseFirestore.Timestamp | null;
  resolutionNote: string | null;
}

export interface RateConfigVersionDoc {
  rates: unknown; // PricingRates, kept untyped here to avoid a domain<->db circular import; cast at the call site
  effectiveFrom: FirebaseFirestore.Timestamp;
  proposedBy: string;
  proposedAt: FirebaseFirestore.Timestamp;
  approvedBy: string | null;
  approvedAt: FirebaseFirestore.Timestamp | null;
  // Redundant with `approvedBy !== null` but real: Firestore can't
  // combine a "field != null" filter with an orderBy on a different field
  // without an awkward composite-index workaround, so getActiveVersion()
  // filters on this plain boolean instead.
  approved: boolean;
  reason: string;
}

/** One message from the public "Get in touch" form. See enquiries.ts. */
export interface EnquiryDoc {
  type: "advertisement" | "collaboration" | "general" | "support";
  name: string;
  email: string;
  senderRole: string;
  message: string;
  status: "new" | "handled";
  createdAt: FirebaseFirestore.Timestamp;
  handledAt: FirebaseFirestore.Timestamp | null;
  handledBy: string | null;
}

/** One admin announcement to a whole audience (artists, aggregators or both). See broadcasts.ts. */
export interface BroadcastDoc {
  title: string;
  body: string;
  audiences: string[];
  /** A path on the site the message points at, or null. */
  url: string | null;
  sentBy: string;
  sentAt: FirebaseFirestore.Timestamp;
  recipientCount: number;
  /** Delivery runs in the background (broadcasts.ts). Absent on broadcasts sent before it did. */
  status?: "sending" | "sent";
  /** Id of the last account covered, so an interrupted delivery carries on from there. */
  cursor?: string | null;
  deliveredCount?: number;
}

export interface MessageThreadDoc {
  userId: string;
  fromLabel: string;
  subject: string;
  preview: string;
  body: string;
  unread: boolean;
  receivedAt: FirebaseFirestore.Timestamp;
}

export interface ArtistReviewDoc {
  artistId: string;
  reviewerName: string;
  rating: number;
  comment: string;
  artworkId: string | null;
  createdAt: FirebaseFirestore.Timestamp;
}

export interface ResaleListingDoc {
  sellerId: string;
  artworkId: string;
  listedPricePaise: number;
  status: ResaleListingStatus;
  listedAt: FirebaseFirestore.Timestamp;
}

export interface SupportTicketDoc {
  userId: string;
  subject: string;
  message: string;
  status: "open" | "answered" | "closed";
  createdAt: FirebaseFirestore.Timestamp;
}

// A Razorpay capture whose order was already cancelled when the webhook
// arrived. Buyer's money is sitting in Razorpay with nothing to attach
// it to; admin reviews at /admin/orphan-payments and either refunds
// (via Razorpay dashboard) or, if still safe, reinstates the order.
export type OrphanPaymentStatus = "new" | "refunded" | "reinstated" | "ignored";

export interface OrphanPaymentDoc {
  orderId: string;
  customerId: string | null;
  artworkId: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  method: string | null;
  /** Full Razorpay webhook event payload for audit. */
  rawPayload: unknown;
  status: OrphanPaymentStatus;
  adminNote: string | null;
  detectedAt: FirebaseFirestore.Timestamp;
  resolvedAt: FirebaseFirestore.Timestamp | null;
  resolvedBy: string | null;
}

/**
 * Something a person has to look at.
 * coupon_{orderId}: the buyer paid the discounted price, but the redemption was never recorded.
 * refund_{orderId}: the order was refunded and the sale reversed, but the piece was not relisted.
 */
export interface ReconciliationFlagDoc {
  kind: "coupon_redeem_failed" | "refund_not_relisted";
  orderId: string;
  couponCode?: string;
  discountPaise?: number;
  /** What went wrong, or why it was left alone. */
  error: string;
  createdAt: FirebaseFirestore.Timestamp;
}

export type BugReportCategory =
  | "payment"
  | "shipping"
  | "nfc"
  | "coa"
  | "onboarding"
  | "profile"
  | "listing"
  | "other";

export type BugReportStatus = "new" | "triaged" | "resolved";

// Pre-launch feedback captured by the "Report an issue" button
// behind the BETA chip. Categories are fixed so admin can filter
// without having to read every message to figure out what area
// it lives in.
export interface BugReportDoc {
  userId: string | null;
  userEmail: string | null;
  userRole: UserRole | null;
  category: BugReportCategory;
  description: string;
  pagePath: string | null;
  screenshotPath: string | null;
  userAgent: string | null;
  status: BugReportStatus;
  adminNote: string | null;
  createdAt: FirebaseFirestore.Timestamp;
  triagedAt: FirebaseFirestore.Timestamp | null;
  resolvedAt: FirebaseFirestore.Timestamp | null;
}

export interface ArtistConnectionDoc {
  requesterId: string;
  recipientId: string;
  status: "pending" | "accepted" | "declined";
  message: string | null;
  requestedAt: FirebaseFirestore.Timestamp;
  respondedAt: FirebaseFirestore.Timestamp | null;
}

// Artist-authored blog post. Submitted by an artist, reviewed and published
// by an admin. The public /blogs page only reads `published` entries.
export type BlogStatus = "submitted" | "accepted" | "rejected";

export interface BlogDoc {
  authorId: string; // artist uid
  authorName: string; // snapshot at submission so public reads need no join
  title: string;
  slug: string; // auto-generated from title at submit time, kebab-case, unique
  excerpt: string; // short summary shown on the blog list
  body: string; // plain text; newlines preserved for paragraphs
  coverImageUrl: string | null;
  status: BlogStatus;
  decisionNote: string | null; // admin's reason on reject
  submittedAt: FirebaseFirestore.Timestamp;
  decidedAt: FirebaseFirestore.Timestamp | null;
  decidedBy: string | null; // admin uid
  publishedAt: FirebaseFirestore.Timestamp | null;
}

// An aggregator-raised issue report about a piece they're holding. Opens
// from /aggregator/holdings/<id> detail page; admin reads them from
// /admin/moderation/holding-reports. Snapshot fields (artworkTitle,
// aggregatorName, artistName) are duplicated so the admin list renders
// without needing joined reads for every row.
export type HoldingReportIssueType =
  | "damaged_in_transit"
  | "wrong_piece"
  | "quality_issue"
  | "coa_nfc_problem"
  | "missing_accessories"
  | "other";

export type HoldingReportStatus = "open" | "resolved";

export interface HoldingReportDoc {
  holdingId: string;
  artworkId: string;
  artworkTitle: string;
  aggregatorId: string;
  aggregatorName: string;
  aggregatorEmail: string;
  artistId: string;
  artistName: string;
  issueType: HoldingReportIssueType;
  description: string;
  status: HoldingReportStatus;
  reportedAt: FirebaseFirestore.Timestamp;
  resolvedAt: FirebaseFirestore.Timestamp | null;
  resolvedBy: string | null; // admin uid
  resolutionNote: string | null;
}

/**
 * An in-flight aggregator reservation payment. Created when an aggregator
 * clicks "Reserve" — the server locks the amount, opens a Razorpay order, and
 * only CREATES the holding after the payment is verified AND the allocation
 * is still free (reservation-intents.ts owns the atomic transaction).
 *
 * Why a separate collection and not a field on AggregatorHoldingDoc:
 *   - Before finalize, there's no holding yet (someone else may still win
 *     the race). The intent is the only record of "money is being asked for".
 *   - If a payment captures but the allocation is lost (someone else was
 *     verified first), the intent records the refund that returns the money.
 *   - Idempotency keys live here, not on the holding — the client can retry
 *     the init call safely without creating two Razorpay orders.
 *
 * States move only forward (except created→cancelled on expiry):
 *   created  — amount locked, Razorpay order attached, awaiting the buyer
 *   paid     — Razorpay confirmed capture; finalize transaction running
 *   finalized — holding written, intent is permanently settled
 *   needs_refund — paid but allocation lost (race or stale state); refund queued
 *   refunded — Razorpay refund succeeded; money is back with the buyer
 *   expired  — never paid before expiresAt; no money moved
 *   cancelled — buyer dismissed, verify confirmed no payment; no money moved
 */
export type ReservationIntentStatus =
  | "created"
  | "paid"
  | "finalized"
  | "needs_refund"
  | "refunded"
  | "expired"
  | "cancelled";

export interface ReservationIntentDoc {
  aggregatorId: string;
  artworkId: string;
  /** The aggregator's chosen pre-GST price (month 1 only). Null = GalleryZone's offer. */
  sellingPricePaise: number | null;
  /** Snapshotted from the offer at init time so the amount can't drift between init and verify. */
  advanceAmountPaise: number;
  deliveryDepositPaise: number;
  /** advance + deliveryDeposit — what Razorpay charges. */
  totalPayablePaise: number;
  /** Client-supplied; same key within TTL returns the same intent. */
  idempotencyKey: string;
  /** Razorpay order id, attached after the gateway call. Null while in flight. */
  providerOrderId: string | null;
  providerPaymentId: string | null;
  /** Razorpay refund id when a lost-race refund has been issued. */
  providerRefundId: string | null;
  /** Set only once finalize succeeds. */
  holdingId: string | null;
  /** Why this intent is in needs_refund / cancelled / expired — for admin triage. */
  failureReason: string | null;
  status: ReservationIntentStatus;
  createdAt: FirebaseFirestore.Timestamp;
  /** The buyer has this long to complete payment before the intent expires. */
  expiresAt: FirebaseFirestore.Timestamp;
  paidAt: FirebaseFirestore.Timestamp | null;
  finalizedAt: FirebaseFirestore.Timestamp | null;
  refundedAt: FirebaseFirestore.Timestamp | null;
  /** Retry state for a needs_refund intent (audit 1.7). The first
   *  attempt happens inline in the verify controller; subsequent
   *  attempts come from the holding-expiry sweep. `attempts` bumps
   *  on each try, `lastAttemptAt` throttles retries, `giveUpAt` is
   *  24 hours after the first needs_refund stamp — past that an
   *  admin alert fires and the sweep stops. All optional for
   *  backward compat with intents written before this field existed. */
  refundAttempts?: number;
  lastRefundAttemptAt?: FirebaseFirestore.Timestamp | null;
  refundGiveUpAt?: FirebaseFirestore.Timestamp | null;
}

/**
 * Admin-created marketplace coupon. Doc id is the code, lowercased, so
 * lookups are case-insensitive without a second index.
 *
 * Only marketplace checkout honours these in the MVP. Aggregator sales
 * are untouched because their price is already discounted through the
 * aggregator pricing ladder. Artists and aggregators never see a cut
 * to their payouts — the discount comes entirely out of GalleryZone's
 * platform revenue, which is the margin we have to give.
 */
export interface CouponDoc {
  /** Lowercased code, equal to the doc id. */
  code: string;
  /** "percent" takes value as a percent (0-100); "flat" takes value as paise. */
  kind: "percent" | "flat";
  /** Percent (0-100) or paise, by `kind`. */
  value: number;
  /** Floor: if the artwork's displayPrice is below this, the coupon refuses. Paise. Null = no floor. */
  minOrderPaise: number | null;
  /** Ceiling: a percent coupon never takes more than this. Paise. Null = no cap. */
  maxDiscountPaise: number | null;
  /** When the code goes live. */
  validFrom: FirebaseFirestore.Timestamp;
  /** When it expires. */
  validUntil: FirebaseFirestore.Timestamp;
  /** Total redemptions the code is good for, across all customers. */
  usageCap: number | null;
  /** How many times each customer may use this code. Null = unlimited per user. */
  perUserCap: number | null;
  /** Bumped inside the checkout transaction on a successful redemption. */
  usedCount: number;
  /** Which checkouts the code is honoured on. "both" works on either. */
  scope: "marketplace" | "aggregator" | "both";
  /** When present, restricts the coupon to pieces by these artists.
   *  Null = any artist. Case-sensitive uids. */
  artistIds: string[] | null;
  /** "active" (live), "paused" (admin took it offline), "expired" (past validUntil). */
  status: "active" | "paused" | "expired";
  /** Admin uid who created it. */
  createdBy: string;
  createdAt: FirebaseFirestore.Timestamp;
}

/**
 * A single redemption of a coupon. Lives at
 * `coupons/{code}/redemptions/{orderOrHoldingId}`. One doc per sale;
 * created inside the payment-capture transaction so usedCount and the
 * per-user-cap query stay in sync.
 */
export interface CouponRedemptionDoc {
  userId: string;
  channel: "marketplace" | "aggregator";
  /** paise taken off this sale. */
  discountPaise: number;
  redeemedAt: FirebaseFirestore.Timestamp;
  /** The order id (marketplace) or holding id (aggregator sale) this redemption belongs to. */
  refId: string;
}

// --- Oeuvre (galleryzone.art, self-custody collector platform) -----------
//
// See docs/OEUVRE_PLAN.md for the product spec. Phase 1 (this file) lays
// down the doc shapes + enum extension; the backend endpoints land in
// Phase 2.
//
// Core idea: an Oeuvre user registers an artwork they already own,
// links an NFC tag to it, and can transfer ownership to another Oeuvre
// user. No marketplace, no checkout — only ownership provenance.

export const oeuvreArtFormValues = ["painting", "sculpture", "photography", "print", "mixed_media", "digital", "other"] as const;
export type OeuvreArtForm = (typeof oeuvreArtFormValues)[number];

/** Review lifecycle for an Oeuvre artwork.
 *  draft              — user just created it, still editing, not public
 *  submitted          — user submitted for admin review; still editable
 *  approved           — admin approved, NFC link + passport become usable
 *  rejected           — admin rejected with a reason; user can edit + resubmit
 *  Owner directive (16 Dec 2026): a piece cannot be NFC-linked until
 *  approved — otherwise anyone can register junk and stamp a tag with it.
 *  Mirrors the marketplace artwork submission flow at .in. */
export const oeuvreArtworkReviewStatusValues = ["draft", "submitted", "approved", "rejected"] as const;
export type OeuvreArtworkReviewStatus = (typeof oeuvreArtworkReviewStatusValues)[number];

/**
 * One artwork in a user's personal collection. Separate from the
 * marketplace `artworks` collection to keep the two products cleanly
 * decoupled — the owner opted in to self-custody on purpose, and a
 * marketplace piece never crosses over.
 */
export interface OeuvreArtworkDoc {
  /** User who currently owns the piece. Updated atomically on a
   *  successful transfer accept — don't rely on this to predate the
   *  transfer; use the passport `chain` for history. */
  ownerId: string;
  title: string;
  description: string;
  artForm: OeuvreArtForm;
  medium: string;
  /** Specific tradition / style within the broader artForm (e.g.
   *  "Rajasthan: Phad Painting", "Ukiyo-e"). Mirrors .in's ARTWORK_TYPES.
   *  Added 26 Dec 2026 — optional/nullable so pre-existing Oeuvre docs
   *  deserialize cleanly (server returns null for them). */
  artworkType?: string | null;
  dimensions: string;
  /** Who made the artwork. On Oeuvre the artist is just a free-text
   *  field — the current owner isn't necessarily the maker. Required
   *  for admin review and for the royalty-on-transfer flow (owner
   *  decision 17 Dec 2026: 2% of the 5% transfer fee flows back to
   *  the original artist, same as .in's resale royalty concept). */
  artistName: string;
  /** Year the piece was made. Optional at draft, required at submit. */
  yearCreated: number | null;
  /** When the current owner acquired the piece — year or free-text
   *  ("Inherited from grandfather 1998"). Appears on the passport. */
  acquiredNote: string | null;
  /** Optional until the user wants to initiate a transfer with a
   *  shipping leg (out of scope for Phase 1). */
  weightKg: number | null;
  /** Asking price the artist attaches to the piece at registration (or
   *  updates later). Shown on the public passport + display card under
   *  the title. Optional — not every piece has a price (might be not
   *  for sale, an heirloom, or the artist hasn't decided). Paise for
   *  INR; currency is fixed at INR today because every known user is
   *  India-based. Added 1 Jan 2027 per owner directive:
   *  "we have not added price in our display card and digital passport". */
  pricePaise?: number | null;
  /** Short human-readable artwork ID (e.g. "GZO000001"). Assigned at
   *  creation from a monotonic counter — separate from the marketplace
   *  series so the two product lines have distinct numbering. Shown
   *  on the passport + display card alongside the long
   *  `passportId` which NFC scans resolve. Added 1 Jan 2027 per owner
   *  flag: "No art work id in oeuvre" / "Art work ka koi number bhi
   *  nhi hai". Optional on the type so pre-1-Jan docs round-trip
   *  cleanly as null. */
  productCode?: string | null;
  /** GCS paths — same bucket as marketplace, folder prefix
   *  `oeuvre/{userId}/...`. Private; signed URLs are issued on read. */
  photoPaths: string[];
  /** Stable across transfers — the NFC/QR tag resolves to this. */
  passportId: string;
  /** Flips true the first time the NFC tag is linked. Never flips
   *  back — a linked piece cannot be un-linked without admin
   *  intervention (the chain of custody depends on the tag staying
   *  attached to one specific artwork). */
  hasNfc: boolean;
  /** Review lifecycle gate — NFC link + passport display require this
   *  to be "approved". See OeuvreArtworkReviewStatus docs. Defaults
   *  to "draft" at creation; user flips to "submitted" when ready;
   *  admin flips to approved/rejected via /admin/oeuvre/artworks. */
  reviewStatus: OeuvreArtworkReviewStatus;
  /** Admin's rejection reason — shown to the owner so they can fix it
   *  and resubmit. Null for non-rejected states. */
  rejectReason: string | null;
  /** Timestamp the user hit "submit for review". Null until they do. */
  submittedAt: FirebaseFirestore.Timestamp | null;
  /** When the admin decided (approved/rejected). Null until. */
  reviewedAt: FirebaseFirestore.Timestamp | null;
  /** Admin uid who approved/rejected. Null until. */
  reviewedBy: string | null;
  /** Admin-flipped commission flag — "this piece was commissioned by
   *  the current owner directly from the artist", not bought on a
   *  marketplace. Shows a "Commissioned" badge on the passport.
   *  Owner's parallel to .in's "mark exclusive" action. */
  isCommission: boolean;
  /** Oeuvre registration fee state — collected per-artwork before the
   *  owner can submit for review. ₹100 + 18% GST India, $5 RoW. */
  feeStatus: "unpaid" | "paid";
  /** Razorpay gateway order id after the fee intent is created. Null
   *  until the owner opens checkout. Used to look up the payment on
   *  the webhook + verify endpoint. */
  feeRazorpayOrderId: string | null;
  /** Razorpay payment id after capture. Null until paid. */
  feeRazorpayPaymentId: string | null;
  /** What the owner was charged (paise for INR / cents for USD). */
  feeAmountPaise: number | null;
  feeCurrency: "INR" | "USD" | null;
  feePaidAt: FirebaseFirestore.Timestamp | null;
  /** Tax invoice stamped the first time the owner downloads the fee
   *  invoice. Immutable once written — the number, seller + buyer
   *  snapshot, and tax split are frozen at stamp time so a later
   *  profile edit (e.g. owner updates their GSTIN) doesn't change an
   *  already-issued invoice. Added 1 Jan 2027 with registration-fee
   *  enforcement. */
  registrationInvoice?: OeuvreRegistrationInvoiceSnapshot;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

/**
 * Tax invoice stamped against an Oeuvre artwork registration fee.
 * Self-contained snapshot — every field we need to render the PDF.
 * Intentionally narrower than the marketplace InvoiceSnapshot (orders
 * have shipping, multiple lines, courier pass-through; a service
 * invoice is just one line). Series is separate from the marketplace
 * counter so fiscal-year numbering isn't muddled between products.
 */
export interface OeuvreRegistrationInvoiceSnapshot {
  /** e.g. "GZO-R-26-27-000001" — see formatOeuvreRegistrationInvoiceNumber. */
  number: string;
  /** "FY2026-27" — matches the marketplace invoice's fiscalYear format. */
  fiscalYear: string;
  /** Snapshot of INVOICE_SELLER_* env at stamp time. */
  seller: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    gstin: string | null;
    stateCode: string;
    cin: string | null;
  };
  /** Snapshot of the owner at stamp time. Address may be partial — an
   *  Oeuvre collector isn't required to have a pickup address like a
   *  marketplace artist. Best-effort: print what we have. */
  buyer: {
    name: string;
    email: string;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
    country: string;
    gstin: string | null;
  };
  /** Foreign key back to the artwork so the PDF can show a "Registered:
   *  <title>" line. Also used as the idempotency token. */
  artworkId: string;
  artworkTitle: string;
  /** "999799" (Other miscellaneous services) placeholder — owner may
   *  want this swapped to something more specific in a later decision.
   *  Stored on the snapshot so a later code change doesn't retroactively
   *  alter printed invoices. */
  sac: string;
  /** Tax breakdown. Pre-GST amount + cgst/sgst OR igst depending on
   *  intra-state test (buyer state vs seller state). UTGST rendering is
   *  a display-time decision from the buyer's state, same convention as
   *  the marketplace invoice. */
  preTaxPaise: number;
  /** 18% of preTaxPaise. */
  gstPaise: number;
  /** Intra-state split. */
  cgstPaise: number;
  sgstPaise: number;
  /** Inter-state. One of (cgst+sgst) or igst is zero. */
  igstPaise: number;
  /** cgst+sgst+igst = gstPaise. preTax + gst = grand total the owner paid. */
  totalPaise: number;
  /** INR or USD; USD is billed in INR at stamp time, but we keep both
   *  for non-India owners' reference. */
  currency: "INR" | "USD";
  /** Razorpay payment id (from art.feeRazorpayPaymentId). Printed in
   *  the footer so the owner can match it on their bank statement. */
  paymentRef: string | null;
  issuedAt: FirebaseFirestore.Timestamp;
}

/**
 * Per-fiscal-year counter for Oeuvre registration invoice numbers.
 * Separate document per fiscal year keeps the nextSeq growth linear +
 * the collection small + resets cleanly on 1 Apr each year. Separate
 * from invoiceCounters so marketplace sequence stays untouched.
 */
export interface OeuvreRegistrationInvoiceCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

/**
 * Public-readable passport for an oeuvre piece. What the NFC scan
 * resolves to. Doc id is the passportId stamped on the artwork at
 * creation; stable across transfers.
 */
export interface OeuvrePassportDoc {
  artworkId: string;
  /** The user id of whoever owns the piece right now. */
  currentOwnerId: string;
  /** Display name snapshot of the current owner — denormalised here so
   *  a passport read doesn't fan out to a user doc read on every scan
   *  (public page; may be hit without auth). Refreshed inside the
   *  transfer-accept transaction. */
  currentOwnerDisplayName: string;
  /** Full chain of ownership, oldest first. Current owner is the last
   *  row and has `untilAt: null`. Appended atomically on transfer
   *  accept. */
  chain: Array<{
    userId: string;
    displayName: string;
    sinceAt: FirebaseFirestore.Timestamp;
    untilAt: FirebaseFirestore.Timestamp | null;
  }>;
}

/**
 * Server-only NFC state for an oeuvre piece. Mirror of marketplace
 * `artworkNfc`. Catch-all security rule denies all client reads.
 */
export interface OeuvreNfcDoc {
  tagUid: string | null;
  linkedAt: FirebaseFirestore.Timestamp | null;
  lockedAt: FirebaseFirestore.Timestamp | null;
  /** Three-stage reminder cadence — reuse the marketplace schedule
   *  so the mail module's existing templates can be shared. */
  reminder48hAt: FirebaseFirestore.Timestamp | null;
  reminder5dAt: FirebaseFirestore.Timestamp | null;
  reminder7dAt: FirebaseFirestore.Timestamp | null;
}

export const oeuvreTransferStatusValues = ["pending", "accepted", "rejected", "expired", "cancelled"] as const;
export type OeuvreTransferStatus = (typeof oeuvreTransferStatusValues)[number];

/** Resale fee state — sender must pay before the recipient can accept.
 *  `not_applicable` is only used for the very first transfer initiated
 *  by the registrant themselves if we ever mark one as a gift / internal
 *  move; today every transfer is priced. */
export const oeuvreTransferFeeStatusValues = ["unpaid", "paid", "not_applicable"] as const;
export type OeuvreTransferFeeStatus = (typeof oeuvreTransferFeeStatusValues)[number];

/**
 * A pending or decided ownership transfer between two oeuvre users.
 * 30-day expiry; the recipient may not exist as an oeuvre user yet
 * (invite-by-email/phone flow), in which case toUserId stays null
 * until they sign up and we match the invite.
 *
 * Resale fee (added 18 Dec 2026): sender pays 5% of `givingPricePaise`
 * when initiating, mirroring the .in COA/NFC resale model. That 5%
 * splits as 2% artist royalty to the ORIGINAL registrant (passport's
 * `chain[0].userId` — on .art, the Oeuvre user who first registered
 * the piece IS the artist) and 3% platform. The transfer stays
 * `pending` + `feeStatus: "unpaid"` until the sender captures the fee;
 * `acceptOeuvreTransfer` refuses with a 409 while unpaid, so ownership
 * can never move on a fee that hasn't been collected.
 */
export interface OeuvreTransferDoc {
  artworkId: string;
  fromUserId: string;
  /** Contact the sender typed. One of email/phone is always present. */
  toContact: { email: string | null; phone: string | null };
  /** Populated once the recipient signs up / is matched. */
  toUserId: string | null;
  status: OeuvreTransferStatus;
  initiatedAt: FirebaseFirestore.Timestamp;
  decidedAt: FirebaseFirestore.Timestamp | null;
  /** Rejection reason — required on reject, null otherwise. */
  reason: string | null;
  /** 30-day window from initiatedAt. The expiry sweep flips
   *  still-pending transfers to "expired" at this time. */
  expiresAt: FirebaseFirestore.Timestamp;

  /** Price the piece is changing hands at, as the sender declared.
   *  The 5% resale fee is computed from this. In paise so no float
   *  drift; min 1 (0 is a gift and uses `not_applicable`). */
  givingPricePaise: number;
  /** 5% of givingPricePaise, rounded to the nearest paise. The
   *  source of truth once the transfer is written — recomputing
   *  on display would be wrong if the rate ever changes. */
  feeAmountPaise: number;
  /** 2% artist royalty inside that 5%, destined for the original
   *  registrant's wallet / bank. Also stored to pin the split at
   *  the time of the transfer, not at the time of settlement. */
  artistRoyaltyPaise: number;
  /** 3% platform margin inside that 5%. */
  platformFeePaise: number;
  feeStatus: OeuvreTransferFeeStatus;
  /** Razorpay order id for the sender's fee capture. Null until
   *  the sender hits /fee/intent. */
  feeRazorpayOrderId: string | null;
  /** Razorpay payment id once captured. Webhook-safe. */
  feeRazorpayPaymentId: string | null;
  feePaidAt: FirebaseFirestore.Timestamp | null;
  /** Tax invoice stamped on first download of the resale-fee invoice.
   *  Same immutable-snapshot pattern as OeuvreArtworkDoc.registrationInvoice
   *  — the number, seller + buyer snapshot and tax split freeze at stamp
   *  time so later profile edits don't retroactively change an issued
   *  invoice. Added 2 Jan 2027 per owner directive: "5% fees and
   *  registration fees required invoice applicable to both websites". */
  transferFeeInvoice?: OeuvreTransferFeeInvoiceSnapshot;
}

/**
 * Tax invoice stamped against an Oeuvre resale transfer fee (5% of
 * the giving price). Charged to the SENDER. Mirrors the artwork
 * registration invoice snapshot — same SAC 999799, 18% GST split,
 * its own numbering series so the two product lines don't share
 * counters.
 */
export interface OeuvreTransferFeeInvoiceSnapshot {
  /** e.g. "GZO-T-26-27-000001" — Oeuvre (O), Transfer (T), 2-digit
   *  short FY pair, zero-padded 6-digit sequence. */
  number: string;
  fiscalYear: string;
  seller: {
    legalName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    state: string;
    pincode: string;
    gstin: string | null;
    stateCode: string;
    cin: string | null;
  };
  /** Sender = the current owner paying the fee. */
  buyer: {
    name: string;
    email: string;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
    country: string;
    gstin: string | null;
  };
  transferId: string;
  artworkId: string;
  artworkTitle: string;
  sac: string;
  /** Pre-tax portion of the 5% fee. */
  preTaxPaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** = feeAmountPaise on the transfer doc. */
  totalPaise: number;
  paymentRef: string | null;
  issuedAt: FirebaseFirestore.Timestamp;
}

/**
 * Counter for Oeuvre transfer-fee invoice numbers. Separate doc per
 * fiscal year. Distinct from the registration-fee counter so the
 * two Oeuvre series don't collide.
 */
export interface OeuvreTransferFeeInvoiceCounterDoc {
  fiscalYear: string;
  nextSeq: number;
}

// --- Oeuvre resale settlement ---------------------------------------------

/**
 * Ledger entry written when an Oeuvre resale fee is captured. One row
 * per transfer — a .find by transferId gives you the split without
 * recomputing from the Razorpay webhook.
 *
 * The 2% artistShare accumulates against the artist's user id until
 * paid out (same deferred-payout model the .in artist earnings use).
 * If the sender IS the artist (first transfer by the registrant) the
 * artistUserId matches fromUserId and the 2% effectively loops back to
 * them at payout time — not a bug, just the mechanics of a first-hand
 * sale where the registrant is both parties to the royalty.
 */
export interface OeuvreSettlementDoc {
  transferId: string;
  artworkId: string;
  fromUserId: string;
  toUserId: string | null;
  artistUserId: string;
  givingPricePaise: number;
  feeAmountPaise: number;
  artistSharePaise: number;
  platformSharePaise: number;
  providerOrderId: string;
  providerPaymentId: string;
  capturedAt: FirebaseFirestore.Timestamp;
}
