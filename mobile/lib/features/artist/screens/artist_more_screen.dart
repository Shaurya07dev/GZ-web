import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/adaptive.dart';
import '../../../data/models/auth.dart';
import '../../auth/providers/auth_providers.dart';
import '../../auth/role_options.dart';
import '../../auth/screens/login_screen.dart';
import '../../oeuvre/providers/oeuvre_providers.dart';
import '../../shell/portal_menu.dart';
import '../providers/artist_providers.dart';

/// The artist portal's "More" tab — a full screen now, not a slide-out
/// drawer, so the fourth bottom-nav destination is a real page you land on
/// rather than an overlay. Same [artistMenu] data the drawer used to render
/// (real routes only, nothing invented), just laid out for a screen instead
/// of a 320px-wide panel.
class ArtistMoreScreen extends ConsumerWidget {
  const ArtistMoreScreen({super.key});

  static const path = '/dashboard/more';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final name = ref.watch(portalDisplayNameProvider);
    final menu = portalMenuFor(Role.artist);
    final email = ref.watch(artistProfileDetailsProvider).value?.email;

    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          ContentWidth(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 8),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 28,
                    backgroundColor: theme.colorScheme.primary.withValues(
                      alpha: 0.15,
                    ),
                    child: Text(
                      portalInitials(name),
                      style: theme.textTheme.titleLarge?.copyWith(
                        color: theme.colorScheme.tertiary,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          name,
                          style: theme.textTheme.titleMedium,
                          overflow: TextOverflow.ellipsis,
                        ),
                        Text(
                          menu.roleLabel,
                          style: theme.textTheme.labelSmall?.copyWith(
                            color: theme.colorScheme.tertiary,
                            letterSpacing: 1.2,
                          ),
                        ),
                        if (email != null && email.isNotEmpty)
                          Text(
                            email,
                            style: theme.textTheme.labelSmall,
                            overflow: TextOverflow.ellipsis,
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          for (final section in menu.groups) ...[
            const Divider(height: 25),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
              child: Text(
                section.title.toUpperCase(),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 1.4,
                ),
              ),
            ),
            for (final item in section.items) _MoreRow(item: item),
          ],
          // Cross-portal jump to Oeuvre — artist-only per owner
          // directive 1 Jan 2027 ("Oeuvre is only for artists").
          // Collectors/aggregators don't see this entry; they get
          // owned pieces through transfers, not through their own
          // Oeuvre portal.
          const Divider(height: 25),
          _OpenOeuvreRow(),
          const Divider(height: 25),
          ListTile(
            leading: Icon(
              LucideIcons.logOut,
              size: 20,
              color: theme.colorScheme.error,
            ),
            title: Text(
              'Sign out',
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
            onTap: () async {
              final router = GoRouter.of(context);
              await ref.read(sessionProvider.notifier).signOut();
              router.go(LoginScreen.path);
            },
          ),
        ],
      ),
    );
  }
}

class _MoreRow extends StatelessWidget {
  const _MoreRow({required this.item});

  final PortalMenuItem item;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListTile(
      leading: Icon(item.icon, size: 20, color: theme.colorScheme.tertiary),
      title: Text(item.label, style: theme.textTheme.bodyMedium),
      subtitle: Text(item.subtitle, style: theme.textTheme.labelSmall),
      trailing: const Icon(Icons.chevron_right, size: 18),
      onTap: () => item.open(context),
    );
  }
}

/// "Open Oeuvre" entry — only shown on the artist portal (per owner
/// directive 1 Jan 2027, Oeuvre is artist-only). Tapping enables the
/// oeuvre role if the artist hasn't opted in yet (idempotent on the
/// server) and jumps the session over to the Oeuvre portal.
class _OpenOeuvreRow extends ConsumerStatefulWidget {
  @override
  ConsumerState<_OpenOeuvreRow> createState() => _OpenOeuvreRowState();
}

class _OpenOeuvreRowState extends ConsumerState<_OpenOeuvreRow> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListTile(
      leading: Icon(
        LucideIcons.scanLine,
        size: 20,
        color: theme.colorScheme.tertiary,
      ),
      title: Text(
        'Open Oeuvre',
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.tertiary,
          fontWeight: FontWeight.w600,
        ),
      ),
      subtitle: Text(
        'Register pieces, link NFC tags, transfer ownership',
        style: theme.textTheme.labelSmall,
      ),
      trailing: _busy
          ? const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.chevron_right, size: 18),
      onTap: _busy ? null : _openOeuvre,
    );
  }

  Future<void> _openOeuvre() async {
    setState(() => _busy = true);
    final router = GoRouter.of(context);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(oeuvreRepositoryProvider).enable();
      await ref
          .read(sessionProvider.notifier)
          .signIn(Role.oeuvre, rememberMe: true);
      ref.invalidate(accountProvider);
      if (!mounted) return;
      router.go(Role.oeuvre.home);
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            'Could not open Oeuvre: ${error is Exception ? error.toString().replaceAll("Exception: ", "") : error}',
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}
