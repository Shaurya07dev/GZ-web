import {
  applyActionCode,
  confirmPasswordReset,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "firebase/auth";
import { firebaseAuth, googleProvider } from "@/lib/firebase";
import { http, isApiError } from "@/lib/api";
import { disableBrowserPush } from "@/lib/browser-push";
import { signIn, signOut, type SessionRole } from "@/lib/session";
import type {
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  Role,
} from "@/features/auth/schemas/auth-schemas";

// Real auth. Sign-in is a Firebase client SDK flow (email/password or
// Google); the backend never sees a password. What the backend owns is the
// Firestore profile behind users/{uid} — the ONLY authoritative source of
// role/status — reached via:
//   POST /v1/auth/register   email+password sign-up
//   POST /v1/auth/bootstrap  OAuth first login (Auth user exists, profile doesn't)
//   GET  /v1/auth/me         the caller's profile
// After any successful sign-in the role from /me is written to the
// gz_session cookie that proxy.ts guards routes with (lib/session.ts), so
// the route guard and the header keep working exactly as before — just
// fed by the backend instead of a "sign in as" toggle.
//

export interface CurrentUser {
  uid: string;
  role: SessionRole;
  /** Every role the user holds, including the primary [role]. Populated
   *  by the backend at getCurrentUser; falls back to [role] for
   *  pre-Oeuvre docs. Used by the shared account menu to surface a
   *  "Open Oeuvre" link when a .in user also has the oeuvre role
   *  (client flag 1 Jan 2027: Sai signed in on .in and saw the artist
   *  dashboard with no indication that their .art / Oeuvre account
   *  even existed). */
  roles: string[];
  status: "pending" | "active" | "suspended" | "blocked";
  name: string;
  email: string;
  phone: string | null;
  /** True once the stored phone has been confirmed via WhatsApp OTP.
   *  False when the user typed a number but never completed OTP
   *  (e.g. signup skipped it because WhatsApp was down). The Profile →
   *  Phone section uses this to show a "Verify now" affordance. */
  phoneVerified: boolean;
  roleGrants: string[];
  /** The signed-in account's profile photo; null until they upload one. */
  photoUrl: string | null;
}

export interface AuthAck {
  email: string;
  role: SessionRole;
}

export interface AuthResult {
  success: true;
}

const CANCELLED_POPUP_CODES = new Set([
  "auth/popup-closed-by-user",
  "auth/cancelled-popup-request",
]);

function firebaseCode(error: unknown): string | null {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : null;
}

// The SDK's messages ("Firebase: Error (auth/invalid-credential).") are
// not for end users. Map the ones a person can actually hit.
function friendlyAuthError(error: unknown): Error {
  switch (firebaseCode(error)) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return new Error("Invalid email or password");
    case "auth/too-many-requests":
      return new Error(
        "Too many attempts. Please wait a moment and try again.",
      );
    case "auth/user-disabled":
      return new Error("This account has been disabled.");
    case "auth/invalid-action-code":
    case "auth/expired-action-code":
      return new Error("This link is invalid or has expired. Request a new one.");
    case "auth/popup-blocked":
      return new Error(
        "Your browser blocked the sign-in window. Allow pop-ups and try again.",
      );
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return new Error("Google sign-in was cancelled.");
    case "auth/network-request-failed":
      return new Error("Network error. Check your connection and try again.");
    case "auth/account-exists-with-different-credential":
      // Firebase refuses to link two providers to the same email by
      // default. A friendly message beats the stock one for the common
      // case: the user previously signed up with email+password and is
      // now trying Google, or vice versa.
      return new Error(
        "An account already exists with this email, but was created with a different sign-in method. Sign in with your password, or use the 'Forgot password?' link if you don't remember it.",
      );
    case "auth/operation-not-allowed":
      // Google sign-in is disabled in the Firebase Console. Not a user
      // error — an ops/config problem — but the user needs a sentence
      // they can act on (email instead).
      return new Error(
        "Google sign-in isn't available right now. Please sign in with your email and password.",
      );
    case "auth/unauthorized-domain":
      // The current host isn't in Firebase Auth's Authorized domains
      // list. Usually means the site was deployed to a URL nobody told
      // Firebase about.
      return new Error(
        "Sign-in isn't configured for this address. Please contact support@galleryzone.in.",
      );
    case "auth/internal-error":
      // This is Firebase's catch-all when identitytoolkit returns a
      // 500 or a response it couldn't parse. In practice it fires when
      // Google sign-in is MISCONFIGURED on the project side:
      //   1. Google provider disabled in Firebase Console
      //   2. Web client id missing from the Google Cloud OAuth consent
      //      screen, or
      //   3. Redirect URI not set in the Cloud Console OAuth client
      //      (should be https://galleryzone-prod.firebaseapp.com/__/auth/handler).
      // The user can't fix any of those; tell them to use email
      // sign-in and ask them to let us know so we can fix the config.
      return new Error(
        "Google sign-in isn't working right now. Please use email + password, and let us know at support@galleryzone.in so we can fix it.",
      );
    default:
      return error instanceof Error ? error : new Error("Something went wrong.");
  }
}

/** Renders a role as the article + noun we use in user-facing error
 *  messages ("an artist", "an aggregator", "a collector"). */
function describeRole(role: string): string {
  switch (role) {
    case "artist":
      return "an artist";
    case "aggregator":
      return "an aggregator";
    case "customer":
      return "a collector";
    case "admin":
      return "an admin";
    default:
      return role;
  }
}

/** Reads /me and mirrors the role into the session cookie. */
async function establishSession(rememberMe = true): Promise<CurrentUser> {
  const me = await http.get<CurrentUser>("/v1/auth/me");
  signIn(me.role, { persistent: rememberMe });
  return me;
}

export const authService = {
  login: async (
    input: LoginInput,
  ): Promise<AuthAck> => {
    try {
      await signInWithEmailAndPassword(
        firebaseAuth(),
        input.email,
        input.password,
      );
    } catch (error) {
      throw friendlyAuthError(error);
    }
    try {
      const me = await establishSession(input.rememberMe);
      return { email: me.email, role: me.role };
    } catch (error) {
      // Signed in to Firebase but no profile: can't be routed anywhere useful.
      await firebaseSignOut(firebaseAuth()).catch(() => {});
      if (isApiError(error, 401)) {
        throw new Error(
          "No GalleryZone account exists for this sign-in yet. Create one first.",
        );
      }
      throw error;
    }
  },

  /**
   * Google sign-in. On the login page (no `role`) an account must already
   * exist; on the register page the form's chosen role is used to create
   * the profile the first time. Resolves null when the person closed the
   * popup — not an error, just nothing happened.
   */
  loginWithGoogle: async (
    options: { role?: Role; name?: string } = {},
  ): Promise<AuthAck | null> => {
    let credential;
    try {
      credential = await signInWithPopup(firebaseAuth(), googleProvider);
    } catch (error) {
      const code = firebaseCode(error);
      if (code && CANCELLED_POPUP_CODES.has(code)) return null;
      throw friendlyAuthError(error);
    }
    try {
      const me = await establishSession();
      // Role mismatch guard — user clicked "Sign up as <aggregator>"
      // but this Google account is already registered as <artist>. We
      // used to silently log them into the existing role and dump them
      // on the wrong dashboard; now we refuse the sign-up and tell
      // them to log in under their existing role instead.
      if (options.role && me.role !== options.role) {
        await firebaseSignOut(firebaseAuth()).catch(() => {});
        throw new Error(
          `This Google account is already registered as ${describeRole(me.role)}. Log in from the ${describeRole(me.role)} login page instead — a single Google account cannot hold two different GalleryZone roles.`,
        );
      }
      return { email: me.email, role: me.role };
    } catch (error) {
      if (!isApiError(error, 401)) throw error;
      if (!options.role) {
        await firebaseSignOut(firebaseAuth()).catch(() => {});
        throw new Error(
          "No GalleryZone account exists for this Google account yet. Create one first.",
        );
      }
      const me = await http.post<CurrentUser>("/v1/auth/bootstrap", {
        role: options.role,
        name: options.name ?? credential.user.displayName ?? undefined,
      });
      signIn(me.role);
      return { email: me.email, role: me.role };
    }
  },

  register: async (
    input: RegisterInput,
  ): Promise<AuthAck> => {
    // companyName/contactPerson (aggregator) have no backend field yet —
    // the aggregator profile flow captures them later.
    await http.post<{ uid: string }>("/v1/auth/register", {
      email: input.email,
      password: input.password,
      name: input.name,
      role: input.role,
      phone: input.phone,
    });
    try {
      await signInWithEmailAndPassword(
        firebaseAuth(),
        input.email,
        input.password,
      );
    } catch (error) {
      throw friendlyAuthError(error);
    }
    const me = await establishSession();
    return { email: me.email, role: me.role };
  },

  // Non-committal by design: Firebase itself reveals nothing about whether
  // the address belongs to an account (Email Enumeration Protection), and
  // neither does this — the resolved payload is the same either way.
  // The API sends a branded reset email (Resend) whose link lands on
  // /reset-password?token=<oobCode>; it always answers 202 so the UI can't
  // be used to probe which addresses have accounts.
  //
  // Legacy link-based reset. Kept so an old email that already landed in
  // someone's inbox still works; the new flow goes through sendEmailOtp +
  // resetPasswordWithOtp below.
  forgotPassword: async (
    input: ForgotPasswordInput,
  ): Promise<{ email: string }> => {
    await http.post("/v1/auth/password-reset", { email: input.email });
    return { email: input.email };
  },

  // --- OTP flow (3 Nov 2026) -------------------------------------------------
  // Replaces the Firebase email-verification link with a six-digit code the
  // user types on our own screen. Sign-up is unchanged below (register still
  // creates the Firebase user + Firestore profile); after register succeeds
  // the UI calls sendEmailOtp({purpose: "signup"}), waits for the user to
  // type the code, calls verifyEmailOtp. Then the phone-number step kicks
  // in with sendPhoneOtp/verifyPhoneOtp.
  //
  // Password reset is one shot: sendEmailOtp({purpose: "password_reset"})
  // then resetPasswordWithOtp(code, newPassword) — no interim "verify"
  // step, so a leaked verify response doesn't give an attacker a token.

  sendEmailOtp: async (input: {
    email: string;
    purpose: "signup" | "password_reset";
  }): Promise<{ accepted: true }> => {
    await http.post("/v1/auth/email-otp/send", input);
    return { accepted: true };
  },

  verifyEmailOtp: async (input: {
    email: string;
    code: string;
    purpose: "signup" | "password_reset";
  }): Promise<{ verified: true; uid: string | null }> => {
    return http.post("/v1/auth/email-otp/verify", input);
  },

  /**
   * Issues a phone OTP via WhatsApp (the only channel as of 21 Nov 2026).
   *
   * Two success shapes:
   *   { accepted: true }
   *     — WhatsApp sent; caller moves user to the code-entry screen.
   *   { accepted: false, deferred: true, reason }
   *     — WhatsApp failed (recipient not on WhatsApp, Meta rate limit,
   *       network error, etc.). Caller should let signup continue,
   *       surface `reason` as a friendly inline message, and point the
   *       user to Profile → Phone to retry verification later.
   */
  sendPhoneOtp: async (input: {
    phone: string;
  }): Promise<
    | { accepted: true }
    | { accepted: false; deferred: true; reason: string }
  > => {
    const response = await http.post<
      | { accepted: true }
      | { accepted: false; deferred: true; reason?: string }
    >("/v1/auth/phone-otp/send", input);
    if (response.accepted === false && response.deferred) {
      return {
        accepted: false,
        deferred: true,
        reason:
          response.reason ??
          "Phone verification is temporarily unavailable. You can verify your number later from your profile.",
      };
    }
    return { accepted: true };
  },

  verifyPhoneOtp: async (input: {
    phone: string;
    code: string;
  }): Promise<{ verified: true }> => {
    return http.post("/v1/auth/phone-otp/verify", input);
  },

  resetPasswordWithOtp: async (input: {
    email: string;
    code: string;
    password: string;
  }): Promise<{ reset: true }> => {
    return http.post("/v1/auth/reset-password", input);
  },

  resendVerification: async (): Promise<void> => {
    await http.post("/v1/auth/resend-verification");
  },

  // `token` is Firebase's oobCode from the emailed link (?oobCode=…).
  resetPassword: async (
    input: ResetPasswordInput & { token?: string },
  ): Promise<AuthResult> => {
    if (!input.token) {
      throw new Error("This reset link is missing its code. Request a new one.");
    }
    try {
      await confirmPasswordReset(firebaseAuth(), input.token, input.password);
    } catch (error) {
      throw friendlyAuthError(error);
    }
    return { success: true };
  },

  verifyEmail: async (input: {
    token?: string;
  }): Promise<AuthResult> => {
    if (!input.token) {
      throw new Error("This verification link is missing its code.");
    }
    try {
      await applyActionCode(firebaseAuth(), input.token);
    } catch (error) {
      throw friendlyAuthError(error);
    }
    return { success: true };
  },

  logout: async (): Promise<void> => {
    // While the account can still be asked: this browser must not keep showing its notifications.
    await disableBrowserPush();
    signOut();
    await firebaseSignOut(firebaseAuth()).catch(() => {});
  },
};
