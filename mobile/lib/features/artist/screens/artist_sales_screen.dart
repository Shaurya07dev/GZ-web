import 'package:flutter/material.dart';

import '../../account/widgets/notification_bell.dart';
import 'artist_settlements_screen.dart' show ArtistSettlementsTab;
import 'artist_orders_screen.dart' show ArtistOrdersTab;
import 'artist_wallet_screen.dart' show ArtistWalletTab;

/// Merges what used to be two separate bottom-nav tabs (Orders, Wallet) plus
/// the drawer-only Settlements screen into one "Sales & Earnings" surface,
/// each still backed by its own untouched provider/body — Overview is the
/// wallet balance and withdraw path, Sales is the per-order payout list,
/// Payouts is the per-sale settlement breakdown (also still reachable on its
/// own from the More menu via [ArtistSettlementsScreen]).
class ArtistSalesScreen extends StatelessWidget {
  const ArtistSalesScreen({super.key, this.tab});

  static const path = '/dashboard/sales';

  /// `earnings`, `orders` or `settlements` (`?tab=` on [path]); Earnings when
  /// absent. Named as on the website (client, 12 Dec 2026).
  final String? tab;

  static const _tabs = ['earnings', 'orders', 'settlements'];

  @override
  Widget build(BuildContext context) {
    final index = _tabs.indexOf(tab ?? '');
    return DefaultTabController(
      // A new key when the asked-for tab changes, so arriving from the menu
      // opens that tab even when this screen is already alive in its branch.
      key: ValueKey(tab),
      length: 3,
      initialIndex: index < 0 ? 0 : index,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Orders & Earnings'),
          actions: const [NotificationBell(), SizedBox(width: 4)],
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Earnings'),
              Tab(text: 'Orders'),
              Tab(text: 'Settlements'),
            ],
          ),
        ),
        body: const TabBarView(
          children: [
            ArtistWalletTab(),
            ArtistOrdersTab(),
            ArtistSettlementsTab(),
          ],
        ),
      ),
    );
  }
}
