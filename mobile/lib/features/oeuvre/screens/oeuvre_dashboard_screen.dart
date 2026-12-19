import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../shell/portal_menu.dart';

/// Oeuvre collector's home. Wave 1 is a placeholder — the empty-state shape
/// is right (the real dashboard will list owned artworks + any pending
/// transfers), but the data layer and list widgets land in waves 2 and 3.
class OeuvreDashboardScreen extends ConsumerWidget {
  const OeuvreDashboardScreen({super.key});

  static const String path = '/oeuvre';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final name = ref.watch(portalDisplayNameProvider);
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Oeuvre'),
        actions: [PortalAvatarButton(name: name)],
      ),
      endDrawer: const PortalMenuDrawer(
        name: 'Oeuvre collector',
        roleLabel: 'Oeuvre',
        groups: [],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Your artworks', style: theme.textTheme.headlineSmall),
              const SizedBox(height: 4),
              Text(
                'Register the pieces you own, pair NFC tags, and hand ownership over when they change hands.',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
              ),
              const SizedBox(height: 24),
              Center(
                child: Icon(
                  LucideIcons.gem,
                  size: 64,
                  color: theme.colorScheme.primary.withValues(alpha: 0.4),
                ),
              ),
              const SizedBox(height: 16),
              Center(
                child: Text(
                  'Oeuvre mobile is landing in stages. Real data layer next.',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.tertiary,
                  ),
                  textAlign: TextAlign.center,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
