import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/mock/mock_oeuvre_repository.dart';
import '../../../data/models/oeuvre.dart';
import '../../../data/repositories/oeuvre_repository.dart';

/// The one place a concrete repository is named — `core/backend.dart`
/// overrides this to the real HTTP-backed impl in production builds.
final oeuvreRepositoryProvider = Provider<OeuvreRepository>((ref) {
  return MockOeuvreRepository();
});

/// Signed-in user's Oeuvre collection. `autoDispose` so switching accounts
/// doesn't leak the previous person's list into memory.
final oeuvreArtworksProvider =
    FutureProvider.autoDispose<List<OeuvreArtwork>>((ref) {
  return ref.watch(oeuvreRepositoryProvider).myArtworks();
});

/// One artwork by id. Null when the signed-in user doesn't own it.
final oeuvreArtworkProvider =
    FutureProvider.autoDispose.family<OeuvreArtwork?, String>((ref, id) {
  return ref.watch(oeuvreRepositoryProvider).getArtwork(id);
});

/// Every transfer touching the signed-in account — both directions.
final oeuvreTransfersProvider =
    FutureProvider.autoDispose<List<OeuvreTransfer>>((ref) {
  return ref.watch(oeuvreRepositoryProvider).myTransfers();
});

/// Public passport read by id. Shared with the in-app verify page in
/// wave 4 — not rendered from the signed-in artwork directly because the
/// passport endpoint resolves against the chain, not the current owner.
final oeuvrePassportProvider =
    FutureProvider.autoDispose.family<OeuvrePassport?, String>((ref, passportId) {
  return ref.watch(oeuvreRepositoryProvider).getPassport(passportId);
});

/// The Oeuvre user's profile (name, phone, bank). Backed by the shared
/// /v1/me/profile endpoint — autoDispose so switching accounts doesn't
/// leak a stale profile.
final oeuvreProfileProvider =
    FutureProvider.autoDispose<OeuvreProfile>((ref) {
  return ref.watch(oeuvreRepositoryProvider).getProfile();
});

/// Oeuvre artist-royalty balance + withdrawal history.
final oeuvreEarningsProvider =
    FutureProvider.autoDispose<OeuvreEarnings>((ref) {
  return ref.watch(oeuvreRepositoryProvider).getEarnings();
});
