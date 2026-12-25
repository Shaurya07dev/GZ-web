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
    if (!readSessionRole()) return null;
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
