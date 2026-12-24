// Firebase *client* SDK — sign-in, and browser notifications if switched on. The browser never reads or writes
// Firestore directly (firestore.rules is write:false for clients and the
// NestJS API is the only data path); the SDK exists here purely to obtain
// an ID token that lib/api.ts forwards as `Authorization: Bearer`.
//
// Config is public by design (it identifies the project; it authorises
// nothing) and comes from NEXT_PUBLIC_FIREBASE_* — see .env.example.

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { setTokenSource } from "@/lib/id-token";

function readConfig() {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID;
  if (!apiKey || !authDomain || !projectId || !appId) {
    throw new Error(
      "Firebase web config is missing — set NEXT_PUBLIC_FIREBASE_API_KEY / AUTH_DOMAIN / PROJECT_ID / APP_ID in .env.local (see .env.example).",
    );
  }
  // Only browser notifications need the sender id (lib/browser-push.ts).
  return { apiKey, authDomain, projectId, appId, messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID };
}

let app: FirebaseApp | undefined;

export function firebaseApp(): FirebaseApp {
  if (!app) app = getApps()[0] ?? initializeApp(readConfig());
  return app;
}

// Lazy: importing this module on the server (a page's generateMetadata,
// say) must not throw when the env var isn't set there.
let authInstance: Auth | undefined;
export function firebaseAuth(): Auth {
  if (!authInstance) {
    authInstance = getAuth(firebaseApp());
    // Local demo stack only (backend `npm run demo:*`): sign in against the Auth
    // emulator, e.g. "127.0.0.1:9099". Unset in every real deployment.
    const emulator = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
    if (emulator) connectAuthEmulator(authInstance, `http://${emulator}`, { disableWarnings: true });
  }
  return authInstance;
}

export const googleProvider = new GoogleAuthProvider();
// Force the account picker every time. Without this, a user whose
// Google session is already warm (common when they JUST signed up
// with Google) gets auto-signed-in to the same account on every
// subsequent popup, with no way to escape — which was the bug when
// a user clicked "Sign up as aggregator" with an email already
// registered as artist: the role-mismatch guard threw, but clicking
// again just re-authenticated the same stale Google session. Audit
// 4.2, 28 Nov 2026.
googleProvider.setCustomParameters({ prompt: "select_account" });

/** Fresh ID token for the signed-in user, or null when nobody is signed in. */
export async function currentIdToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  let auth: Auth;
  try {
    auth = firebaseAuth();
    // onAuthStateChanged has to settle once after a reload before currentUser
    // is trustworthy; authStateReady() is the SDK's promise for exactly that.
    await auth.authStateReady();
  } catch (error) {
    // Missing config or a broken SDK: nobody can be signed in, and public reads must still go out.
    console.warn("Firebase Auth unavailable; sending the request signed out.", error);
    return null;
  }
  // Outside the try: a signed-in user whose token fails still gets the error.
  return auth.currentUser ? auth.currentUser.getIdToken() : null;
}

// From here on every API request asks Firebase, even before the role cookie is written (sign-in).
setTokenSource(currentIdToken);
