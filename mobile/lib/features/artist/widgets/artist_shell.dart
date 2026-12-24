import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../assistant/assistant.dart';

import '../../../core/adaptive.dart';
import '../../../core/motion.dart';
import '../../../core/theme/app_theme.dart';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../shell/portal_widgets.dart';

/// Four real destinations, each its own branch — no drawer-opening special
/// case. "Sales" merges what used to be separate Orders/Wallet tabs
/// (Overview/Sales/Payouts inside one screen); "More" is a full screen now,
/// not a slide-out drawer, so everything the web keeps in its sidebar has a
/// direct tab rather than living behind the avatar.
const artistDestinations = <ShellDestination>[
  ShellDestination(icon: LucideIcons.layoutGrid, label: 'Dashboard'),
  ShellDestination(icon: LucideIcons.palette, label: 'My Art'),
  ShellDestination(icon: LucideIcons.wallet, label: 'Sales'),
  ShellDestination(icon: LucideIcons.menu, label: 'More'),
];

/// Same adaptive structure as `CustomerShell` — bottom bar under 600, rail
/// from 600, extended rail from 840 — deliberately duplicated rather than
/// abstracted: the two shells share no state, no destinations and no
/// behavior beyond "Material's navigation pattern", and a `RoleShell<T>`
/// parameterised over both would be a wrapper with one real decision in it.
class ArtistShell extends ConsumerWidget {
  const ArtistShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  /// The "More" tab is a menu, not a deep stack: tapping it from anywhere
  /// should always land on the menu itself, never on whichever sub-page was
  /// last pushed from it. Owner-reported 2 Nov 2026 — tapping More after
  /// visiting COA & NFC was taking you straight back to COA & NFC because
  /// go_router preserves each branch's navigator stack by default.
  static const _moreIndex = 3;

  void _goBranch(int index) {
    HapticFeedback.selectionClick();
    navigationShell.goBranch(
      index,
      // Reset on double-tap (standard pattern) OR when tapping More from
      // anywhere — a menu with a persistent deep stack is confusing.
      initialLocation:
          index == navigationShell.currentIndex || index == _moreIndex,
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final size = WindowSize.of(context);
    final body = BranchFade(
      index: navigationShell.currentIndex,
      child: navigationShell,
    );

    if (size.isCompact) {
      return Scaffold(
        extendBody: false,
        body: body,
        bottomNavigationBar: ShellNavigationBar(
          selectedIndex: navigationShell.currentIndex,
          onDestinationSelected: _goBranch,
          destinations: artistDestinations,
        ),
        // Uploading a new piece is the artist's primary action from any tab.
        // Material 3's endFloat location puts the FAB above the right of the
        // nav bar automatically — no manual positioning.
        floatingActionButton: WithAssistant(
          primary: FloatingActionButton(
          onPressed: () {
            HapticFeedback.selectionClick();
            context.push('/dashboard/artworks/upload');
          },
          tooltip: 'Upload a new artwork',
          child: const Icon(LucideIcons.plus),
        ),
        ),
      );
    }

    return Scaffold(
      body: Row(
        children: [
          NavigationRail(
            selectedIndex: navigationShell.currentIndex,
            onDestinationSelected: _goBranch,
            extended: size.isExpanded,
            labelType: size.isExpanded ? null : NavigationRailLabelType.all,
            leading: Padding(
              padding: const EdgeInsets.symmetric(vertical: 16),
              child: Text(
                'GalleryZone',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  fontFamily: AppTheme.wordmarkFamily,
                  fontSize: size.isExpanded ? 15 : 11,
                  color: Theme.of(context).colorScheme.tertiary,
                  letterSpacing: size.isExpanded ? 2 : 0.5,
                ),
              ),
            ),
            destinations: [
              for (final destination in artistDestinations)
                NavigationRailDestination(
                  icon: Icon(destination.icon),
                  label: Text(destination.label),
                ),
            ],
          ),
          const VerticalDivider(width: 1),
          Expanded(child: body),
        ],
      ),
    );
  }
}
