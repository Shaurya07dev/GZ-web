import '../../core/format.dart';
import '../models/aggregator.dart' show DeliveryAddress;
import '../models/artwork.dart';
import '../models/cart.dart';
import '../models/customer.dart';
import '../models/notification_inbox.dart';
import '../models/notification_prefs.dart';
import '../models/order.dart';
import '../repositories/customer_repository.dart';
import '../storage/mock_db.dart';
import 'mock_artwork_repository.dart' show seedArtworksCollection;
import 'mock_utils.dart';
import 'seed/addresses_seed.dart';
import 'seed/customer_seed.dart';

const _profileKey = 'customerProfile';
const _addressesKey = 'addresses';

/// This balance is refund credit and resale proceeds — the collector's own
/// money, so they can take it out. Lower floor than the artist and aggregator
/// wallets, which hold earnings rather than returned payments.
const minimumCustomerWithdrawal = 500.0;

const _walletKey = 'customerWallet';
const _walletTransactionsKey = 'customerWalletTransactions';
const _resaleKey = 'customerResaleListings';
const _physicalCoaKey = 'physicalCoaRequests';
const _supportKey = 'customerSupportTickets';
const _ordersKey = 'orders';
const _artworksKey = 'artworks';

/// The active resale listing for an artwork, if it is being resold rather
/// than sold by its artist. The distinction decides who gets paid.
ResaleListing? activeResaleListing(String artworkId) =>
    MockDb.getCollection(
          _resaleKey,
          () => const <ResaleListing>[],
          ResaleListing.fromJson,
          (l) => l.toJson(),
        )
        .where(
          (l) =>
              l.artworkId == artworkId &&
              l.status == ResaleListingStatus.active,
        )
        .firstOrNull;

/// Credits the reseller's *pending* balance and closes their listing.
///
/// On a resale the money belongs to the collector who owned the piece, not to
/// the artist who made it — crediting the artist twice for one artwork would
/// be the easy bug here. Released on delivery, like every other credit in
/// this app.
void creditSellerForResale({
  required ResaleListing listing,
  required double amount,
}) {
  final listings = MockDb.getCollection(
    _resaleKey,
    () => const <ResaleListing>[],
    ResaleListing.fromJson,
    (l) => l.toJson(),
  );
  MockDb.setCollection(_resaleKey, [
    for (final l in listings)
      l.id == listing.id ? l.copyWith(status: ResaleListingStatus.sold) : l,
  ], (l) => l.toJson());

  final now = DateTime.now();
  final wallet = _readCustomerWallet();
  MockDb.setCollection(_walletKey, [
    wallet.copyWith(pendingBalance: wallet.pendingBalance + amount),
  ], (w) => w.toJson());
  MockDb.setCollection(_walletTransactionsKey, [
    WalletTransaction(
      id: 'wt-${now.microsecondsSinceEpoch}',
      type: WalletTransactionType.settlement,
      label: 'Resale pending: listing ${listing.id}',
      amount: amount,
      date: now.toIso8601String().substring(0, 10),
      status: WalletTransactionStatus.pending,
    ),
    ..._readCustomerTransactions(),
  ], (t) => t.toJson());
}

/// Moves that pending resale credit into the withdrawable balance.
void settleSellerForResale({
  required String listingId,
  required double amount,
}) {
  final wallet = _readCustomerWallet();
  if (wallet.pendingBalance < amount) return;

  MockDb.setCollection(_walletKey, [
    wallet.copyWith(
      pendingBalance: wallet.pendingBalance - amount,
      balance: wallet.balance + amount,
    ),
  ], (w) => w.toJson());

  final transactions = _readCustomerTransactions();
  final index = transactions.indexWhere(
    (t) =>
        t.status == WalletTransactionStatus.pending &&
        t.label.contains(listingId),
  );
  if (index == -1) return;
  MockDb.setCollection(_walletTransactionsKey, [
    for (var i = 0; i < transactions.length; i++)
      if (i == index)
        transactions[i].copyWith(
          status: WalletTransactionStatus.completed,
          label: 'Resale settled: listing $listingId',
        )
      else
        transactions[i],
  ], (t) => t.toJson());
}

WalletSummary _readCustomerWallet() => MockDb.getCollection(
  _walletKey,
  () => [seedCustomerWallet()],
  WalletSummary.fromJson,
  (w) => w.toJson(),
).first;

List<WalletTransaction> _readCustomerTransactions() => MockDb.getCollection(
  _walletTransactionsKey,
  seedCustomerWalletTransactions,
  WalletTransaction.fromJson,
  (t) => t.toJson(),
);

class MockCustomerRepository implements CustomerRepository {
  /// `MockDb` stores collections, and the profile/wallet are single objects —
  /// they go in as one-element lists rather than growing the storage layer a
  /// second shape for two values.
  T _readSingle<T>(
    String key,
    T Function() seed,
    T Function(Map<String, dynamic>) fromJson,
    Map<String, dynamic> Function(T) toJson,
  ) => MockDb.getCollection(key, () => [seed()], fromJson, toJson).first;

  void _writeSingle<T>(
    String key,
    T value,
    Map<String, dynamic> Function(T) toJson,
  ) => MockDb.setCollection(key, [value], toJson);

  List<Address> _readAddresses() => MockDb.getCollection(
    _addressesKey,
    seedAddresses,
    Address.fromJson,
    (a) => a.toJson(),
  );

  List<Order> _readOrders() => MockDb.getCollection(
    _ordersKey,
    seedOrders,
    Order.fromJson,
    (o) => o.toJson(),
  );

  List<Artwork> _readArtworks() => MockDb.getCollection(
    _artworksKey,
    seedArtworksCollection,
    Artwork.fromJson,
    (a) => a.toJson(),
  );

  List<ResaleListing> _readResale() => MockDb.getCollection(
    _resaleKey,
    () => const <ResaleListing>[],
    ResaleListing.fromJson,
    (l) => l.toJson(),
  );

  List<SupportTicket> _readTickets() => MockDb.getCollection(
    _supportKey,
    seedCustomerSupportTickets,
    SupportTicket.fromJson,
    (t) => t.toJson(),
  );

  @override
  Future<CustomerProfile> getProfile() => mockDelay(
    () => _readSingle(
      _profileKey,
      seedCustomerProfile,
      CustomerProfile.fromJson,
      (p) => p.toJson(),
    ),
  );

  @override
  Future<CustomerProfile> updateProfile(CustomerProfile profile) =>
      mockDelay(() {
        // Unlike the web mock — which resolves an updated object without
        // persisting it, forcing every call site to patch its query cache by
        // hand — this writes through. A repository that silently discards a
        // successful write is a trap, not a simplification.
        _writeSingle(_profileKey, profile, (p) => p.toJson());
        return profile;
      });

  @override
  Future<List<Address>> listAddresses() => mockDelay(_readAddresses);

  @override
  Future<Address> addAddress(Address address) => mockDelay(() {
    final created = address.copyWith(
      id: 'addr-${DateTime.now().microsecondsSinceEpoch}',
    );
    MockDb.setCollection(_addressesKey, [
      ..._readAddresses(),
      created,
    ], (a) => a.toJson());
    return created;
  });

  @override
  Future<Address> updateAddress(Address address) {
    final addresses = _readAddresses();
    if (!addresses.any((a) => a.id == address.id)) {
      return mockError('Address "${address.id}" not found');
    }
    return mockDelay(() {
      MockDb.setCollection(
        _addressesKey,
        addresses.map((a) => a.id == address.id ? address : a).toList(),
        (a) => a.toJson(),
      );
      return address;
    });
  }

  @override
  Future<void> deleteAddress(String id) {
    final addresses = _readAddresses();
    if (!addresses.any((a) => a.id == id)) {
      return mockError('Address "$id" not found');
    }
    return mockDelay(() {
      MockDb.setCollection(
        _addressesKey,
        addresses.where((a) => a.id != id).toList(),
        (a) => a.toJson(),
      );
    });
  }

  @override
  Future<WalletSummary> getWallet() => mockDelay(
    () => _readSingle(
      _walletKey,
      seedCustomerWallet,
      WalletSummary.fromJson,
      (w) => w.toJson(),
    ),
  );

  @override
  Future<List<WalletTransaction>> listWalletTransactions() => mockDelay(
    () => MockDb.getCollection(
      _walletTransactionsKey,
      seedCustomerWalletTransactions,
      WalletTransaction.fromJson,
      (t) => t.toJson(),
    ),
  );

  @override
  Future<WalletTransaction> requestWithdrawal(double amount) {
    final profile = _readSingle(
      _profileKey,
      seedCustomerProfile,
      CustomerProfile.fromJson,
      (p) => p.toJson(),
    );
    // Refused here, not just by hiding the button, so a stale screen cannot
    // ask for money with no account to send it to.
    if (!profile.hasBankDetails) {
      return mockError(
        'Add your bank details before withdrawing — we need somewhere to send it',
      );
    }

    final wallet = _readCustomerWallet();
    if (amount < minimumCustomerWithdrawal) {
      return mockError(
        'Minimum withdrawal is ${formatInr(minimumCustomerWithdrawal)}',
      );
    }
    if (amount > wallet.balance) return mockError('Exceeds your balance');

    return mockDelay(() {
      _writeSingle(
        _walletKey,
        wallet.copyWith(balance: wallet.balance - amount),
        (w) => w.toJson(),
      );
      final account = profile.bankAccountNumber.trim();
      final now = DateTime.now();
      final transaction = WalletTransaction(
        id: 'wt-${now.microsecondsSinceEpoch}',
        type: WalletTransactionType.withdrawal,
        label:
            'Withdrawal to bank '
            '${account.substring(account.length < 4 ? 0 : account.length - 4)}',
        amount: -amount,
        date: now.toIso8601String().substring(0, 10),
        status: WalletTransactionStatus.pending,
      );
      MockDb.setCollection(_walletTransactionsKey, [
        transaction,
        ...MockDb.getCollection(
          _walletTransactionsKey,
          seedCustomerWalletTransactions,
          WalletTransaction.fromJson,
          (t) => t.toJson(),
        ),
      ], (t) => t.toJson());
      return transaction;
    });
  }

  @override
  Future<List<CollectionItem>> listCollection() => mockDelay(() {
    final artworks = {
      for (final artwork in _readArtworks()) artwork.id: artwork,
    };
    return [
      for (final order in _readOrders())
        if (order.status == OrderStatus.delivered &&
            artworks[order.artworkId] != null)
          CollectionItem(order: order, artwork: artworks[order.artworkId]!),
    ];
  });

  List<PhysicalCoaRequest> _readCoaRequests() => MockDb.getCollection(
    _physicalCoaKey,
    () => const <PhysicalCoaRequest>[],
    PhysicalCoaRequest.fromJson,
    (r) => r.toJson(),
  );

  @override
  Future<List<PhysicalCoaRequest>> listPhysicalCoaRequests() =>
      mockDelay(_readCoaRequests);

  @override
  Future<PhysicalCoaRequest> requestPhysicalCoa({
    required String artworkId,
    required DeliveryAddress delivery,
  }) {
    final deliveryAddress =
        '${delivery.line1}, ${delivery.city} ${delivery.pincode}';
    final artwork = _readArtworks().where((a) => a.id == artworkId).firstOrNull;
    if (artwork == null) return mockError('Artwork not found');
    if (_readCoaRequests().any(
      (r) =>
          r.artworkId == artworkId && r.status == PhysicalCoaStatus.requested,
    )) {
      return mockError(
        'A certificate for this piece has already been requested',
      );
    }

    return mockDelay(() {
      final profile = _readSingle(
        _profileKey,
        seedCustomerProfile,
        CustomerProfile.fromJson,
        (p) => p.toJson(),
      );
      final request = PhysicalCoaRequest(
        id: 'coa-${DateTime.now().microsecondsSinceEpoch}',
        artworkId: artworkId,
        artworkTitle: artwork.title,
        coaCertificateNumber: artwork.coaCertificateNumber,
        requestedByName: profile.name,
        requestedAt: DateTime.now().toIso8601String(),
        deliveryAddress: deliveryAddress,
        status: PhysicalCoaStatus.requested,
      );
      // One shared collection, written by the collector and read by the
      // artist — the same arrangement as `artworks` and `holdings`.
      MockDb.setCollection(_physicalCoaKey, [
        request,
        ..._readCoaRequests(),
      ], (r) => r.toJson());
      return request;
    });
  }

  @override
  Future<List<ResaleListing>> listResaleListings() => mockDelay(_readResale);

  @override
  Future<ResaleListing> createResaleListing({
    required String artworkId,
    required double listedPrice,
  }) {
    if (listedPrice <= 0) return mockError('Enter a listing price');
    if (_readResale().any(
      (l) => l.artworkId == artworkId && l.status == ResaleListingStatus.active,
    )) {
      return mockError('This piece is already listed for resale');
    }

    return mockDelay(() {
      final listing = ResaleListing(
        id: 'resale-${DateTime.now().microsecondsSinceEpoch}',
        artworkId: artworkId,
        listedPrice: listedPrice,
        status: ResaleListingStatus.active,
        listedAt: DateTime.now().toIso8601String(),
      );
      MockDb.setCollection(_resaleKey, [
        listing,
        ..._readResale(),
      ], (l) => l.toJson());
      // A listed piece goes back on the marketplace at the seller's asking
      // price. Without this the listing would be a private note to nobody —
      // there is no separate resale storefront, and building one to hold a
      // handful of rows would duplicate the marketplace it belongs in.
      _relistArtwork(artworkId, price: listedPrice);
      return listing;
    });
  }

  /// Puts a delivered piece back on the marketplace at [price], or takes it
  /// off again when the listing ends.
  void _relistArtwork(String artworkId, {double? price}) {
    final artworks = _readArtworks();
    final artwork = artworks.where((a) => a.id == artworkId).firstOrNull;
    if (artwork == null) return;
    final now = DateTime.now().toIso8601String();
    final status = price == null
        ? ArtworkStatus.delivered
        : ArtworkStatus.marketplace;
    MockDb.setCollection(_artworksKey, [
      for (final a in artworks)
        if (a.id != artworkId)
          a
        else
          a.copyWith(
            status: status,
            customerPrice: price ?? a.customerPrice,
            statusHistory: [
              ...a.statusHistory,
              ArtworkStatusEvent(status: status, changedAt: now),
            ],
          ),
    ], (a) => a.toJson());
  }

  @override
  Future<ResaleListing> withdrawResaleListing(String id) {
    final listings = _readResale();
    final existing = listings.where((l) => l.id == id).firstOrNull;
    if (existing == null) return mockError('Listing "$id" not found');
    if (existing.status != ResaleListingStatus.active) {
      return mockError('This listing is no longer active');
    }
    return mockDelay(() {
      _relistArtwork(existing.artworkId);
      final updated = existing.copyWith(status: ResaleListingStatus.withdrawn);
      MockDb.setCollection(
        _resaleKey,
        listings.map((l) => l.id == id ? updated : l).toList(),
        (l) => l.toJson(),
      );
      return updated;
    });
  }

  @override
  Future<List<SupportTicket>> listSupportTickets() => mockDelay(_readTickets);

  @override
  Future<SupportTicket> submitSupportTicket({
    required String subject,
    required String message,
  }) {
    if (subject.trim().isEmpty) return mockError('A subject is required');
    if (message.trim().isEmpty) return mockError('Enter a message');
    return mockDelay(() {
      final ticket = SupportTicket(
        id: 'cust-ticket-${DateTime.now().microsecondsSinceEpoch}',
        subject: subject.trim(),
        message: message.trim(),
        status: SupportTicketStatus.open,
        createdAt: DateTime.now().toIso8601String(),
      );
      MockDb.setCollection(_supportKey, [
        ticket,
        ..._readTickets(),
      ], (t) => t.toJson());
      return ticket;
    });
  }

  @override
  Future<({List<int> bytes, String filename})> downloadInvoice(
    String orderId,
  ) => mockError(
    'Invoice downloads need the live backend — switch out of demo mode to try this.',
  );

  // --- Cart (demo in-memory) ------------------------------------------------
  // Shares the same cap and shape as the real API; `addedAt` is ISO so the
  // mock renders identically to the live cart.
  final List<CartEntry> _cartEntries = <CartEntry>[];

  @override
  Future<Cart> getCart() => mockDelay(() => Cart(entries: List.of(_cartEntries)));

  @override
  Future<Cart> addToCart(String artworkId) => mockDelay(() {
    if (_cartEntries.any((e) => e.artworkId == artworkId)) {
      return Cart(entries: List.of(_cartEntries));
    }
    if (_cartEntries.length >= cartMaxItems) {
      throw Exception('A cart can hold at most $cartMaxItems items.');
    }
    _cartEntries.add(
      CartEntry(artworkId: artworkId, addedAt: DateTime.now().toIso8601String()),
    );
    return Cart(entries: List.of(_cartEntries));
  });

  @override
  Future<Cart> removeFromCart(String artworkId) => mockDelay(() {
    _cartEntries.removeWhere((e) => e.artworkId == artworkId);
    return Cart(entries: List.of(_cartEntries));
  });

  @override
  Future<Cart> clearCart() => mockDelay(() {
    _cartEntries.clear();
    return const Cart();
  });

  // --- Wishlist + follows (demo in-memory) ---------------------------------
  final Set<String> _wishlist = <String>{};
  final Set<String> _follows = <String>{};

  @override
  // Reads answer at once, like the inbox: they run when a screen is built, and
  // a simulated delay behind them left a timer pending in every widget test.
  Future<Set<String>> getWishlist() async => Set.of(_wishlist);

  @override
  Future<void> addToWishlist(String artworkId) =>
      mockDelay(() => _wishlist.add(artworkId));

  @override
  Future<void> removeFromWishlist(String artworkId) =>
      mockDelay(() => _wishlist.remove(artworkId));

  @override
  Future<Set<String>> getFollows() async => Set.of(_follows);

  @override
  Future<void> followArtist(String artistId) =>
      mockDelay(() => _follows.add(artistId));

  @override
  Future<void> unfollowArtist(String artistId) =>
      mockDelay(() => _follows.remove(artistId));

  // --- In-app notifications inbox (demo: static, nothing to mark) ---------
  // No simulated delay: the bell sits on every portal's app bar and asks on
  // open, and a 600 ms timer behind an empty list only left every widget test
  // that draws a dashboard with a timer still pending when it ended.
  @override
  Future<NotificationInbox> getNotifications() async =>
      const NotificationInbox();

  @override
  Future<void> markNotificationRead(String id) => mockDelay(() {});

  @override
  Future<void> markAllNotificationsRead() => mockDelay(() {});

  @override
  Future<PincodeLookup> lookupPincode(String pincode) =>
      mockDelay(() => const PincodeLookup(city: 'Demo City', state: 'Demo'));

  // --- Notification preferences (demo in-memory) ---------------------------
  NotificationPreferences _prefs = const NotificationPreferences(
    abandonedCart: true,
    marketing: false,
    weeklyDigest: false,
    pushEnabled: true,
    whatsappEnabled: false,
  );

  @override
  Future<NotificationPreferences> getNotificationPreferences() =>
      mockDelay(() => _prefs);

  @override
  Future<NotificationPreferences> updateNotificationPreferences(
    Map<String, bool> patch,
  ) => mockDelay(() {
    _prefs = _prefs.copyWith(
      abandonedCart: patch['abandonedCart'],
      marketing: patch['marketing'],
      weeklyDigest: patch['weeklyDigest'],
      pushEnabled: patch['pushEnabled'],
      whatsappEnabled: patch['whatsappEnabled'],
    );
    return _prefs;
  });

  @override
  Future<void> registerFcmToken({
    required String token,
    required String platform,
    String? deviceLabel,
  }) async {
    // Mock-mode no-op: the demo build has no real FCM channel.
  }

  @override
  Future<void> revokeFcmToken(String token) async {}
}
