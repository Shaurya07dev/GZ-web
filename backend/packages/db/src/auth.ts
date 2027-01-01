// Firebase Auth (Admin SDK) integration — register/verify/role management.
// SECURITY (plan.md §5.2's rule, carried over unchanged by the pivot to
// Firestore): authorization decisions are always re-derived from the
// users/{uid} Firestore doc, NEVER trusted from the ID token's own custom
// claims. Custom claims ARE still set (via setUserRole) so the CLIENT SDK
// can make fast, non-authoritative UI decisions (e.g. "show the artist nav"
// before the first Firestore read resolves) — but the server-side
// RolesGuard (apps/api) reads Firestore, not the token, for the real check.

import { getAuth } from "firebase-admin/auth";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { getApps } from "firebase-admin/app";
import { Collections, userProfileCol, type PublicProfileDoc, type UserDoc, type UserRole } from "./collections.ts";
import { DbError } from "./errors.ts";

export class AuthError extends DbError {}

function authService() {
  const app = getApps()[0];
  if (!app) throw new AuthError("Firebase app not initialized — call createDb() first");
  return getAuth(app);
}

/** Firebase-hosted action links; callers extract the oobCode and build their own page URL. */
export function generatePasswordResetLink(email: string, continueUrl: string): Promise<string> {
  return authService().generatePasswordResetLink(email, { url: continueUrl, handleCodeInApp: false });
}
export function generateEmailVerificationLink(email: string, continueUrl: string): Promise<string> {
  return authService().generateEmailVerificationLink(email, { url: continueUrl, handleCodeInApp: false });
}
export async function userRecordByEmail(email: string): Promise<{ uid: string; displayName: string | null; emailVerified: boolean } | null> {
  try {
    const u = await authService().getUserByEmail(email);
    return { uid: u.uid, displayName: u.displayName ?? null, emailVerified: u.emailVerified };
  } catch {
    return null;
  }
}

export interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  /** Provider-supplied display name (Google etc.) — a default for the profile, never authoritative. */
  name: string | null;
  /** True when this sign-in also passed a second factor (Firebase MFA). */
  secondFactor: boolean;
}

/** Verifies a client-supplied Firebase ID token. Throws if invalid/expired.
 *  Pass `checkRevoked=true` for high-sensitivity routes (admin/aggregator
 *  writes) so a user who clicked "Sign out everywhere" can't keep using
 *  a still-unexpired token for up to an hour. Costs ~50-100ms RTT on the
 *  Firebase revocation check — fine for admin-tier traffic volume.
 *  Audit 5.3, 28 Nov 2026. */
export async function verifyIdToken(idToken: string, checkRevoked = false): Promise<VerifiedUser> {
  try {
    const decoded = await authService().verifyIdToken(idToken, checkRevoked);
    return { uid: decoded.uid, email: decoded.email ?? null, emailVerified: decoded.email_verified === true, name: typeof decoded.name === "string" ? decoded.name : null, secondFactor: Boolean(decoded.firebase?.sign_in_second_factor) };
  } catch (error) {
    throw new AuthError(`Invalid or expired ID token: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Roles a person can self-select at sign-up. `admin` is granted by hand in the Firestore console, never via a public route. */
export type SelfServeRole = Exclude<UserRole, "admin">;

export interface CreateUserProfileInput {
  email: string;
  name: string;
  role: SelfServeRole;
  phone?: string | null | undefined;
}

/**
 * Writes the Firestore side of an account for an EXISTING Firebase Auth
 * user: users/{uid} (+ publicProfiles/{uid} for artists) and the role
 * custom claim. Shared by password sign-up (registerUser) and the OAuth
 * bootstrap route, where Google/Apple already created the Auth user and
 * only the profile is missing. Throws AuthError if users/{uid} exists —
 * a role is chosen once, at sign-up, and never rewritten through this path.
 */
export async function createUserProfile(
  db: Firestore,
  uid: string,
  { email, name, role, phone = null }: CreateUserProfileInput,
): Promise<void> {
  // Admin role lockdown (owner directive 3 Nov 2026): the only path that
  // writes role:"admin" is the AdminSeed script (apps/api/src/admin-seed.ts),
  // which calls db.set() directly, not through this helper. Nothing in the UI
  // or in a self-serve route can elevate — the controller rejects it earlier,
  // but this is the second barrier in case a future caller forgets.
  if ((role as string) === "admin") {
    throw new AuthError("Admin accounts are seeded by the server, not registered through the app.");
  }
  const userRef = db.collection(Collections.users).doc(uid);
  if ((await userRef.get()).exists) throw new AuthError(`User ${uid} already has a profile`);

  // Firestore FIRST, then the Firebase role claim. If the order is
  // flipped and the Firestore write fails, we're left with a Firebase
  // user carrying a role claim that passes the RolesGuard but then
  // the controller can't find a profile doc and the user is stuck.
  // Audit 5.2, 28 Nov 2026.
  const userDoc: UserDoc = {
    firebaseUid: uid,
    role,
    // Always stamp roles[] too. Historically created blank and populated
    // only when oeuvre.enable() appended to it; result was that
    // .art-first signups (role="oeuvre") had no roles[] field, so the
    // admin's "Oeuvre users" page (which queries roles array-contains
    // "oeuvre") missed all of them. Client flag 1 Jan 2027.
    roles: [role],
    status: "pending",
    name,
    email,
    phone,
    createdAt: FieldValue.serverTimestamp() as unknown as FirebaseFirestore.Timestamp,
    lastLoginAt: null,
    roleGrants: [],
  };
  await userRef.set(userDoc);

  if (role === "artist") {
    const publicProfile: PublicProfileDoc = {
      name,
      headline: null,
      bio: null,
      location: null,
      profileImageUrl: null,
      website: null,
      socialProofVideoUrl: null,
      tier1SocialMedia: false,
      tier2ArtistAgreement: false,
      tier3FirstSale: false,
    };
    await db.collection(Collections.publicProfiles).doc(uid).set(publicProfile);
  }

  // Role claim LAST. If this throws, the user has a profile but no
  // claim — next login still works (RolesGuard reads the role from
  // the user doc too), only admin-grant features would be unavailable
  // until an admin re-stamps the claim.
  try {
    await authService().setCustomUserClaims(uid, { role, grants: [] });
  } catch (err) {
    // Roll the Firestore writes back so we don't leave a profile with
    // no claim. Delete is safe — this helper is only called inside
    // registerUser/bootstrap where the user doc didn't exist a moment
    // ago (checked above).
    try {
      await userRef.delete();
      if (role === "artist") {
        await db.collection(Collections.publicProfiles).doc(uid).delete();
      }
    } catch {}
    throw err;
  }
}

/**
 * Registers a new account: creates the Firebase Auth user, the
 * corresponding Firestore users/{uid} + publicProfiles/{uid} docs, and
 * sets the role custom claim. All three happen even though they're not in
 * one atomic transaction (Firebase Auth and Firestore are different
 * services with no shared transaction) — if the Firestore writes fail
 * after the Auth user is created, the auth user is deleted to avoid an
 * orphaned account that can log in but has no profile.
 */
export async function registerUser(
  db: Firestore,
  { email, password, name, role, phone = null }: CreateUserProfileInput & { password: string },
): Promise<{ uid: string }> {
  const auth = authService();
  const userRecord = await auth.createUser({ email, password, displayName: name });

  try {
    await createUserProfile(db, userRecord.uid, { email, name, role, phone });
    // Email + phone uniqueness claims. Firebase Auth already refuses
    // duplicate emails on createUser above, so the email claim here is
    // a belt-and-braces mirror so admin tooling has a single lookup
    // point. Phone is NOT enforced by Firebase Auth — this is the
    // real gate.
    const { claimIdentifier } = await import("./unique-identifiers.ts");
    await claimIdentifier(db, "email", email, userRecord.uid);
    if (phone) {
      await claimIdentifier(db, "phone", phone, userRecord.uid);
    }
  } catch (error) {
    await auth.deleteUser(userRecord.uid).catch(() => {}); // best-effort cleanup — don't mask the original error
    // Also release any identifier claims we managed to write before
    // the error, so a retried register call with a different uid can
    // succeed.
    try {
      const { releaseIdentifier } = await import("./unique-identifiers.ts");
      await releaseIdentifier(db, "email", email, userRecord.uid).catch(() => {});
      if (phone) await releaseIdentifier(db, "phone", phone, userRecord.uid).catch(() => {});
    } catch {}
    throw error;
  }

  return { uid: userRecord.uid };
}

/** Public view of users/{uid} — what GET /v1/auth/me returns. Never includes anything the guard wouldn't already have read. */
export interface CurrentUser {
  uid: string;
  role: UserRole;
  /** Every role the user holds, including the primary one. A user who
   *  signed up on .in as an artist and then opted into Oeuvre sees
   *  `roles: ["artist", "oeuvre"]` here; one who only did .in sees
   *  `["artist"]`. Mobile reads this to decide whether to show a role
   *  picker on sign-in (31 Dec 2026 client flag: Oeuvre-only users
   *  were landing on the collector portal). Falls back to `[role]`
   *  for pre-Oeuvre docs where the roles[] field was never written. */
  roles: UserRole[];
  status: UserDoc["status"];
  name: string;
  email: string;
  phone: string | null;
  /** True when markPhoneVerified has stamped phoneVerifiedAt on the user
   *  doc. False/undefined means the stored phone (if any) was typed in
   *  but never confirmed via WhatsApp OTP — the UI uses this to show a
   *  "Verify now" affordance in Profile → Phone. */
  phoneVerified: boolean;
  roleGrants: string[];
  /** The caller's uploaded profile photo, served from the API's bucket
   *  proxy. Null until they upload one. Lives on users/{uid}/profile/data
   *  rather than the user doc itself. */
  photoUrl: string | null;
}

/** Reads the caller's own profile and stamps lastLoginAt. Null if no users/{uid} doc (OAuth user who hasn't bootstrapped yet). */
export async function getCurrentUser(db: Firestore, uid: string, { touchLogin = true } = {}): Promise<CurrentUser | null> {
  const userRef = db.collection(Collections.users).doc(uid);
  const [userSnap, profileSnap] = await Promise.all([
    userRef.get(),
    db.doc(userProfileCol(uid) + "/data").get(),
  ]);
  if (!userSnap.exists) return null;
  const user = userSnap.data() as UserDoc;
  if (touchLogin) await userRef.update({ lastLoginAt: FieldValue.serverTimestamp() });
  const profile = profileSnap.data() as { profileImageUrl?: string | null } | undefined;
  return {
    uid,
    role: user.role,
    roles: user.roles ?? [user.role],
    status: user.status,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    phoneVerified: Boolean(user.phoneVerifiedAt),
    roleGrants: user.roleGrants ?? [],
    photoUrl: profile?.profileImageUrl ?? null,
  };
}

/** Grants a narrower RBAC permission (e.g. "platform_admin" for the rate-config console) on top of a user's coarse role. */
export async function grantRole(db: Firestore, uid: string, grant: string): Promise<void> {
  const auth = authService();
  const userRef = db.collection(Collections.users).doc(uid);
  const snap = await userRef.get();
  if (!snap.exists) throw new AuthError(`No user ${uid}`);
  const user = snap.data() as UserDoc;
  const grants = Array.from(new Set([...(user.roleGrants ?? []), grant]));

  await userRef.update({ roleGrants: grants });
  const authUser = await auth.getUser(uid);
  await auth.setCustomUserClaims(uid, { ...(authUser.customClaims ?? {}), grants });
}

/**
 * Change a user's password through the Admin SDK — used after a password-reset
 * OTP verifies. Separate from Firebase's own reset-link flow because we no
 * longer send that link; the user types the OTP on our screen and we apply
 * the new password here.
 */
export async function setPassword(uid: string, password: string): Promise<void> {
  if (password.length < 8) throw new AuthError("Password must be at least 8 characters");
  await authService().updateUser(uid, { password });
}

// Invalidates every refresh token the user holds, so any currently
// signed-in session needs to re-authenticate. Used by account-deletion
// approval so the scrubbed account can't continue to be used.
export async function revokeUserSessions(uid: string): Promise<void> {
  await authService().revokeRefreshTokens(uid);
  // Flip Firebase's own disabled flag so password/OAuth re-login also
  // bounces, not just token refresh.
  await authService().updateUser(uid, { disabled: true }).catch(() => {});
}

/**
 * Marks `users/{uid}.emailVerifiedAt` so the app knows the OTP step is done.
 * We also flip Firebase's own `emailVerified` so other places that read it
 * (admin tools, Firebase console) stay in sync.
 */
export async function markEmailVerified(db: Firestore, uid: string): Promise<void> {
  await db
    .collection(Collections.users)
    .doc(uid)
    .set({ emailVerifiedAt: FieldValue.serverTimestamp(), status: "active" }, { merge: true });
  await authService().updateUser(uid, { emailVerified: true });
}

/**
 * Stores the user's phone and marks it verified. Phone format is normalised
 * to a 10-digit Indian mobile on write (country code stripped) — the mobile
 * client and MSG91 can both tolerate +91 but the Firestore schema stays
 * compact.
 */
export async function markPhoneVerified(db: Firestore, uid: string, phone: string): Promise<void> {
  const digits = phone.replace(/\D/g, "");
  const normalised = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(normalised)) {
    throw new AuthError("Enter a valid 10-digit Indian mobile number");
  }
  await db
    .collection(Collections.users)
    .doc(uid)
    .set(
      { phone: normalised, phoneVerifiedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
}
