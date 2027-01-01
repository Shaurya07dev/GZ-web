// Oeuvre self-custody platform client — frontend-art copy.
// Mirrors frontend-web/services/oeuvreService.ts (intentionally
// duplicated so the two web apps stay decoupled). Backed by
// backend/apps/api/src/oeuvre.controller.ts (/v2/oeuvre/* and
// /v1/verify/oeuvre/:passportId).

import { API_URL, http } from "@/lib/api";

export type UserRole = "customer" | "artist" | "aggregator" | "admin" | "oeuvre";

export type OeuvreReviewStatus = "draft" | "submitted" | "approved" | "rejected";

/** The public image URL for an Oeuvre photo key of the form
 *  `oeuvre/{uid}/{nonce}.{ext}`. Backed by the public
 *  /v1/images/oeuvre/:uid/:file route — unguessable because the nonce
 *  is 24 hex chars of randomness. */
export function oeuvrePhotoUrl(gcsPath: string): string {
  // Strip the leading `oeuvre/` if present so we can rebuild cleanly.
  const parts = gcsPath.replace(/^oeuvre\//, "").split("/");
  if (parts.length !== 2) return "";
  return `${API_URL}/v1/images/oeuvre/${encodeURIComponent(parts[0]!)}/${encodeURIComponent(parts[1]!)}`;
}

export const oeuvreArtForms = [
  "painting",
  "sculpture",
  "photography",
  "print",
  "mixed_media",
  "digital",
  "other",
] as const;
export type OeuvreArtForm = (typeof oeuvreArtForms)[number];

export type OeuvreTransferStatus = "pending" | "accepted" | "rejected" | "expired" | "cancelled";

export interface OeuvreArtwork {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  artForm: OeuvreArtForm;
  medium: string;
  /** Specific tradition / style (e.g. "Rajasthan: Phad Painting",
   *  "Ukiyo-e"). Mirrors .in's ARTWORK_TYPES; null on pre-26 Dec 2026
   *  Oeuvre records that predate the field. */
  artworkType: string | null;
  dimensions: string;
  artistName: string;
  yearCreated: number | null;
  acquiredNote: string | null;
  weightKg: number | null;
  /** Asking price in paise. Shown on passport under the title. */
  pricePaise: number | null;
  /** Short human-readable ID — "GZO000123". Null on pre-1-Jan-2027
   *  docs. Shown on the display card + artwork detail alongside the
   *  long passportId. */
  productCode: string | null;
  photoPaths: string[];
  passportId: string;
  hasNfc: boolean;
  reviewStatus: OeuvreReviewStatus;
  rejectReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  isCommission: boolean;
  feeStatus: "unpaid" | "paid";
  feeAmountPaise: number | null;
  feeCurrency: "INR" | "USD" | null;
  feePaidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OeuvreFeeIntent {
  razorpayOrderId: string;
  razorpayKeyId: string;
  amountPaise: number;
  currency: "INR" | "USD";
  displayAmount: string;
}

export type OeuvreTransferFeeStatus = "unpaid" | "paid" | "not_applicable";

export interface OeuvreTransfer {
  id: string;
  artworkId: string;
  artworkTitle: string;
  fromUserId: string;
  toContact: { email: string | null; phone: string | null };
  toUserId: string | null;
  status: OeuvreTransferStatus;
  initiatedAt: string;
  decidedAt: string | null;
  reason: string | null;
  expiresAt: string;
  givingPricePaise: number;
  feeAmountPaise: number;
  artistRoyaltyPaise: number;
  platformFeePaise: number;
  feeStatus: OeuvreTransferFeeStatus;
  feePaidAt: string | null;
}

export interface OeuvreTransferFeeIntent {
  razorpayOrderId: string;
  razorpayKeyId: string;
  amountPaise: number;
  currency: "INR";
  displayAmount: string;
  givingPricePaise: number;
  artistRoyaltyPaise: number;
  platformFeePaise: number;
}

export interface OeuvrePassport {
  passportId: string;
  artworkId: string;
  currentOwnerId: string;
  currentOwnerDisplayName: string;
  chain: Array<{
    userId: string;
    displayName: string;
    sinceAt: string;
    untilAt: string | null;
  }>;
  artwork: {
    title: string;
    artForm: OeuvreArtForm;
    medium: string;
    dimensions: string;
    artistName: string;
    yearCreated: number | null;
    acquiredNote: string | null;
    isCommission: boolean;
    pricePaise: number | null;
    productCode: string | null;
    photoPaths: string[];
  } | null;
}

export interface OeuvreMe {
  uid: string;
  displayName: string;
  email: string;
  roles: UserRole[];
  stats: { artworkCount: number; pendingTransfers: number };
}

export interface CreateOeuvreArtworkInput {
  title: string;
  description?: string;
  artForm: OeuvreArtForm;
  medium?: string;
  artworkType?: string | null;
  dimensions?: string;
  artistName?: string;
  yearCreated?: number | null;
  acquiredNote?: string | null;
  weightKg?: number | null;
  pricePaise?: number | null;
}

export interface UpdateOeuvreArtworkInput {
  title?: string;
  description?: string;
  artForm?: OeuvreArtForm;
  medium?: string;
  artworkType?: string | null;
  dimensions?: string;
  artistName?: string;
  yearCreated?: number | null;
  acquiredNote?: string | null;
  weightKg?: number | null;
  pricePaise?: number | null;
}

export interface InitiateOeuvreTransferInput {
  artworkId: string;
  toEmail?: string | null;
  toPhone?: string | null;
  /** Price the piece is changing hands at, in paise. The sender's 5%
   *  resale fee is computed from this — 2% to the original registrant
   *  (artist on .art), 3% platform. Min 1 paise. */
  givingPricePaise: number;
}

export const oeuvreService = {
  // --- Opt-in ----------------------------------------------------------
  enable: (): Promise<{ roles: UserRole[]; alreadyEnabled: boolean }> =>
    http.post<{ roles: UserRole[]; alreadyEnabled: boolean }>("/v2/oeuvre/enable", {}),

  // --- Profile ---------------------------------------------------------
  me: (): Promise<OeuvreMe> => http.get<OeuvreMe>("/v2/oeuvre/me"),

  // --- Artworks CRUD ---------------------------------------------------
  listArtworks: (): Promise<{ artworks: OeuvreArtwork[] }> =>
    http.get<{ artworks: OeuvreArtwork[] }>("/v2/oeuvre/artworks"),

  createArtwork: (input: CreateOeuvreArtworkInput): Promise<{ artworkId: string; passportId: string }> =>
    http.post<{ artworkId: string; passportId: string }>("/v2/oeuvre/artworks", input),

  getArtwork: (id: string): Promise<OeuvreArtwork> =>
    http.get<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}`),

  updateArtwork: (id: string, patch: UpdateOeuvreArtworkInput): Promise<OeuvreArtwork> =>
    http.patch<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}`, patch),

  deleteArtwork: (id: string): Promise<void> =>
    http.delete(`/v2/oeuvre/artworks/${encodeURIComponent(id)}`),

  submitForReview: (id: string): Promise<OeuvreArtwork> =>
    http.post<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/submit-for-review`, {}),

  createFeeIntent: (id: string): Promise<OeuvreFeeIntent> =>
    http.post<OeuvreFeeIntent>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/fee/intent`, {}),

  verifyFee: (id: string, body: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }): Promise<{ paid: true; feePaidAt: string }> =>
    http.post(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/fee/verify`, body),

  // --- Photos ----------------------------------------------------------
  photoUploadUrl: (
    id: string,
    body: { contentType: "image/jpeg" | "image/png" | "image/webp"; contentLength: number },
  ): Promise<{ key: string; uploadUrl: string; expiresInSeconds: number; method: "PUT"; headers: Record<string, string> }> =>
    http.post(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/photos/upload-url`, body),

  confirmPhoto: (id: string, key: string): Promise<OeuvreArtwork> =>
    http.post<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/photos/confirm`, { key }),

  // --- NFC -------------------------------------------------------------
  linkNfc: (id: string, tagUid: string): Promise<OeuvreArtwork> =>
    http.post<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/nfc/link`, { tagUid }),

  lockNfc: (id: string): Promise<OeuvreArtwork> =>
    http.post<OeuvreArtwork>(`/v2/oeuvre/artworks/${encodeURIComponent(id)}/nfc/lock`, {}),

  // --- Transfers -------------------------------------------------------
  listTransfers: (): Promise<{ transfers: OeuvreTransfer[] }> =>
    http.get<{ transfers: OeuvreTransfer[] }>("/v2/oeuvre/transfers"),

  initiateTransfer: (input: InitiateOeuvreTransferInput): Promise<{ transferId: string; toUserId: string | null }> =>
    http.post("/v2/oeuvre/transfers", input),

  acceptTransfer: (id: string): Promise<{ ok: true }> =>
    http.post<{ ok: true }>(`/v2/oeuvre/transfers/${encodeURIComponent(id)}/accept`, {}),

  rejectTransfer: (id: string, reason: string): Promise<{ ok: true }> =>
    http.post<{ ok: true }>(`/v2/oeuvre/transfers/${encodeURIComponent(id)}/reject`, { reason }),

  cancelTransfer: (id: string): Promise<{ ok: true }> =>
    http.post<{ ok: true }>(`/v2/oeuvre/transfers/${encodeURIComponent(id)}/cancel`, {}),

  createTransferFeeIntent: (id: string): Promise<OeuvreTransferFeeIntent> =>
    http.post<OeuvreTransferFeeIntent>(
      `/v2/oeuvre/transfers/${encodeURIComponent(id)}/fee/intent`,
      {},
    ),

  // Polls through the UPI "authorized but not captured yet" lag window
  // so a successful Razorpay payment never gets reported as a failure
  // just because its capture is still finalising. The server returns
  // `{paid: false, processing: true}` while capture is in flight; we
  // retry with a 2s pause up to ~20s. Fixes 22 Dec 2026 client report
  // where paying on Razorpay bounced them back to the pay-fee page.
  verifyTransferFee: async (
    id: string,
    body: {
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
    },
  ): Promise<{ paid: true; feePaidAt: string }> => {
    for (let i = 0; i < 10; i++) {
      const result = await http.post<
        { paid: true; feePaidAt: string } | { paid: false; processing: true }
      >(`/v2/oeuvre/transfers/${encodeURIComponent(id)}/fee/verify`, body);
      if (result.paid) return result;
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(
      "Your payment is still processing with Razorpay. It will finalise shortly — refresh this page in a minute.",
    );
  },

  // --- Earnings + payouts ----------------------------------------------
  earnings: (): Promise<OeuvreEarnings> => http.get<OeuvreEarnings>("/v2/oeuvre/earnings"),

  requestPayout: (amountPaise: number): Promise<{ withdrawalId: string }> =>
    http.post<{ withdrawalId: string }>("/v2/oeuvre/withdrawals", { amountPaise }),

  // --- Public passport (NFC scan target) -------------------------------
  // No auth required — this is the page a passerby sees after scanning.
  publicPassport: (passportId: string): Promise<OeuvrePassport> =>
    http.get<OeuvrePassport>(`/v1/verify/oeuvre/${encodeURIComponent(passportId)}`),
};

export interface OeuvreEarnings {
  /** Already-settled resale royalties ready to withdraw, minus any
   *  pending request. In paise. */
  balancePaise: number;
  /** Platform-wide minimum withdrawal amount (same as .in — ₹1,000). */
  minWithdrawalPaise: number;
  /** True iff the user both has a bank account on profile AND has
   *  enough balance to request a payout right now. */
  canWithdraw: boolean;
  /** Bank account on profile — the destination for payouts. If false,
   *  nudge the user to the profile page before they can request. */
  bankAccountOnFile: boolean;
  withdrawals: Array<{
    id: string;
    amountPaise: number;
    status: "pending" | "completed" | "rejected";
    requestedAt: string;
    processedAt: string | null;
  }>;
}
