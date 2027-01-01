// Admin Oeuvre API client — backs the /admin/oeuvre/* pages.
// Backed by backend/apps/api/src/admin-oeuvre.controller.ts.

import { http } from "@/lib/api";

export interface AdminOeuvreUser {
  userId: string;
  displayName: string;
  email: string;
  primaryRole: string;
  roles: string[];
  artworkCount: number;
  nfcLinkedCount: number;
  pendingOutgoingTransfers: number;
  createdAt: string;
}

export type AdminOeuvreReviewStatus = "draft" | "submitted" | "approved" | "rejected";

export interface AdminOeuvreArtwork {
  id: string;
  ownerId: string;
  ownerDisplayName: string;
  ownerEmail: string;
  title: string;
  /** Owner's long-form "About this piece" — the text the client was looking
   *  for 31 Dec 2026 when they said they couldn't see "about the artwork"
   *  on the admin review page. Was present on the server payload but missing
   *  from this interface, so the UI never rendered it. */
  description: string;
  artForm: string;
  medium: string;
  dimensions: string;
  artistName: string;
  yearCreated: number | null;
  acquiredNote: string | null;
  photoPaths: string[];
  passportId: string;
  hasNfc: boolean;
  reviewStatus: AdminOeuvreReviewStatus;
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
  nfc: {
    tagUid: string | null;
    linkedAt: string | null;
    lockedAt: string | null;
  } | null;
}

export type AdminOeuvreTransferFeeStatus = "unpaid" | "paid" | "not_applicable";

export interface AdminOeuvreTransfer {
  id: string;
  artworkId: string;
  artworkTitle: string;
  fromUserId: string;
  fromDisplayName: string;
  fromEmail: string;
  toUserId: string | null;
  toDisplayName: string | null;
  toEmail: string | null;
  toContact: { email: string | null; phone: string | null };
  status: "pending" | "accepted" | "rejected" | "expired" | "cancelled";
  initiatedAt: string;
  decidedAt: string | null;
  reason: string | null;
  expiresAt: string;
  givingPricePaise: number;
  feeAmountPaise: number;
  artistRoyaltyPaise: number;
  platformFeePaise: number;
  feeStatus: AdminOeuvreTransferFeeStatus;
  feePaidAt: string | null;
}

export interface AdminOeuvreSettlement {
  transferId: string;
  artworkId: string;
  artworkTitle: string;
  fromDisplayName: string;
  fromEmail: string;
  toDisplayName: string | null;
  toEmail: string | null;
  artistDisplayName: string;
  artistEmail: string;
  givingPricePaise: number;
  feeAmountPaise: number;
  artistSharePaise: number;
  platformSharePaise: number;
  providerPaymentId: string;
  capturedAt: string;
}

export interface AdminOeuvreArtistLiability {
  artistUserId: string;
  artistDisplayName: string;
  artistEmail: string;
  settlementCount: number;
  totalArtistSharePaise: number;
}

export const adminOeuvreService = {
  listUsers: (): Promise<{ users: AdminOeuvreUser[] }> =>
    http.get("/v1/admin/oeuvre/users"),

  listArtworks: (): Promise<{ artworks: AdminOeuvreArtwork[] }> =>
    http.get("/v1/admin/oeuvre/artworks"),

  listTransfers: (): Promise<{ transfers: AdminOeuvreTransfer[] }> =>
    http.get("/v1/admin/oeuvre/transfers"),

  listSettlements: (): Promise<{
    settlements: AdminOeuvreSettlement[];
    artistLiabilities: AdminOeuvreArtistLiability[];
  }> => http.get("/v1/admin/oeuvre/settlements"),

  unlinkNfc: (artworkId: string, reason: string): Promise<{ ok: true }> =>
    http.post(`/v1/admin/oeuvre/artworks/${encodeURIComponent(artworkId)}/unlink-nfc`, { reason }),

  approve: (artworkId: string): Promise<{ ok: true }> =>
    http.post(`/v1/admin/oeuvre/artworks/${encodeURIComponent(artworkId)}/approve`, {}),

  reject: (artworkId: string, reason: string): Promise<{ ok: true }> =>
    http.post(`/v1/admin/oeuvre/artworks/${encodeURIComponent(artworkId)}/reject`, { reason }),

  markCommission: (artworkId: string, isCommission: boolean): Promise<{ ok: true }> =>
    http.post(`/v1/admin/oeuvre/artworks/${encodeURIComponent(artworkId)}/mark-commission`, { isCommission }),
};
