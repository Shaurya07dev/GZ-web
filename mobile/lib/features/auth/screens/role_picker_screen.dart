import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../data/models/auth.dart';
import '../providers/auth_providers.dart';
import '../role_options.dart';

/// Shown after a successful sign-in when the account carries more than one
/// portal role (e.g. an .in artist who also opted into Oeuvre on .art, or a
/// customer who also holds the oeuvre role). Without it, the primary role
/// wins every time and a user who signed up on .art would land in the
/// collector portal on mobile — which is exactly what the client flagged
/// on 31 Dec 2026.
///
/// Intentionally dumb: no network, no state beyond the navigation. The
/// session write happened in the login flow; this screen only decides which
/// home to route to.
class RolePickerScreen extends ConsumerWidget {
  const RolePickerScreen({
    super.key,
    required this.roles,
    required this.primary,
    this.next,
    this.name,
  });

  final List<Role> roles;
  final Role primary;
  final String? next;
  final String? name;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Continue as')),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                name == null || name!.isEmpty
                    ? 'Welcome back'
                    : 'Welcome back, $name',
                style: theme.textTheme.headlineSmall,
              ),
              const SizedBox(height: 4),
              Text(
                'This email is linked to more than one GalleryZone portal. Pick the one you want to open — you can always sign out and switch later.',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 20),
              Expanded(
                child: ListView.separated(
                  itemCount: roles.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final role = roles[i];
                    final isPrimary = role == primary;
                    return _RoleTile(
                      role: role,
                      isPrimary: isPrimary,
                      onTap: () => _pick(context, ref, role),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _pick(BuildContext context, WidgetRef ref, Role role) async {
    // Session already carries the primary role from the login flow; this
    // rewrite swaps in whichever hat the user picked. rememberMe mirrors
    // the login choice — we don't re-prompt here.
    await ref.read(sessionProvider.notifier).signIn(role);
    ref.invalidate(accountProvider);
    if (!context.mounted) return;
    context.go(landingAfterLogin(role, next: next));
  }
}

class _RoleTile extends StatelessWidget {
  const _RoleTile({
    required this.role,
    required this.isPrimary,
    required this.onTap,
  });

  final Role role;
  final bool isPrimary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Material(
      color: theme.colorScheme.surfaceContainerHighest,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: theme.colorScheme.primaryContainer,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(
                  _roleIcon(role),
                  size: 18,
                  color: theme.colorScheme.onPrimaryContainer,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(_roleLabel(role), style: theme.textTheme.titleMedium),
                    const SizedBox(height: 2),
                    Text(
                      _roleSubtitle(role),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              if (isPrimary)
                const Padding(
                  padding: EdgeInsets.only(left: 8),
                  child: Icon(LucideIcons.star, size: 16),
                ),
              const Icon(LucideIcons.chevronRight, size: 18),
            ],
          ),
        ),
      ),
    );
  }

  IconData _roleIcon(Role role) {
    switch (role) {
      case Role.artist:
        return LucideIcons.palette;
      case Role.aggregator:
        return LucideIcons.store;
      case Role.customer:
        return LucideIcons.shoppingBag;
      case Role.oeuvre:
        return LucideIcons.scanLine;
    }
  }

  String _roleLabel(Role role) {
    switch (role) {
      case Role.artist:
        return 'Artist';
      case Role.aggregator:
        return 'Aggregator';
      case Role.customer:
        return 'Collector';
      case Role.oeuvre:
        return 'Oeuvre';
    }
  }

  String _roleSubtitle(Role role) {
    switch (role) {
      case Role.artist:
        return 'Sell your work on the GalleryZone marketplace';
      case Role.aggregator:
        return 'Manage inventory and push sales';
      case Role.customer:
        return 'Browse and buy from the marketplace';
      case Role.oeuvre:
        return 'Your private collection, NFC tags, and transfers';
    }
  }
}
