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
// Role is `oeuvre` on .art — was `customer` briefly (earlier 31 Dec
// 2026 commit 791d3dd) but the client immediately flagged that Oeuvre
// users signed into the mobile app as collectors. Reason: the mobile
// login reads the user doc's primary `role` field and routes on it
// (mobile/lib/features/auth/screens/login_screen.dart:80), and
// `role=customer` sent them to /account instead of /oeuvre. With
// role=oeuvre here, the same user lands on the Oeuvre portal in the
// app — NFC button, transfer flow, everything — without needing a
// separate account.
//
// oeuvreService.enable() is still called after bootstrap, but now it's
// a no-op for brand-new signups (role already set to oeuvre). It's
// kept in the flow so existing marketplace users who sign into .art
// with the same email still get the `oeuvre` role APPENDED to their
// roles[] array.
export const authService = {
  bootstrap: async (name?: string): Promise<void> => {
    try {
      await http.post("/v1/auth/bootstrap", {
        role: "oeuvre" as const,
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
