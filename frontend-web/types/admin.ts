import type { ArtworkStatus } from "./artwork";
import type { OrderStatus } from "./order";

export type UserRole = "artist" | "aggregator" | "customer" | "admin" | "oeuvre";
export type UserStatus = "pending" | "active" | "suspended" | "blocked";
export type KycStatus =
  "pending" | "submitted" | "under_review" | "approved" | "rejected";

// Artist GST registration review — same shape as KycStatus (submitted ->
// admin decides), reused rather than redeclared since the states mean the
// same thing in both queues.
export type GstStatus = "not_submitted" | "submitted" | "approved" | "rejected";

/** The admin queues' two views: what still needs a decision, and what an admin has already decided. */
export type QueueView = "waiting" | "reviewed";

/** Who last decided an item, for the "Reviewed by" column. */
export interface ReviewStamp {
  adminName: string;
  /** "approved" or "rejected". */
  decision: string;
  at: string;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string; // ISO
  lastLoginAt: string | null;
  kycStatus?: KycStatus; // artists and aggregators only
  companyName?: string; // aggregators only
  // --- Artist compliance fields, admin-visible only ------------------------
  pan?: string | null;
  gstin?: string | null;
  gstStatus?: GstStatus;
  instagramHandle?: string | null;
  /** Masked payout account ("XXXXXXXX1234") — null until the artist fills
   *  the Payout section. Admin can see what's on file without needing to
   *  attempt approval to find out. */
  bankAccountMasked?: string | null;
  ifsc?: string | null;
  /** Payout approval status. Separate from KYC: an artist can be KYC-
   *  verified (identity confirmed) without yet having payout approval
   *  (bank account confirmed). Both are required before settlements
   *  release. "not_submitted" when no bank/IFSC on file, "submitted"
   *  once they fill both, "approved" / "rejected" after an admin
   *  decides. */
  payoutStatus?: "not_submitted" | "submitted" | "approved" | "rejected" | null;
  payoutReviewNote?: string | null;
  /** TR partner — this artist lists through an external platform rather
   *  than natively on GalleryZone. Admin-only internal flag. */
  externalArtist?: boolean;
  /** GalleryZone's own 0–10 rating of the artist. Null until an admin has
   *  rated them. Never shown to buyers. */
  galleryzoneRating?: number | null;
  /** When Shiprocket first accepted addpickup for this user — stamped
   *  at book time. */
  shiprocketPickupRegisteredAt?: string | null;
  /** When an admin confirmed the Shiprocket OTP verification. Null means
   *  the address is registered but UNVERIFIED — will PICKUP EXCEPTION
   *  on the first shipment attempt. Admin ⚠ badge shows while null. */
  shiprocketPickupVerifiedAt?: string | null;
  /** §194-O income-tax TDS flag — once an artist's financial-year sales
   *  cross ₹5 lakh, India requires we withhold 1% at source. Admin flips
   *  this by hand after seeing the suggestion; the setting drives all
   *  subsequent settlement withholdings. */
  earningsAbove5L?: boolean;
  /** Advisory: the backend's own estimate of whether this artist's
   *  financial-year gross has crossed the threshold, computed off the
   *  active rates. A human still decides. */
  earningsAbove5LSuggested?: boolean | null;
  /** GST and KYC queues only: the latest admin decision on this person, if any. */
  review?: ReviewStamp | null;
}

export type WithdrawalStatus = "pending" | "processing" | "completed" | "rejected" | "failed";

export interface WithdrawalRequest {
  id: string;
  userId: string;
  userName: string;
  userRole: Extract<UserRole, "artist" | "aggregator" | "oeuvre">;
  amount: number; // >= 1000 per platform rule
  bankAccountMasked: string; // e.g. "XXXXXXXX1234" — never a full number
  walletBalance: number;
  /** Which payable account the request discharges. The marketplace
   *  payouts page filters to `artist_payable` + `aggregator_payable`;
   *  the Oeuvre payouts page filters to `oeuvre_artist_payable`.
   *  Defaults to `artist_payable` on pre-18 Dec 2026 rows. */
  accountType:
    | "artist_payable"
    | "aggregator_payable"
    | "customer_wallet"
    | "oeuvre_artist_payable";
  status: WithdrawalStatus;
  requestedAt: string;
  processedAt: string | null;
  /** The admin who approved or rejected it. Null while pending and on requests decided before this was recorded. */
  processedByName?: string | null;
  /** RazorpayX payout id (automated path only). Surfaces in the admin
   *  detail dialog so a human can match against the Razorpay dashboard. */
  providerPayoutId?: string | null;
  /** Bank reference number from a processed automated payout. */
  providerUtr?: string | null;
  /** Why RazorpayX refused (bank bounce, invalid IFSC, etc.) — shown
   *  on a failed row so the admin knows what to fix before retrying. */
  providerFailureReason?: string | null;
  /** Timestamp of the last RazorpayX API response we persisted. */
  providerStatusUpdatedAt?: string | null;
}

export type SettlementStatus = "pending" | "processed" | "failed";

/** Audit §5: payout destination shown inline on the admin settlement so admin
 *  doesn't have to click into the artist profile to find bank details. */
export interface PayoutMethod {
  recipientName: string;
  bankAccountMasked: string | null;
  ifsc: string | null;
  upiHandle: string | null;
}

export interface Settlement {
  id: string;
  orderId: string;
  artworkTitle: string;
  artistName: string;
  artistAmount: number;
  aggregatorCommission: number;
  platformRevenue: number;
  status: SettlementStatus;
  createdAt: string;
  processedAt: string | null;
  /** Where the admin should send the money. Optional for backward-compat with older cached rows. */
  payoutMethod?: PayoutMethod;
  // The money-flow sheets pay the artist 7 days after DELIVERY, not after the
  // sale. This is stamped when the piece is delivered; null means nothing has
  // been delivered yet, so no clock is running. Optional because the fixture
  // settlements predate the field.
  releaseAfter?: string | null;
  /** Links to the artist wallet row this settlement created, so releasing the
   *  money can flip that row from pending to completed. */
  walletTransactionId?: string;
  /**
   * What this settlement pays for. Absent = "sale" (older rows). A resale
   * transfer writes `artist_royalty` rows that admin pays by hand out of
   * the 5% platform fee they collected from the seller.
   */
  kind?: "sale" | "artist_royalty";
  /** For "artist_royalty": the ownership event this came from, and the
   *  context admin needs to audit the 2% against the 5% collected. */
  transferId?: string | null;
  royaltyContext?: {
    sellerName: string;
    recipientName: string;
    givingPrice: number | null;
  };
}

// --- Account deactivation ----------------------------------------------------

// Closing an account is not self-service: the artist asks, an admin decides.
// Listings, certificates and ownership records outlive the account, so someone
// has to look at what is outstanding before the door closes.
export type DeactivationStatus = "pending" | "approved" | "rejected";

export interface DeactivationRequest {
  id: string;
  userId: string;
  userName: string;
  userRole: Extract<UserRole, "artist">;
  reason: string;
  status: DeactivationStatus;
  requestedAt: string;
  decidedAt: string | null;
  /** Why an admin refused, shown back to the artist. */
  decisionNote: string | null;
  /** The admin who decided. Null while pending. */
  decidedByName?: string | null;
}

export type AuditAction =
  | "artwork.approved"
  | "artwork.rejected"
  | "artwork.delisted"
  | "artwork.ranked"
  | "artwork.rank_cleared"
  | "artwork.promoted"
  | "artwork.unpromoted"
  | "kyc.approved"
  | "kyc.rejected"
  | "gst.approved"
  | "gst.rejected"
  | "payout.approved"
  | "payout.rejected"
  | "withdrawal.approved"
  | "withdrawal.rejected"
  | "payout.marked_paid"
  | "user.suspended"
  | "user.activated"
  | "user.marked_external"
  | "user.unmarked_external"
  | "user.gz_rating_set"
  | "user.gz_rating_cleared"
  | "category.created"
  | "category.updated"
  | "category.deleted"
  | "settlement.retried"
  | "settlement.marked_paid"
  | "settings.updated";

export interface AuditLogEntry {
  id: string;
  adminName: string;
  action: AuditAction;
  entityType:
    "artwork" | "user" | "withdrawal" | "payout" | "category" | "settlement" | "settings";
  entityId: string;
  entityLabel: string; // human-readable, e.g. the artwork title
  detail?: string; // e.g. a rejection reason
  createdAt: string; // ISO
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  artworkCount: number;
}

export interface PlatformSettings {
  markupPercent: number; // 30
  gstPercent: number; // 5
  minWithdrawalAmount: number; // 1000
  aggregatorCommissionPercent: number; // 20 (of the markup)
}

export interface AdminKpis {
  gmv: number;
  platformRevenue: number;
  artistPayouts: number;
  totalOrders: number;
  activeArtworks: number;
  totalUsers: number;
  pendingArtworkApprovals: number;
  pendingKyc: number;
  pendingGst: number;
  pendingWithdrawals: number;
}

export interface AdminActivityEvent {
  id: string;
  label: string;
  detail: string;
  at: string; // ISO
  kind: "artwork" | "order" | "user" | "withdrawal" | "settlement";
}

export type AdminArtworkStatusFilter = ArtworkStatus | "all";
export type AdminOrderStatusFilter = OrderStatus | "all";

// ---------------------------------------------------------------------------
// Reports (/admin/reports, plan Task 16). Not enumerated in the plan's Task 1
// type block, but adminService.listReports/generateReport (Task 2) cannot be
// typed without them, so they live here with every other admin type rather
// than being redeclared ad hoc at three separate call sites.
// ---------------------------------------------------------------------------

export type ReportType =
  "sales" | "settlements" | "artist_payouts" | "aggregator_commission" | "gst";

export interface GeneratedReport {
  id: string;
  type: ReportType;
  label: string;
  from: string; // ISO date (inclusive)
  to: string; // ISO date (inclusive)
  generatedAt: string; // ISO
  generatedBy: string; // admin name
  rowCount: number;
  // "ready" rows are still not downloadable in a mock build — Task 16 must
  // label the download affordance honestly rather than linking to nothing.
  status: "ready" | "generating";
}

export interface GenerateReportInput {
  type: ReportType;
  from: string;
  to: string;
}
