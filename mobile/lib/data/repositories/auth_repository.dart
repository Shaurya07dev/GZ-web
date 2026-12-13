import '../models/account.dart';
import '../models/auth.dart';

/// Mirrors `services/authService.ts` exactly — no JWT (mock phase), fake
/// acks only. `simulateError` on each method is the same dev-only demo
/// toggle the web forms expose, kept for parity. A `Remote`-prefixed
/// dio-backed implementation swaps in behind this interface once SAD §4's
/// real JWT auth exists — screens never see the difference.
abstract class AuthRepository {
  Future<AuthAck> login(LoginInput input, {bool simulateError = false});
  Future<AuthAck> register(RegisterInput input, {bool simulateError = false});
  Future<AuthAck> forgotPassword(
    ForgotPasswordInput input, {
    bool simulateError = false,
  });
  Future<AuthResult> resetPassword(
    ResetPasswordInput input, {
    bool simulateError = false,
  });
  Future<AuthResult> verifyEmail({String? token, bool simulateError = false});

  /// Google sign-in. The `google_sign_in` plugin opens the account chooser;
  /// we exchange the Google ID token for a Firebase session and then look up
  /// the GalleryZone account. If none exists yet, [defaultRole] decides what
  /// to bootstrap — the register screen passes the role the user picked;
  /// the login screen passes null (which the API resolves to `customer` for
  /// a first-time Google signer).
  ///
  /// Not available in the offline mock — throws there.
  Future<AuthAck> loginWithGoogle({Role? defaultRole, String? name});

  /// Ends the session: the real backend forgets the tokens. The offline mock
  /// has nothing to forget.
  Future<void> signOut();

  /// The account-deletion request flow, the same one the website uses
  /// (`/v1/account/deletion`). Nothing is deleted until an admin approves.
  Future<AccountDeletionStatus> getAccountDeletionStatus();

  /// Files a deletion request. [reason] is required by the API.
  Future<void> requestAccountDeletion(String reason);

  /// Withdraws a request that is still pending.
  Future<void> cancelAccountDeletion();

  /// Checks that a stored session is still good and says who it belongs to —
  /// the server's own record of the account, including its role. Null when
  /// there is no session, or it has ended. The offline mock never has one:
  /// its "session" is just the role chosen on the device.
  Future<CurrentUser?> resumeSession();

  // --- OTP (3 Nov 2026) ------------------------------------------------------
  // Replace Firebase's email-verification link + reset-link with six-digit
  // OTPs issued by our own backend. Sign-up: register → sendEmailOtp
  // (purpose: signup) → user types code → verifyEmailOtp → sendPhoneOtp →
  // verifyPhoneOtp → land in portal. Password reset: sendEmailOtp
  // (purpose: password_reset) → resetPasswordWithOtp (one-shot).

  /// Six-digit code to the user's email, delivered via Resend. Silently
  /// accepts for a missing account on `password_reset` so the response
  /// shape doesn't leak whether an address is registered.
  Future<void> sendEmailOtp({required String email, required String purpose});

  /// Marks the signed-up account's email as verified. Pass the exact email
  /// that received the code and the six-digit code.
  Future<void> verifyEmailOtp({required String email, required String code});

  /// Six-digit SMS code via MSG91. Caller must be authenticated — the OTP
  /// records which uid it was issued for and `verifyPhoneOtp` refuses a
  /// code issued for a different account.
  Future<void> sendPhoneOtp({required String phone});

  /// Stores the number on the signed-in user and marks it verified.
  Future<void> verifyPhoneOtp({required String phone, required String code});

  /// One-shot reset: verifies the password-reset OTP and applies the new
  /// password together. No interim token, so a leaked verify response
  /// isn't replayable.
  Future<void> resetPasswordWithOtp({
    required String email,
    required String code,
    required String password,
  });
}
