/// Mirrors `services/authService.ts` + `features/auth/schemas/auth-schemas.ts`.
/// Plain classes, not freezed — these are transient form inputs, not data
/// that needs `copyWith`/persistence, and there are five of them here vs.
/// the domain models elsewhere, not worth the codegen for this shape.
/// Oeuvre added 18 Dec 2026 for the galleryzone.art self-custody collector
/// platform. It is a primary role on its own — users signed up on .art have
/// `role: "oeuvre"` on the server, land in `/oeuvre`, and never see the .in
/// marketplace, dashboard or aggregator surfaces. Multi-role users exist
/// too (a marketplace customer who later opts into Oeuvre carries both),
/// but the one held here is the PRIMARY role as returned by /v1/auth/me.
enum Role { artist, aggregator, customer, oeuvre }

/// Where this account's deletion request stands, as `GET /v1/account/deletion`
/// reports it.
enum AccountDeletionStatus { none, pending, approved, rejected }

class LoginInput {
  const LoginInput({
    required this.email,
    required this.password,
    this.rememberMe = false,
  });

  final String email;
  final String password;
  final bool rememberMe;
}

class RegisterInput {
  const RegisterInput({
    required this.role,
    required this.name,
    required this.email,
    required this.phone,
    required this.password,
    required this.acceptedTerms,
    this.companyName,
    this.contactPerson,
  });

  final Role role;
  final String name;
  final String email;
  final String phone;
  final String password;
  final bool acceptedTerms;
  final String? companyName; // required only when role == aggregator
  final String? contactPerson; // required only when role == aggregator
}

class ForgotPasswordInput {
  const ForgotPasswordInput({required this.email});
  final String email;
}

class ResetPasswordInput {
  const ResetPasswordInput({
    required this.password,
    required this.confirmPassword,
    this.token,
  });
  final String password;
  final String confirmPassword;
  final String? token;
}

/// `login`/`register`/`forgotPassword` all resolve this on success.
///
/// [role] is set by a backend that knows it (the real API reads it from the
/// account's own record). The offline mock can't know, so it leaves it null
/// and the form falls back to the "sign in as" choice.
class AuthAck {
  const AuthAck({
    required this.email,
    this.role,
    this.name,
    this.availableRoles = const [],
  });
  final String email;
  /// Primary role — the server's preferred default. Null in the offline mock
  /// or when a client needs to fall back to a picker.
  final Role? role;
  final String? name;
  /// Every portal role the account carries. When length > 1, the login
  /// screen shows a chooser — otherwise it routes straight to [role].
  /// 31 Dec 2026: added so a user who's both an .in artist and an .art
  /// Oeuvre collector can pick which hat to wear per session, instead of
  /// being forced into the primary one.
  final List<Role> availableRoles;
}

/// `resetPassword`/`verifyEmail` resolve this on success.
class AuthResult {
  const AuthResult({this.success = true});
  final bool success;
}
