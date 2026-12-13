import 'dart:async';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/mock/mock_artwork_repository.dart';
import '../../../data/models/artist.dart';
import '../../../data/models/artwork.dart';
import '../../../data/models/artwork_filters.dart';
import '../../../data/models/artwork_reservation.dart';
import '../../../data/models/marketplace.dart';
import '../../../data/repositories/artwork_repository.dart';
import '../../account/providers/account_providers.dart';
import '../filter_options.dart';

/// Only place the concrete implementation is named — a dio-backed
/// `RemoteArtworkRepository` overrides this and nothing else changes.
final artworkRepositoryProvider = Provider<ArtworkRepository>((ref) {
  return MockArtworkRepository();
});

/// Every page of the marketplace loaded so far for one set of filters: the
/// first page, plus whatever scrolling has pulled in since.
class MarketplaceFeed {
  const MarketplaceFeed({
    required this.artworks,
    required this.total,
    required this.page,
    required this.pageSize,
    this.loadingMore = false,
    this.loadMoreFailed = false,
  });

  factory MarketplaceFeed.first(MarketplacePage page) => MarketplaceFeed(
    artworks: page.artworks,
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
  );

  final List<Artwork> artworks;

  /// How many pieces match, across every page.
  final int total;

  /// The last page that has been loaded.
  final int page;
  final int pageSize;
  final bool loadingMore;

  /// The page after [page] was asked for and did not arrive; the list stays as
  /// it was and the grid offers a retry instead of looping.
  final bool loadMoreFailed;

  bool get hasMore => page * pageSize < total;

  MarketplaceFeed copyWith({bool? loadingMore, bool? loadMoreFailed}) =>
      MarketplaceFeed(
        artworks: artworks,
        total: total,
        page: page,
        pageSize: pageSize,
        loadingMore: loadingMore ?? this.loadingMore,
        loadMoreFailed: loadMoreFailed ?? this.loadMoreFailed,
      );

  /// This feed with the next page on the end. A piece that moved onto a later
  /// page while the list was being scrolled (a newer listing pushes everything
  /// down one) is not shown twice, and an empty page ends the list rather than
  /// asking for the next one forever.
  MarketplaceFeed append(MarketplacePage next) {
    final seen = {for (final artwork in artworks) artwork.id};
    final added = [
      for (final artwork in next.artworks)
        if (seen.add(artwork.id)) artwork,
    ];
    return MarketplaceFeed(
      artworks: [...artworks, ...added],
      total: next.artworks.isEmpty ? artworks.length : next.total,
      page: next.page,
      pageSize: next.pageSize,
    );
  }
}

/// The marketplace listing for one set of filters, paged by scrolling.
///
/// `autoDispose` on purpose: SAD §9.2 forbids caching financial/stateful data
/// client-side, and an artwork's `status` (reserved / sold) is exactly that —
/// a stale grid showing a sold piece as available is the failure mode.
/// Nothing here is pinned in app-wide state.
class MarketplaceFeedNotifier extends AsyncNotifier<MarketplaceFeed> {
  MarketplaceFeedNotifier(this.filters);

  /// Always page 1: later pages are this notifier's own business.
  final ArtworkFilters filters;

  @override
  Future<MarketplaceFeed> build() async => MarketplaceFeed.first(
    await ref.watch(artworkRepositoryProvider).list(filters),
  );

  /// Appends the next page. Safe to call as often as the scroll position
  /// likes: it does nothing while a page is in flight or when there is no
  /// more, and a failed page is retried only by calling it again.
  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || !current.hasMore || current.loadingMore) return;
    final loading = current.copyWith(loadingMore: true, loadMoreFailed: false);
    state = AsyncData(loading);
    try {
      final next = await ref
          .read(artworkRepositoryProvider)
          .list(filters.copyWith(page: current.page + 1));
      // Refreshed or left while the page was in flight: this answer is stale.
      if (!ref.mounted || !identical(state.value, loading)) return;
      state = AsyncData(current.append(next));
    } catch (_) {
      if (!ref.mounted || !identical(state.value, loading)) return;
      state = AsyncData(current.copyWith(loadMoreFailed: true));
    }
  }
}

final marketplaceFeedProvider = AsyncNotifierProvider.autoDispose
    .family<MarketplaceFeedNotifier, MarketplaceFeed, ArtworkFilters>(
      MarketplaceFeedNotifier.new,
    );

final artworkProvider = FutureProvider.autoDispose.family<Artwork?, String>((
  ref,
  id,
) {
  return ref.watch(artworkRepositoryProvider).get(id);
});

/// Live concurrent-buyer reservation state for one artwork. Polled every
/// 10 seconds while the artwork detail screen is open. Auto-disposes when
/// the user navigates away so idle screens don't hammer the API.
///
/// Mirrors the web useArtworkReservation hook; backend endpoint at
/// GET /v1/artworks/:id/reservation. Added 16 Nov 2026 for the
/// concurrent-buyer protection feature.
final artworkReservationProvider = StreamProvider.autoDispose
    .family<ArtworkReservation, String>((ref, id) {
      final repo = ref.watch(artworkRepositoryProvider);
      final controller = StreamController<ArtworkReservation>();
      Timer? next;
      var closed = false;

      // A Timer rather than a delayed loop: leaving the screen cancels the
      // pending poll at once instead of letting it wake up for nobody.
      Future<void> poll({required bool first}) async {
        try {
          final state = await repo.reservation(id);
          if (!closed) controller.add(state);
        } catch (error, stack) {
          // The first read failing is the screen's to show. After that, a
          // transient failure keeps the previous state visible rather than
          // flashing an error: a 10s retry is the next poll.
          if (first && !closed) controller.addError(error, stack);
        }
        if (!closed) {
          next = Timer(const Duration(seconds: 10), () => poll(first: false));
        }
      }

      ref.onDispose(() {
        closed = true;
        next?.cancel();
        controller.close();
      });
      // Emit immediately so the UI doesn't have to wait 10s for first render.
      poll(first: true);
      return controller.stream;
    });

/// A set of artwork ids, compared by content so it can key a provider family:
/// the same ids in any order are the same question.
class IdSet {
  IdSet(Iterable<String> ids)
    : ids = List.unmodifiable({...ids}.toList()..sort());

  final List<String> ids;

  @override
  bool operator ==(Object other) =>
      other is IdSet && listEquals(other.ids, ids);

  @override
  int get hashCode => Object.hashAll(ids);
}

/// The pieces behind a list of ids - the wishlist - in any status. Asked for by
/// id rather than by scanning the marketplace, so a piece that has since sold
/// still shows, with its real status, instead of silently vanishing.
final artworksByIdsProvider = FutureProvider.autoDispose
    .family<Map<String, Artwork>, IdSet>((ref, ids) async {
      if (ids.ids.isEmpty) return const {};
      final found = await ref.watch(artworkRepositoryProvider).getMany(ids.ids);
      return {for (final artwork in found) artwork.id: artwork};
    });

final artworksByArtistProvider = FutureProvider.autoDispose
    .family<List<Artwork>, String>((ref, artistId) {
      return ref.watch(artworkRepositoryProvider).listByArtist(artistId);
    });

final artistProfileProvider = FutureProvider.autoDispose
    .family<ArtistProfile?, String>((ref, id) {
      return ref.watch(artworkRepositoryProvider).getArtistProfile(id);
    });

/// The unfiltered marketplace at the API's largest page. Its facets are the
/// filter choices that exist right now — across the whole live marketplace,
/// not the page in hand, so no option is a dead end and nothing is hard-coded —
/// and its pieces let the sheet count what each option would leave.
final marketplaceOverviewProvider = FutureProvider.autoDispose<MarketplacePage>(
  (ref) {
    return ref
        .watch(artworkRepositoryProvider)
        .list(const ArtworkFilters(pageSize: marketplaceMaxPageSize));
  },
);

final artworkFacetsProvider = FutureProvider.autoDispose<MarketplaceFacets>((
  ref,
) async {
  return (await ref.watch(marketplaceOverviewProvider.future)).facets;
});

/// Per-option counts for the filter sheet; null until they can be trusted
/// (see [FilterCounts.from]).
final filterCountsProvider = Provider.autoDispose<FilterCounts?>((ref) {
  final overview = ref.watch(marketplaceOverviewProvider).value;
  return overview == null ? null : FilterCounts.from(overview);
});

/// Saved artworks for the signed-in user. 8 Nov 2026 — moved off local
/// MockDb to the real `/v1/me/wishlist` endpoint so a save survives
/// reinstall and syncs across devices. The notifier exposes the same
/// `Set<String>` shape every callsite already uses; `build()` seeds empty
/// and kicks an async refresh that writes the fetched set to `state`.
/// `toggle` updates optimistically and sends the mutation in the
/// background — a failed mutation rolls back and surfaces the error.
class WishlistNotifier extends Notifier<Set<String>> {
  // Taps made while the first read is in flight: its answer predates them.
  final _early = <String, bool>{};

  @override
  Set<String> build() {
    _early.clear();
    _refresh();
    return const <String>{};
  }

  Future<void> _refresh() async {
    try {
      final ids = await ref.read(customerRepositoryProvider).getWishlist();
      state = _withEarly(ids);
    } catch (_) {
      // Logged-out callers get an API 401 — leave the set empty and let
      // the UI show its signed-out state.
    }
  }

  Set<String> _withEarly(Set<String> ids) {
    final next = Set<String>.from(ids);
    _early.forEach((id, on) => on ? next.add(id) : next.remove(id));
    return next;
  }

  bool has(String artworkId) => state.contains(artworkId);

  Future<void> toggle(String artworkId) async {
    final was = state.contains(artworkId);
    _early[artworkId] = !was;
    final optimistic = Set<String>.from(state);
    was ? optimistic.remove(artworkId) : optimistic.add(artworkId);
    state = optimistic;
    try {
      final repo = ref.read(customerRepositoryProvider);
      if (was) {
        await repo.removeFromWishlist(artworkId);
      } else {
        await repo.addToWishlist(artworkId);
      }
    } catch (error) {
      // Roll back on failure; the UI stays truthful to what the server has.
      final rolled = Set<String>.from(state);
      was ? rolled.add(artworkId) : rolled.remove(artworkId);
      _early.remove(artworkId);
      state = rolled;
      rethrow;
    }
  }
}

final wishlistProvider = NotifierProvider<WishlistNotifier, Set<String>>(
  WishlistNotifier.new,
);

/// Followed artists — same pattern as the wishlist. 8 Nov 2026 — moved to
/// `/v1/me/follows` so the artist's follower count can eventually be a
/// real number instead of client-only fiction.
class FollowsNotifier extends Notifier<Set<String>> {
  // Taps made while the first read is in flight: its answer predates them.
  final _early = <String, bool>{};

  @override
  Set<String> build() {
    _early.clear();
    _refresh();
    return const <String>{};
  }

  Future<void> _refresh() async {
    try {
      final ids = await ref.read(customerRepositoryProvider).getFollows();
      state = _withEarly(ids);
    } catch (_) {
      // Signed-out path.
    }
  }

  Set<String> _withEarly(Set<String> ids) {
    final next = Set<String>.from(ids);
    _early.forEach((id, on) => on ? next.add(id) : next.remove(id));
    return next;
  }

  bool has(String artistId) => state.contains(artistId);

  Future<void> toggle(String artistId) async {
    final was = state.contains(artistId);
    _early[artistId] = !was;
    final optimistic = Set<String>.from(state);
    was ? optimistic.remove(artistId) : optimistic.add(artistId);
    state = optimistic;
    try {
      final repo = ref.read(customerRepositoryProvider);
      if (was) {
        await repo.unfollowArtist(artistId);
      } else {
        await repo.followArtist(artistId);
      }
    } catch (error) {
      final rolled = Set<String>.from(state);
      was ? rolled.add(artistId) : rolled.remove(artistId);
      _early.remove(artistId);
      state = rolled;
      rethrow;
    }
  }
}

final followsProvider = NotifierProvider<FollowsNotifier, Set<String>>(
  FollowsNotifier.new,
);

/// Every public artist, keyed by id — the join target for the Following list.
final artistsProvider = FutureProvider.autoDispose<List<ArtistProfile>>((ref) {
  return ref.watch(artworkRepositoryProvider).listArtists();
});
