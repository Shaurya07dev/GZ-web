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
    const unsub = onAuthStateChanged(firebaseAuth(), (user) => {
      if (mounted) setState({ user, loading: false });
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  return state;
}

export function useAuthActions() {
  const signInEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(firebaseAuth(), email, password);
    // Ensure the user has oeuvre enabled — idempotent, so safe to call
    // on every sign-in. Existing marketplace users who sign in here
    // automatically get oeuvre added to their roles[].
    await oeuvreService.enable().catch(() => {
      // 400 "oeuvre_not_enabled" shouldn't come back from enable()
      // itself; any failure here (e.g. network) is non-fatal to login.
    });
  }, []);

  const signUpEmail = useCallback(async (email: string, password: string, displayName: string) => {
    const cred = await createUserWithEmailAndPassword(firebaseAuth(), email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName }).catch(() => {});
    }
    // First sign-up triggers the backend's /v1/auth/bootstrap flow on
    // the next authenticated request (RolesGuard creates the profile
    // on-demand). We call enable() to also append the oeuvre role.
    // If the user already has a marketplace account, enable() just
    // opts them into oeuvre instead of creating a new user.
    await oeuvreService.enable().catch(() => {});
  }, []);

  const signInGoogle = useCallback(async () => {
    await signInWithPopup(firebaseAuth(), googleProvider);
    await oeuvreService.enable().catch(() => {});
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(firebaseAuth(), email);
  }, []);

  const signOut = useCallback(async () => {
    await fbSignOut(firebaseAuth());
  }, []);

  return { signInEmail, signUpEmail, signInGoogle, forgotPassword, signOut };
}
