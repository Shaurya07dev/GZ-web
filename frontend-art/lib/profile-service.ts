// Profile client — hits the same /v1/me/profile endpoint as galleryzone.in.
// Shared backend; Oeuvre needs the bank-account fields so the 2% artist
// royalty on transfer (same concept as .in's COA/NFC resale royalty) can
// pay out to the account on file.

import { http } from "@/lib/api";

export interface OwnProfile {
  uid: string;
  email: string;
  phone: string | null;
  role: string;
  roles: string[];
  fullName: string | null;
  companyName: string | null;
  location: string | null;
  instagram: string | null;
  website: string | null;
  pan: string | null;
  gstin: string | null;
  bankAccountMasked: string | null;
  ifsc: string | null;
  bankHolderName: string | null;
  createdAt: string;
  photoUrl: string | null;
  // Many other fields exist on the backend — we only ask for what the
  // Oeuvre profile page edits. Patch is partial, so unknown keys are
  // simply not updated.
  [key: string]: unknown;
}

export interface ProfilePatch {
  fullName?: string;
  location?: string;
  instagram?: string | null;
  website?: string | null;
  bankAccountNumber?: string;
  ifsc?: string;
  bankHolderName?: string;
}

export const profileService = {
  get: (): Promise<OwnProfile> => http.get<OwnProfile>("/v1/me/profile"),
  patch: (body: ProfilePatch): Promise<OwnProfile> => http.patch<OwnProfile>("/v1/me/profile", body),
};
