// Firebase client SDK — sign-in only. The browser never reads or writes
// Firestore directly; the SDK is here purely to produce the ID token that
// lib/api.ts forwards as `Authorization: Bearer` to the NestJS backend.
//
// Same project as galleryzone.in (one Firebase, two web apps) — which
// means a user signed in on one site is recognised when they return via
// the other, and the roles[] array on the user doc determines what UI
// each site shows them.

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  GoogleAuthProvider,
  getAuth,
  setPersistence,
  type Auth,
} from "firebase/auth";

function readConfig() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID;
  if (!apiKey || !authDomain || !projectId || !appId) {
    throw new Error(
      "Firebase web config is missing — set NEXT_PUBLIC_FIREBASE_API_KEY / AUTH_DOMAIN / PROJECT_ID / APP_ID",
    );
  }
  return { apiKey, authDomain, projectId, appId };
}

let app: FirebaseApp | undefined;
function firebaseApp(): FirebaseApp {
  if (!app) app = getApps()[0] ?? initializeApp(readConfig());
  return app;
}

let authInstance: Auth | undefined;
export function firebaseAuth(): Auth {
  if (!authInstance) {
    authInstance = getAuth(firebaseApp());
    // Persist across reloads — the user signs in once per device,
    // same as .in.
    void setPersistence(authInstance, browserLocalPersistence).catch(() => {});
    const emulator = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
    if (emulator) connectAuthEmulator(authInstance, `http://${emulator}`, { disableWarnings: true });
  }
  return authInstance;
}

export const googleProvider = new GoogleAuthProvider();
// Force the account picker — matches .in's rationale (a user whose
// Google session is already warm would otherwise be signed back into
// the same account with no way to pick a different one).
googleProvider.setCustomParameters({ prompt: "select_account" });

/** Fresh ID token for the signed-in user, or null when nobody is signed in. */
export async function currentIdToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  let auth: Auth;
  try {
    auth = firebaseAuth();
    await auth.authStateReady();
  } catch (error) {
    console.warn("Firebase Auth unavailable; sending the request signed out.", error);
    return null;
  }
  return auth.currentUser ? auth.currentUser.getIdToken() : null;
}
