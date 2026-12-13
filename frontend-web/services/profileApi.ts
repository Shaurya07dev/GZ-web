// The signed-in account's own profile on the API (GET/PATCH /v1/me/profile)
// — shared by the artist KYC form, the collector settings page and the
// aggregator profile. Bank account numbers are write-only: the API keeps
// the full number in a doc no read route returns and hands back a mask.

import { http } from "@/lib/api";
import { compressImage } from "@/lib/image/compress";

export interface OwnProfileDto {
  uid: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: "artist" | "aggregator" | "customer" | "admin";
  status: string;
  createdAt: string;
  bio: string | null;
  profileImageUrl: string | null;
  headline: string | null;
  location: string | null;
  instagram: string | null;
  website: string | null;
  pan: string | null;
  gstin: string | null;
  gstStatus: "not_submitted" | "submitted" | "approved" | "rejected";
  aadhaarStatus: "not_submitted" | "submitted" | "approved" | "rejected";
  /** The reviewer's reason for the latest rejection; null once approved. */
  gstReviewNote?: string | null;
  aadhaarReviewNote?: string | null;
  /** Onboarding tours finished: tour → the version seen. */
  toursCompleted?: Partial<Record<"customer" | "artist" | "aggregator" | "admin", number>>;
  aadhaarMasked: string | null;
  bankAccountMasked: string | null;
  ifsc: string | null;
  /** Payout approval status. Separate from KYC: an artist can be KYC-
   *  verified (identity confirmed) without yet having payout approval
   *  (bank account confirmed). Both are required before settlements
   *  release. Older profiles may not carry the field at all — treat
   *  that as "not_submitted". */
  payoutStatus?: "not_submitted" | "submitted" | "approved" | "rejected" | null;
  payoutReviewNote?: string | null;
  pickupLine1: string | null;
  pickupLine2: string | null;
  pickupCity: string | null;
  pickupState: string | null;
  pickupPincode: string | null;
  /** ISO 3166-1 alpha-2 country code of the pickup address. Null on older
   *  profiles — the form falls back to "IN" on read. */
  pickupCountry: string | null;
  earningsAbove5L: boolean;
  /** GalleryZone's own 0–10 rating of the artist, set by an admin. Null
   *  until an admin has rated them. Only exposed on the artist's own
   *  profile and in admin views; never shown to buyers. */
  galleryzoneRating: number | null;
  socialProofVideoUrl: string | null;
  companyName: string | null;
  /** Artists only: the Early Artist Program's free period. Null for every other role. */
  freeAccess?: FreeAccess | null;
}

export interface FreeAccess {
  /** When the free period ends, ISO. */
  until: string;
  months: number;
  /** On the survey list: a full year instead of six months. */
  surveyRespondent: boolean;
  active: boolean;
}

export type OwnProfilePatch = Partial<{
  fullName: string;
  phone: string | null;
  headline: string | null;
  bio: string | null;
  location: string | null;
  instagram: string | null;
  website: string | null;
  socialProofVideoUrl: string | null;
  pan: string | null;
  gstin: string | null;
  companyName: string | null;
  bankAccountNumber: string | null;
  ifsc: string | null;
  pickupLine1: string | null;
  pickupLine2: string | null;
  pickupCity: string | null;
  pickupState: string | null;
  pickupPincode: string | null;
  pickupCountry: string | null;
  /** Aadhaar masked tail — aggregator submit-for-review path. Server
   *  also bumps aadhaarStatus → "submitted" on first set. */
  aadhaarMasked: string | null;
  tourCompleted: { tour: "customer" | "artist" | "aggregator" | "admin"; version: number };
}>;

export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PROFILE_PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ProfilePhotoContentType = (typeof PROFILE_PHOTO_CONTENT_TYPES)[number];

interface UploadUrlResponse {
  key: string;
  uploadUrl: string;
  expiresInSeconds: number;
  method: "PUT";
  headers: { "Content-Type": ProfilePhotoContentType };
}

export const profileApi = {
  get: () => http.get<OwnProfileDto>("/v1/me/profile"),
  update: (patch: OwnProfilePatch) => http.patch<OwnProfileDto>("/v1/me/profile", patch),

  // --- Photo upload ---------------------------------------------------------
  // Browser-side flow:
  //   1. requestPhotoUploadUrl → API returns a presigned PUT
  //   2. PUT the file bytes straight to the bucket
  //   3. confirmPhoto(key) tells the API to accept and point the account at it
  // Keeps the API off the hot path: file bytes never traverse our server.
  async uploadPhoto(original: File): Promise<string> {
    const file = await compressImage(original, "avatar");
    const type = file.type;
    if (!(PROFILE_PHOTO_CONTENT_TYPES as readonly string[]).includes(type)) {
      throw new Error("Choose a JPEG, PNG or WebP image.");
    }
    if (file.size > PROFILE_PHOTO_MAX_BYTES) {
      throw new Error("Profile photos must be 5 MB or smaller. Please resize and try again.");
    }
    const slot = await http.post<UploadUrlResponse>("/v1/me/profile/photo/upload-url", {
      contentType: type,
      contentLength: file.size,
    });
    const put = await fetch(slot.uploadUrl, {
      method: "PUT",
      headers: slot.headers,
      body: file,
    });
    if (!put.ok) {
      throw new Error("Could not upload your photo. Check your connection and try again.");
    }
    const confirmed = await http.post<{ photoUrl: string }>("/v1/me/profile/photo/confirm", {
      key: slot.key,
    });
    return confirmed.photoUrl;
  },
  async removePhoto() {
    await http.delete("/v1/me/profile/photo");
  },
};
