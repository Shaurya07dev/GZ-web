// Oeuvre self-custody platform client.
// Backed by backend/apps/api/src/oeuvre.controller.ts (/v2/oeuvre/* and
// /v1/verify/oeuvre/:passportId).
//
// Phase 1 (enable) landed 15 Dec 2026; Phase 2 (artwork CRUD, photo
// upload, NFC, transfers, passport) landed 16 Dec 2026. The standalone
// galleryzone.art web app (Phase 3) + mobile integration (Phase 4) land
// after this.

import { http } from "@/lib/api";
import type { UserRole } from "@/types/admin";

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
  dimensions: string;
  weightKg: number | null;
  photoPaths: string[];
  passportId: string;
  hasNfc: boolean;
  createdAt: string;
  updatedAt: string;
}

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
  dimensions?: string;
  weightKg?: number | null;
}

export interface UpdateOeuvreArtworkInput {
  title?: string;
  description?: string;
  artForm?: OeuvreArtForm;
  medium?: string;
  dimensions?: string;
  weightKg?: number | null;
}

export interface InitiateOeuvreTransferInput {
  artworkId: string;
  toEmail?: string | null;
  toPhone?: string | null;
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

  // --- Public passport (NFC scan target) -------------------------------
  // No auth required — this is the page a passerby sees after scanning.
  publicPassport: (passportId: string): Promise<OeuvrePassport> =>
    http.get<OeuvrePassport>(`/v1/verify/oeuvre/${encodeURIComponent(passportId)}`),
};
