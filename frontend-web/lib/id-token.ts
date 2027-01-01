// The ID token lib/api.ts sends, without making every visitor download the
// Firebase SDK. Someone browsing signed out has no role cookie and needs no
// token, so the SDK loads only for a signed-in person, or on the sign-in pages
// (which import lib/firebase.ts themselves and so register it here).
import { readSessionRole } from "@/lib/session";

type TokenSource = () => Promise<string | null>;

let source: TokenSource | undefined;

export function setTokenSource(next: TokenSource): void {
  source = next;
}

export async function requestIdToken(): Promise<string | null> {
  if (!source) {
    // Try Firebase whenever there's ANY session-cookie presence OR a
    // real Firebase session might exist. Previously this gated on
    // `isSessionRole(cookie)` — but if the cookie ever got set to an
    // unrecognized value (e.g. "oeuvre", which CurrentUser.role can
    // hold since a .art-first user's role is oeuvre and authService
    // writes me.role straight to the cookie), readSessionRole() would
    // return null and we'd skip Firebase entirely. The request then
    // went out unauthenticated and the backend 401'd. Client flag 1
    // Jan 2027: admin's artist-balances page showed "Missing
    // Authorization". Now: if ANY gz_session cookie exists, load
    // Firebase and let it decide. No cookie at all → still cheap exit.
    if (typeof document !== "undefined" && !document.cookie.includes("gz_session=")) {
      return null;
    }
    try {
      await import("@/lib/firebase");
    } catch (error) {
      // The SDK didn't download: public reads must still go out.
      console.warn("Firebase Auth unavailable; sending the request signed out.", error);
      return null;
    }
  }
  return source ? source() : null;
}
