// The account's own profile — read and edit. Three docs make up a
// profile and this module is the only place that knows the split:
//   users/{uid}                 identity (name, email, phone) — the guard reads it
//   users/{uid}/profile/data    private facts (PAN, GSTIN, bank mask, pickup address, socials)
//   publicProfiles/{uid}        what the artist page shows (headline, bio, location)
// Bank account numbers go to users/{uid}/financial/data, which no read
// route ever returns; the profile keeps only the masked tail.
//
// Compliance states move one way from here: saving a GSTIN puts gstStatus
// at "submitted" (an admin decides from there, moderation.ts); saving a
// different GSTIN after a decision resets it to "submitted".

import type { Firestore } from "firebase-admin/firestore";
import {
  Collections,
  userFinancialCol,
  userProfileCol,
  type FinancialDoc,
  type ProfileDoc,
  type PublicProfileDoc,
  type TourId,
  type UserDoc,
} from "./collections.ts";
import { DbError } from "./errors.ts";
import { decryptField, encryptField } from "./field-encryption.ts";

export class ProfileUpdateError extends DbError {}

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const PINCODE_RE = /^[1-9][0-9]{5}$/;

const EMPTY_PROFILE: ProfileDoc = {
  bio: null,
  profileImageUrl: null,
  headline: null,
  location: null,
  instagram: null,
  website: null,
  pan: null,
  gstin: null,
  gstStatus: "not_submitted",
  aadhaarStatus: "not_submitted",
  aadhaarMasked: null,
  bankAccountMasked: null,
  ifsc: null,
  pickupLine1: null,
  pickupLine2: null,
  pickupCity: null,
  pickupState: null,
  pickupPincode: null,
  pickupCountry: null,
  earningsAbove5L: false,
  socialProofVideoUrl: null,
  companyName: null,
  galleryzoneRating: null,
};

export interface OwnProfile extends ProfileDoc {
  uid: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserDoc["role"];
  status: UserDoc["status"];
  createdAt: string;
}

export async function getOwnProfile(db: Firestore, uid: string): Promise<OwnProfile | null> {
  const [userSnap, profileSnap] = await Promise.all([
    db.collection(Collections.users).doc(uid).get(),
    db.collection(userProfileCol(uid)).doc("data").get(),
  ]);
  const user = userSnap.data() as UserDoc | undefined;
  if (!user) return null;
  const profile = { ...EMPTY_PROFILE, ...((profileSnap.data() as Partial<ProfileDoc> | undefined) ?? {}) };
  return {
    ...profile,
    uid,
    fullName: user.name,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt?.toDate().toISOString() ?? new Date(0).toISOString(),
  };
}

export interface ProfilePatch {
  fullName?: string | undefined;
  phone?: string | null | undefined;
  headline?: string | null | undefined;
  bio?: string | null | undefined;
  location?: string | null | undefined;
  instagram?: string | null | undefined;
  website?: string | null | undefined;
  socialProofVideoUrl?: string | null | undefined;
  pan?: string | null | undefined;
  gstin?: string | null | undefined;
  companyName?: string | null | undefined;
  /** Full account number — stored in the financial doc, masked on the profile. */
  bankAccountNumber?: string | null | undefined;
  ifsc?: string | null | undefined;
  /** Name on the bank account. Shown on admin payouts and sent to
   *  RazorpayX as the bank_account.name on createFundAccount. */
  bankHolderName?: string | null | undefined;
  pickupLine1?: string | null | undefined;
  pickupLine2?: string | null | undefined;
  pickupCity?: string | null | undefined;
  pickupState?: string | null | undefined;
  pickupPincode?: string | null | undefined;
  pickupCountry?: string | null | undefined;
  /** Aadhaar masked tail (aggregator direct-submit path). A non-null
   *  value here also bumps aadhaarStatus → "submitted" so the admin
   *  KYC queue picks it up. Artists use DigiLocker instead — this
   *  field is only exposed on the aggregator form. */
  aadhaarMasked?: string | null | undefined;
  tourCompleted?: { tour: TourId; version: number } | undefined;
}

const clean = (v: string | null | undefined): string | null => {
  if (v === undefined || v === null) return null;
  const t = v.trim();
  return t.length ? t : null;
};

export async function updateOwnProfile(db: Firestore, uid: string, patch: ProfilePatch): Promise<OwnProfile> {
  const userRef = db.collection(Collections.users).doc(uid);
  const profileRef = db.collection(userProfileCol(uid)).doc("data");
  const publicRef = db.collection(Collections.publicProfiles).doc(uid);
  const financialRef = db.collection(userFinancialCol(uid)).doc("data");

  const [userSnap, profileSnap] = await Promise.all([userRef.get(), profileRef.get()]);
  const user = userSnap.data() as UserDoc | undefined;
  if (!user) throw new ProfileUpdateError(`No user ${uid}`);
  const current = { ...EMPTY_PROFILE, ...((profileSnap.data() as Partial<ProfileDoc> | undefined) ?? {}) };

  const userUpdate: Partial<UserDoc> = {};
  if (patch.fullName !== undefined) {
    const name = patch.fullName.trim();
    if (name.length < 2) throw new ProfileUpdateError("Name is too short");
    userUpdate.name = name;
  }
  if (patch.phone !== undefined) {
    const phone = clean(patch.phone)?.replace(/[\s-]/g, "") ?? null;
    if (phone && !/^(\+91)?[6-9]\d{9}$/.test(phone)) throw new ProfileUpdateError("Enter a 10-digit Indian mobile number");
    userUpdate.phone = phone ? phone.replace(/^\+91/, "") : null;
    // A different number has not been confirmed, and WhatsApp updates must not go to it until it has.
    if (userUpdate.phone !== (user.phone ?? null)) userUpdate.phoneVerifiedAt = null;
  }

  const profileUpdate: Partial<ProfileDoc> = {};
  const set = <K extends keyof ProfileDoc>(key: K, value: ProfileDoc[K]) => {
    profileUpdate[key] = value;
  };
  if (patch.headline !== undefined) set("headline", clean(patch.headline)?.slice(0, 120) ?? null);
  if (patch.bio !== undefined) set("bio", clean(patch.bio)?.slice(0, 2000) ?? null);
  if (patch.location !== undefined) set("location", clean(patch.location)?.slice(0, 80) ?? null);
  if (patch.instagram !== undefined) set("instagram", clean(patch.instagram)?.replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/$/, "") ?? null);
  if (patch.website !== undefined) set("website", clean(patch.website)?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? null);
  if (patch.socialProofVideoUrl !== undefined) set("socialProofVideoUrl", clean(patch.socialProofVideoUrl));
  if (patch.tourCompleted) set("toursCompleted", { ...current.toursCompleted, [patch.tourCompleted.tour]: patch.tourCompleted.version });
  if (patch.companyName !== undefined) set("companyName", clean(patch.companyName)?.slice(0, 120) ?? null);
  if (patch.pan !== undefined) {
    const pan = clean(patch.pan)?.toUpperCase() ?? null;
    if (pan && !PAN_RE.test(pan)) throw new ProfileUpdateError("PAN must look like ABCDE1234F");
    set("pan", pan);
  }
  if (patch.gstin !== undefined) {
    const gstin = clean(patch.gstin)?.toUpperCase() ?? null;
    if (gstin && !GSTIN_RE.test(gstin)) throw new ProfileUpdateError("GSTIN must be the 15-character registration number");
    set("gstin", gstin);
    if (gstin !== current.gstin) set("gstStatus", gstin ? "submitted" : "not_submitted");
  }
  if (patch.ifsc !== undefined) {
    const ifsc = clean(patch.ifsc)?.toUpperCase() ?? null;
    if (ifsc && !IFSC_RE.test(ifsc)) throw new ProfileUpdateError("IFSC must look like HDFC0001234");
    set("ifsc", ifsc);
    // Any change to IFSC resets payout approval — admin reviews the pair
    // (bank account + IFSC) together. Keep rejection notes intact so the
    // artist can see why their last attempt was refused.
    if (ifsc !== current.ifsc) {
      set("payoutStatus", ifsc ? "submitted" : "not_submitted");
      // IFSC change means a different branch — the cached fund account
      // pointed at the old pair, clear it so the next payout creates a
      // fresh one. Same reasoning as the bankAccountMasked change below.
      set("razorpayxFundAccountId", null);
    }
  }
  if (patch.bankHolderName !== undefined) {
    const name = clean(patch.bankHolderName);
    set("bankHolderName", name);
  }
  if (patch.aadhaarMasked !== undefined) {
    // Aggregator direct-submit path (artists use DigiLocker instead).
    // Accept the masked tail as-is from the client ("XXXX XXXX 1234")
    // and bump aadhaarStatus → "submitted" so the row shows up in the
    // admin /moderation/kyc queue. Only bump the status when going
    // from "not_submitted" to populated — don't revert an already-
    // approved aadhaar if the user re-enters the field.
    const masked = clean(patch.aadhaarMasked)?.slice(0, 32) ?? null;
    set("aadhaarMasked", masked);
    if (masked && (current.aadhaarStatus ?? "not_submitted") === "not_submitted") {
      set("aadhaarStatus", "submitted");
    } else if (!masked && current.aadhaarStatus === "submitted") {
      // Cleared before an admin reviewed it — revert the queue entry.
      set("aadhaarStatus", "not_submitted");
    }
  }
  if (patch.pickupCountry !== undefined) {
    const country = clean(patch.pickupCountry)?.toUpperCase() ?? null;
    if (country && !/^[A-Z]{2}$/.test(country)) {
      throw new ProfileUpdateError("Country must be a 2-letter ISO code");
    }
    set("pickupCountry", country);
  }
  if (patch.pickupPincode !== undefined) {
    const pin = clean(patch.pickupPincode);
    // Pincode shape depends on the country. The India-only format stays
    // strict (every Indian artist today). Elsewhere we accept any 3–12
    // alphanumeric string with spaces or hyphens — the frontend has the
    // country-specific pattern that actually guides the artist.
    const effectiveCountry =
      (patch.pickupCountry !== undefined ? clean(patch.pickupCountry) : current.pickupCountry)?.toUpperCase() ?? "IN";
    if (pin) {
      if (effectiveCountry === "IN") {
        if (!PINCODE_RE.test(pin)) throw new ProfileUpdateError("PIN code must be 6 digits");
      } else if (!/^[A-Z0-9][A-Z0-9\s\-]{1,10}[A-Z0-9]$/i.test(pin)) {
        throw new ProfileUpdateError("Postal code must be 3–12 characters");
      }
    }
    set("pickupPincode", pin);
  }
  for (const key of ["pickupLine1", "pickupLine2", "pickupCity", "pickupState"] as const) {
    if (patch[key] !== undefined) set(key, clean(patch[key])?.slice(0, 120) ?? null);
  }

  let financialUpdate: Partial<FinancialDoc> | null = null;
  if (patch.bankAccountNumber !== undefined) {
    const acct = clean(patch.bankAccountNumber)?.replace(/\s/g, "") ?? null;
    if (acct && !/^\d{9,18}$/.test(acct)) throw new ProfileUpdateError("Bank account number should be 9–18 digits");
    // The same guards the form applies, enforced here too: repeated digits or a straight run are test entries, not accounts.
    if (acct && (/^(\d)\1+$/.test(acct) || "01234567890123456789".includes(acct) || "98765432109876543210".includes(acct))) {
      throw new ProfileUpdateError("That doesn't look like a real account number");
    }
    // AES-256-GCM at rest — client-flagged pre-launch audit 14 Nov 2026:
    // the field was named "Encrypted" but the raw digits were being
    // written. Encrypt here so a Firestore export / misconfigured backup /
    // admin-SDK log dump doesn't expose cleartext bank numbers. The masked
    // tail is still stored unencrypted on the profile doc (that's what the
    // UI shows — "•••• 4521" is safe public-facing info).
    financialUpdate = { bankAccountEncrypted: encryptField(acct) };
    const nextMasked = acct ? `•••• ${acct.slice(-4)}` : null;
    set("bankAccountMasked", nextMasked);
    // Same rule as the IFSC change above: any bank-account edit resets
    // payout approval. "Approved" doesn't carry forward onto a new account.
    if (nextMasked !== current.bankAccountMasked) {
      set("payoutStatus", nextMasked ? "submitted" : "not_submitted");
      // The cached RazorpayX fund account id pointed at the OLD bank
      // account; clear it so the next payout creates a fresh fund
      // account against the new one. Contact id stays — a contact is
      // the user, not the bank, and reusing it saves one API call.
      set("razorpayxFundAccountId", null);
    }
  }

  // Uniqueness gate (runs BEFORE the batch so a failed claim leaves no
  // partial state). We re-claim each field that's part of the patch
  // and whose value actually changed — identical values are a no-op,
  // new values that clash with another uid throw UniqueIdentifierError
  // which propagates back to the controller as a 409.
  //
  // Ordering matters: we claim NEW values first, THEN release OLD ones.
  // reclaimIdentifier does this atomically per field inside its own
  // runTransaction, so a failed claim never strands the user with
  // their old value gone.
  const { reclaimIdentifier } = await import("./unique-identifiers.ts");
  if (userUpdate.phone !== undefined) {
    await reclaimIdentifier(db, "phone", {
      uid,
      previousValue: user.phone ?? null,
      nextValue: userUpdate.phone,
    });
  }
  if (profileUpdate.pan !== undefined) {
    await reclaimIdentifier(db, "pan", {
      uid,
      previousValue: current.pan ?? null,
      nextValue: profileUpdate.pan ?? null,
    });
  }
  if (profileUpdate.gstin !== undefined) {
    await reclaimIdentifier(db, "gstin", {
      uid,
      previousValue: current.gstin ?? null,
      nextValue: profileUpdate.gstin ?? null,
    });
  }
  if (patch.bankAccountNumber !== undefined) {
    // Audit 4.3 — we can't recover the previous raw number (the only
    // thing on disk is the encrypted blob and the masked tail), but
    // the uniqueIdentifiers doc id is derivable from a SHA-256 hash
    // of the raw value. We store that hash on financialCol/data
    // alongside the encrypted number so a subsequent bank-account
    // change can release the previous claim by doc id — no raw
    // number ever leaves the encryption boundary.
    const rawNext = patch.bankAccountNumber?.trim() ? patch.bankAccountNumber.trim().replace(/\s/g, "") : null;
    const { claimIdentifier, releaseByDocId, computeDocId } = await import("./unique-identifiers.ts");
    const existingFinancial = (await financialRef.get()).data() as FinancialDoc | undefined;
    const previousDocId = existingFinancial?.bankAccountHash
      ? `bankAccount:${existingFinancial.bankAccountHash}`
      : null;
    if (rawNext) {
      await claimIdentifier(db, "bankAccount", rawNext, uid);
      const nextDocId = computeDocId("bankAccount", rawNext);
      // Previous and next doc ids are identical when the user retypes
      // the same number — don't release in that case.
      if (previousDocId && previousDocId !== nextDocId) {
        await releaseByDocId(db, previousDocId, uid);
      }
      financialUpdate = {
        ...(financialUpdate ?? {}),
        bankAccountHash: nextDocId.slice("bankAccount:".length),
      };
    } else {
      // User cleared their bank account.
      if (previousDocId) await releaseByDocId(db, previousDocId, uid);
      financialUpdate = { ...(financialUpdate ?? {}), bankAccountHash: null };
    }
  }

  const batch = db.batch();
  if (Object.keys(userUpdate).length) batch.update(userRef, userUpdate);
  if (Object.keys(profileUpdate).length) batch.set(profileRef, { ...current, ...profileUpdate }, { merge: true });
  if (financialUpdate) batch.set(financialRef, financialUpdate, { merge: true });
  if (user.role === "artist" || user.role === "aggregator") {
    const pub: Partial<PublicProfileDoc> = {};
    if (userUpdate.name) pub.name = userUpdate.name;
    if (profileUpdate.headline !== undefined) pub.headline = profileUpdate.headline;
    if (profileUpdate.bio !== undefined) pub.bio = profileUpdate.bio;
    if (profileUpdate.location !== undefined) pub.location = profileUpdate.location;
    if (profileUpdate.website !== undefined) pub.website = profileUpdate.website;
    if (profileUpdate.socialProofVideoUrl !== undefined) pub.socialProofVideoUrl = profileUpdate.socialProofVideoUrl;
    if (profileUpdate.instagram !== undefined || profileUpdate.website !== undefined) {
      const projected = { ...current, ...profileUpdate };
      pub.tier1SocialMedia = Boolean(projected.instagram || projected.website);
    }
    if (Object.keys(pub).length) batch.set(publicRef, pub, { merge: true });
  }
  await batch.commit();

  const updated = await getOwnProfile(db, uid);
  if (!updated) throw new ProfileUpdateError(`No user ${uid}`);
  return updated;
}

/**
 * Whether this user's GSTIN has been approved by an admin, not merely typed
 * in. An aggregator needs it before they can reserve anything (client, 30 Sep
 * 2026); for an artist it is optional and only earns better access to the sales
 * channels. It no longer decides TDS: that follows the year's sales
 * (artist-sales.ts).
 */
export async function hasApprovedGst(db: Firestore, uid: string): Promise<boolean> {
  if (!uid) return false;
  const snap = await db.collection(userProfileCol(uid)).doc("data").get();
  return (snap.data() as Partial<ProfileDoc> | undefined)?.gstStatus === "approved";
}

/**
 * Set (or clear) the signed-in account's profile photo. Mirrors the
 * profileImageUrl onto publicProfiles for artists/aggregators so the public
 * card shows it without a second query.
 *
 * The URL is the API's own /v1/images/profiles/{uid}/{file} path, which
 * carries an immutable cache header — each upload gets a fresh key so
 * replacing the photo invalidates the browser cache automatically.
 */
export async function setProfilePhotoUrl(
  db: Firestore,
  uid: string,
  photoUrl: string | null,
): Promise<void> {
  const userRef = db.collection(Collections.users).doc(uid);
  const profileRef = db.collection(userProfileCol(uid)).doc("data");
  const publicRef = db.collection(Collections.publicProfiles).doc(uid);
  const userSnap = await userRef.get();
  const user = userSnap.data() as UserDoc | undefined;
  if (!user) throw new ProfileUpdateError(`No user ${uid}`);
  const batch = db.batch();
  batch.set(profileRef, { profileImageUrl: photoUrl }, { merge: true });
  if (user.role === "artist" || user.role === "aggregator") {
    batch.set(publicRef, { profileImageUrl: photoUrl }, { merge: true });
  }
  await batch.commit();
}

/** The uid that currently owns a profile-photo object key, or null. */
export async function getProfilePhotoUrl(db: Firestore, uid: string): Promise<string | null> {
  const snap = await db.collection(userProfileCol(uid)).doc("data").get();
  return (snap.data() as Partial<ProfileDoc> | undefined)?.profileImageUrl ?? null;
}

/** Payouts to artists and aggregators need admin-approved KYC (the approval email promises exactly that). */
export async function hasApprovedKyc(db: Firestore, uid: string): Promise<boolean> {
  if (!uid) return false;
  const snap = await db.collection(userProfileCol(uid)).doc("data").get();
  return (snap.data() as Partial<ProfileDoc> | undefined)?.aadhaarStatus === "approved";
}

/**
 * Full bank details for a user, for the automated-payout path.
 * Returns null when any required field is missing.
 *
 * Decrypts the account number from the (uid)/financial/data document;
 * callers MUST only use it to construct an outbound payout request —
 * NEVER log it, NEVER return it to a client. The caller passes it to
 * RazorpayX which stores it on its side; our returned value should
 * drop out of scope immediately after.
 */
export async function getBankDetailsForPayout(
  db: Firestore,
  uid: string,
): Promise<{
  accountNumber: string;
  ifsc: string;
  holderName: string;
  razorpayxContactId: string | null;
  razorpayxFundAccountId: string | null;
} | null> {
  if (!uid) return null;
  const [profileSnap, financialSnap] = await Promise.all([
    db.collection(userProfileCol(uid)).doc("data").get(),
    db.collection(userFinancialCol(uid)).doc("data").get(),
  ]);
  const profile = profileSnap.data() as Partial<ProfileDoc> | undefined;
  const financial = financialSnap.data() as Partial<FinancialDoc> | undefined;
  const ifsc = profile?.ifsc?.trim();
  const holderName = profile?.bankHolderName?.trim();
  const encrypted = financial?.bankAccountEncrypted;
  if (!ifsc || !holderName || !encrypted) return null;
  const accountNumber = decryptField(encrypted);
  if (!accountNumber) return null;
  return {
    accountNumber,
    ifsc,
    holderName,
    razorpayxContactId: profile?.razorpayxContactId ?? null,
    razorpayxFundAccountId: profile?.razorpayxFundAccountId ?? null,
  };
}

/**
 * Cache RazorpayX identifiers on the profile so a second payout doesn't
 * create duplicate contacts + fund accounts. Idempotent — called after
 * every createPayout, writes only the fields provided.
 */
export async function cacheRazorpayxIds(
  db: Firestore,
  uid: string,
  input: { contactId?: string; fundAccountId?: string },
): Promise<void> {
  const patch: Partial<ProfileDoc> = {};
  if (input.contactId !== undefined) patch.razorpayxContactId = input.contactId;
  if (input.fundAccountId !== undefined) patch.razorpayxFundAccountId = input.fundAccountId;
  if (Object.keys(patch).length === 0) return;
  await db
    .collection(userProfileCol(uid))
    .doc("data")
    .set(patch, { merge: true });
}

/** Oeuvre users don't go through the full KYC moderation pipeline — the
 *  2% resale royalty payout just needs a bank account on the profile
 *  (added via the .art profile page or the mobile profile screen). The
 *  bank account is still stored in the same ProfileDoc; the difference
 *  is Oeuvre skips the aadhaarStatus approval gate. */
export async function hasOeuvreBankAccount(db: Firestore, uid: string): Promise<boolean> {
  if (!uid) return false;
  const snap = await db.collection(userProfileCol(uid)).doc("data").get();
  const p = snap.data() as Partial<ProfileDoc> | undefined;
  return Boolean(p?.bankAccountMasked?.trim()) && Boolean(p?.ifsc?.trim());
}

/**
 * An artist cannot send a new listing to review until EVERY piece of
 * infrastructure the platform needs to actually sell the piece is on file.
 * Drafts and edits to an already-listed piece are unaffected.
 *
 * Previously only PAN + approved Aadhaar were checked (owner-reported 31
 * Oct 2026). Extended 9 Nov 2026 after the Shiprocket integration landed:
 * without a pickup address the shipment booking throws and the order
 * blocks at checkout; without bank details the eventual payout has
 * nowhere to go. Each missing piece now tells the artist exactly what to
 * fix — see [listingReadinessIssues].
 */
export async function hasKycForListing(db: Firestore, uid: string): Promise<boolean> {
  return (await listingReadinessIssues(db, uid)).length === 0;
}

export type ListingReadinessIssue =
  | "pan_missing"
  | "aadhaar_not_approved"
  | "pickup_address_incomplete"
  | "bank_account_missing"
  | "phone_missing";

/**
 * The specific gaps blocking a submit-to-review, in the order the profile
 * page lists them. Empty array = ready to list. Used by the controller to
 * render a precise error ("Add your bank account before submitting") instead
 * of a generic "KYC incomplete" that leaves the artist guessing.
 */
export async function listingReadinessIssues(db: Firestore, uid: string): Promise<ListingReadinessIssue[]> {
  if (!uid) return ["pan_missing", "aadhaar_not_approved", "pickup_address_incomplete", "bank_account_missing", "phone_missing"];
  const [profileSnap, userSnap] = await Promise.all([
    db.collection(userProfileCol(uid)).doc("data").get(),
    db.collection(Collections.users).doc(uid).get(),
  ]);
  const profile = profileSnap.data() as Partial<ProfileDoc> | undefined;
  const user = userSnap.data() as Partial<UserDoc> | undefined;
  const issues: ListingReadinessIssue[] = [];
  if (!profile?.pan?.trim()) issues.push("pan_missing");
  if (profile?.aadhaarStatus !== "approved") issues.push("aadhaar_not_approved");
  // Pickup address — line1 + city + state + pincode are ALL required by
  // Shiprocket's /orders/create/adhoc. Tightened 16 Nov 2026 after a live
  // order's shipment booking 422ed on an artist who had only filled
  // line1 + pincode; the Shiprocket API does NOT in fact resolve city +
  // state from pincode at booking time (contrary to the comment the
  // earlier version of this file carried).
  const hasPickup =
    Boolean(profile?.pickupLine1?.trim()) &&
    Boolean(profile?.pickupCity?.trim()) &&
    Boolean(profile?.pickupState?.trim()) &&
    Boolean(profile?.pickupPincode?.trim());
  if (!hasPickup) issues.push("pickup_address_incomplete");
  // Phone — Shiprocket uses pickup_phone to SMS the artist about the
  // courier pickup window. Without it, the artist won't know when to be
  // ready. Enforced at listing time so the first sale doesn't fail to
  // book at the worst possible moment.
  if (!user?.phone?.trim()) issues.push("phone_missing");
  // Bank account — without an account number + IFSC the admin has
  // nothing to remit the artist's payout to.
  const hasBank = Boolean(profile?.bankAccountMasked?.trim()) && Boolean(profile?.ifsc?.trim());
  if (!hasBank) issues.push("bank_account_missing");
  return issues;
}

/** Human sentence for each readiness gap — used in the 400 error title. */
export function listingReadinessMessage(issue: ListingReadinessIssue): string {
  switch (issue) {
    case "pan_missing":
      return "Add your PAN in Profile → KYC before submitting.";
    case "aadhaar_not_approved":
      return "Verify your Aadhaar in Profile → KYC and wait for approval before submitting.";
    case "pickup_address_incomplete":
      return "Add a complete pickup address in Profile → KYC so the courier can collect the piece.";
    case "bank_account_missing":
      return "Add your bank account in Profile → KYC so GalleryZone can pay you when the piece sells.";
    case "phone_missing":
      return "Add and verify your mobile number in Profile → Account — the courier needs it to arrange pickup.";
  }
}
