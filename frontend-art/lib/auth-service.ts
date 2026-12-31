import { http } from "./api";

// Bootstrap the backend user doc for a freshly-signed-in Firebase
// account. Without this call, the first authenticated API hit fails
// with 401 "No account record for this token" because the RolesGuard
// looks up `users/{uid}` in Firestore and nothing is there (the
// Firebase account exists, but the Firestore profile hasn't been
// created).
//
// Server-side at /v1/auth/bootstrap is idempotent — a second call for
// an already-bootstrapped user returns the existing profile with no
// writes. Safe to call on every sign-in/sign-up without risk of
// duplication.
//
// Role is always `customer` on .art: Oeuvre is for private collectors.
// The `oeuvre` role is added separately by oeuvreService.enable(),
// which flips a flag on the already-created user doc.
export const authService = {
  bootstrap: async (name?: string): Promise<void> => {
    try {
      await http.post("/v1/auth/bootstrap", {
        role: "customer" as const,
        ...(name ? { name } : {}),
      });
    } catch (error) {
      // 409 "profile_exists" means the doc already exists — not an error
      // from the client's perspective, the bootstrap succeeded on an
      // earlier attempt. Rethrow everything else so the sign-in flow
      // surfaces real failures (network, auth) rather than silently
      // leaving the user in the broken 401 state the client reported
      // on 31 Dec 2026.
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        (error as { status: number }).status === 409
      ) {
        return;
      }
      throw error;
    }
  },
};
