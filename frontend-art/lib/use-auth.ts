"use client";

import { useCallback, useEffect, useState } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  sendPasswordResetEmail,
  updateProfile,
  type User,
} from "firebase/auth";
import { firebaseAuth, googleProvider } from "./firebase";
import { authService } from "./auth-service";
import { oeuvreService } from "./oeuvre-service";

// One hook, three screens. The sign-in / sign-up / forgot-password
// pages all consume this. Deliberately thin — the complex multi-role
// logic (roles[], role switcher) belongs on galleryzone.in, not here.
//
// First-time sign-up flow:
//   1. createUserWithEmailAndPassword on Firebase
//   2. POST /v2/oeuvre/enable on our backend — creates the user profile
//      in Firestore (via the roles.guard bootstrap path) with role
//      "oeuvre" appended. Idempotent so a repeat on existing account is
//      a no-op.
//   3. navigate to /oeuvre dashboard

export interface OeuvreAuthState {
  user: User | null;
  loading: boolean;
}

export function useAuthState(): OeuvreAuthState {
  const [state, setState] = useState<OeuvreAuthState>({ user: null, loading: true });

  useEffect(() => {
    let mounted = true;
    let bootstrappedForUid: string | null = null;
    const unsub = onAuthStateChanged(firebaseAuth(), (user) => {
      if (mounted) setState({ user, loading: false });
      // Recovery for users who signed up BEFORE the bootstrap fix
      // shipped (31 Dec 2026). Their Firebase account exists but no
      // Firestore user doc — every authenticated call 401s with "No
      // account record for this token". Bootstrapping here on
      // auth-state-change means they just reload the page once and the
      // next API call works. Idempotent, so already-bootstrapped users
      // pay nothing. Tracked per-uid so we don't re-fire on every
      // refresh of the same session.
      if (user && bootstrappedForUid !== user.uid) {
        bootstrappedForUid = user.uid;
        authService.bootstrap(user.displayName ?? undefined).catch(() => {
          // Non-fatal: if bootstrap fails (network, backend down) the
          // subsequent API call will surface the real error. Don't
          // block auth state resolution on it.
        });
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  return state;
}

// Firebase SDK errors read as `Firebase: Error (auth/<code>).` — not
// for end users. Map the ones a person can actually hit to a sentence
// they can act on. Mirrors frontend-web/services/authService.ts to keep
// copy consistent between the two sites. Unmapped codes fall back to
// the SDK's raw message (better than hiding what the user saw).
function toFriendly(error: unknown): Error {
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
      ? ((error as { code: string }).code)
      : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return new Error("Invalid email or password.");
    case "auth/email-already-in-use":
      return new Error(
        "An account with this email already exists. Sign in instead.",
      );
    case "auth/weak-password":
      return new Error("Password is too weak — use at least 8 characters.");
    case "auth/too-many-requests":
      return new Error("Too many attempts. Please wait a moment and try again.");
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
      return new Error(
        "An account already exists with this email, but was created with a different sign-in method. Use email + password instead, or 'Forgot password?' if you don't remember it.",
      );
    case "auth/operation-not-allowed":
      return new Error(
        "Google sign-in isn't available right now. Please sign in with your email and password.",
      );
    case "auth/unauthorized-domain":
      return new Error(
        "Sign-in isn't configured for this address. Please contact support@galleryzone.in.",
      );
    case "auth/internal-error":
      // Firebase's catch-all when identitytoolkit returns 5xx or an
      // unparseable body. In practice: Google provider not enabled
      // for this project, OR the Cloud Console OAuth client is
      // missing the Firebase handler redirect URI
      // (https://galleryzone-prod.firebaseapp.com/__/auth/handler), OR
      // the web OAuth client id isn't wired to Firebase. The user
      // can't fix any of those, so give them a workable alternative
      // and a channel to report it.
      return new Error(
        "Google sign-in isn't working right now. Please use email + password, and email support@galleryzone.in so we can fix it.",
      );
    default:
      return error instanceof Error ? error : new Error("Something went wrong.");
  }
}

export function useAuthActions() {
  const signInEmail = useCallback(async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(firebaseAuth(), email, password);
    } catch (error) {
      throw toFriendly(error);
    }
    // Bootstrap FIRST so the user doc exists before any role-guarded
    // call runs. RolesGuard throws 401 "No account record for this
    // token" otherwise — client report 31 Dec 2026 on a fresh Oeuvre
    // signup that saved a draft and hit this error. Idempotent.
    await authService.bootstrap();
    // Ensure the user has oeuvre enabled — idempotent, so safe to call
    // on every sign-in. Existing marketplace users who sign in here
    // automatically get oeuvre added to their roles[].
    await oeuvreService.enable().catch(() => {
      // 400 "oeuvre_not_enabled" shouldn't come back from enable()
      // itself; any failure here (e.g. network) is non-fatal to login.
    });
  }, []);

  const signUpEmail = useCallback(async (email: string, password: string, displayName: string) => {
    let cred;
    try {
      cred = await createUserWithEmailAndPassword(firebaseAuth(), email, password);
    } catch (error) {
      throw toFriendly(error);
    }
    if (displayName) {
      await updateProfile(cred.user, { displayName }).catch(() => {});
    }
    // Create the backend user doc. Without this, every subsequent
    // authenticated call fails with 401 "No account record for this
    // token" (RolesGuard looks up users/{uid} — Firebase has the auth
    // record but Firestore has no profile). Pass the display name so
    // the user doc isn't just an email.
    await authService.bootstrap(displayName);
    // Then opt into Oeuvre. If the user already has a marketplace
    // account, enable() just appends the oeuvre role.
    await oeuvreService.enable().catch(() => {});
  }, []);

  const signInGoogle = useCallback(async () => {
    try {
      await signInWithPopup(firebaseAuth(), googleProvider);
    } catch (error) {
      throw toFriendly(error);
    }
    // Same bootstrap-first rule applies to Google sign-ins — a fresh
    // Google account has no Firestore user doc.
    await authService.bootstrap();
    await oeuvreService.enable().catch(() => {});
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(firebaseAuth(), email);
    } catch (error) {
      throw toFriendly(error);
    }
  }, []);

  const signOut = useCallback(async () => {
    await fbSignOut(firebaseAuth());
  }, []);

  return { signInEmail, signUpEmail, signInGoogle, forgotPassword, signOut };
}
