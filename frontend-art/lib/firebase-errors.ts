// Translate Firebase Auth error codes into user-facing sentences.
// Same shape as frontend-web's error-mapping, trimmed to the codes
// the Oeuvre auth surface can actually hit (email+password + Google
// popup; no phone auth, no multi-factor).

export function firebaseAuthErrorMessage(error: unknown): string {
  const code = (error && typeof error === "object" && "code" in error
    ? (error as { code?: string }).code
    : undefined) ?? "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "Email or password is wrong. Try again?";
    case "auth/user-not-found":
      return "No account with that email. Create one?";
    case "auth/email-already-in-use":
      return "That email is already registered. Try signing in instead.";
    case "auth/invalid-email":
      return "That doesn't look like a valid email.";
    case "auth/weak-password":
      return "Pick a longer password — at least 8 characters.";
    case "auth/network-request-failed":
      return "No internet. Check your connection and try again.";
    case "auth/popup-closed-by-user":
      return "You closed the Google sign-in window. Try again?";
    case "auth/popup-blocked":
      return "Your browser blocked the Google sign-in popup. Allow it, then try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes before trying again.";
    default:
      if (error instanceof Error && error.message) return error.message;
      return "Something went wrong. Try again?";
  }
}
