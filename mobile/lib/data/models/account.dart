import 'auth.dart';

/// The signed-in account as the server knows it (`GET /v1/auth/me`). The role
/// here — read from the server's own record, never from the sign-in form or a
/// token claim — is what decides which portal opens.
class CurrentUser {
  const CurrentUser({
    required this.uid,
    required this.roleId,
    required this.roleIds,
    required this.status,
    required this.name,
    required this.email,
    this.phone,
    this.roleGrants = const [],
  });

  final String uid;

  /// `artist`, `aggregator`, `customer`, `oeuvre` or `admin` — kept as the raw
  /// string because `admin` is a real role the app deliberately has no portal
  /// for.
  final String roleId;

  /// Every role the user holds, including [roleId]. A user who did .in as an
  /// artist and then opted into Oeuvre has `['artist', 'oeuvre']`. Drives the
  /// role-picker on sign-in — without it, a multi-role account always lands
  /// on the primary role's portal, which bit the client 31 Dec 2026 when
  /// dual-account users couldn't reach their Oeuvre home.
  final List<String> roleIds;

  /// `pending`, `active`, `suspended` or `blocked`.
  final String status;
  final String name;
  final String email;
  final String? phone;
  final List<String> roleGrants;

  /// The portal role, or null for an account the app has no portal for
  /// (admin). See [isAdmin].
  Role? get role {
    for (final candidate in Role.values) {
      if (candidate.name == roleId) return candidate;
    }
    return null;
  }

  /// The subset of [roleIds] the mobile app has a portal for — i.e. every
  /// entry that maps to a [Role] value, which excludes `admin`. Used by the
  /// login flow to decide whether to show the role picker.
  List<Role> get portalRoles {
    final seen = <Role>{};
    for (final id in roleIds) {
      for (final candidate in Role.values) {
        if (candidate.name == id) seen.add(candidate);
      }
    }
    return seen.toList();
  }

  bool get isAdmin => roleId == 'admin';
}
