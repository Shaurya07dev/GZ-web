import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/config.dart';
import '../../../core/theme/app_theme.dart';
import '../../../data/models/auth.dart';
import '../../../data/models/oeuvre.dart';
import '../../shell/portal_menu.dart';
import '../providers/oeuvre_providers.dart';

/// Oeuvre collector's home. Lists owned artworks and any pending incoming/
/// outgoing transfers that need the collector's attention.
class OeuvreDashboardScreen extends ConsumerWidget {
  const OeuvreDashboardScreen({super.key});

  static const String path = '/oeuvre';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final name = ref.watch(portalDisplayNameProvider);
    final artworksAsync = ref.watch(oeuvreArtworksProvider);
    final transfersAsync = ref.watch(oeuvreTransfersProvider);
    final menu = portalMenuFor(Role.oeuvre);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Oeuvre'),
        actions: [PortalAvatarButton(name: name)],
      ),
      endDrawer: PortalMenuDrawer(
        name: name,
        roleLabel: menu.roleLabel,
        groups: menu.groups,
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => context.push('/oeuvre/new'),
        icon: const Icon(LucideIcons.plus),
        label: const Text('Add artwork'),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(oeuvreArtworksProvider);
          ref.invalidate(oeuvreTransfersProvider);
          await ref.read(oeuvreArtworksProvider.future);
          await ref.read(oeuvreTransfersProvider.future);
        },
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
              sliver: SliverToBoxAdapter(
                child: _PendingTransfers(transfers: transfersAsync),
              ),
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 100),
              sliver: _ArtworkList(artworks: artworksAsync),
            ),
          ],
        ),
      ),
    );
  }
}

class _PendingTransfers extends StatelessWidget {
  const _PendingTransfers({required this.transfers});

  final AsyncValue<List<OeuvreTransfer>> transfers;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return transfers.when(
      loading: () => const SizedBox.shrink(),
      error: (_, _) => const SizedBox.shrink(),
      data: (rows) {
        final pending = rows
            .where((t) => t.status == OeuvreTransferStatus.pending)
            .toList();
        if (pending.isEmpty) return const SizedBox.shrink();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(
                'Needs your attention',
                style: theme.textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            for (final transfer in pending) _TransferTile(transfer: transfer),
            const SizedBox(height: 16),
          ],
        );
      },
    );
  }
}

class _TransferTile extends StatelessWidget {
  const _TransferTile({required this.transfer});

  final OeuvreTransfer transfer;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: Icon(
          LucideIcons.repeat2,
          color: theme.colorScheme.primary,
        ),
        title: Text(transfer.artworkTitle),
        subtitle: Text(
          'Pending transfer • expires ${_shortDate(transfer.expiresAt)}',
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => context.push('/oeuvre/transfers/${transfer.id}'),
      ),
    );
  }
}

class _ArtworkList extends StatelessWidget {
  const _ArtworkList({required this.artworks});

  final AsyncValue<List<OeuvreArtwork>> artworks;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return artworks.when(
      loading: () => const SliverToBoxAdapter(
        child: Padding(
          padding: EdgeInsets.all(32),
          child: Center(child: CircularProgressIndicator()),
        ),
      ),
      error: (error, _) => SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              Icon(
                LucideIcons.triangleAlert,
                size: 32,
                color: theme.colorScheme.error,
              ),
              const SizedBox(height: 8),
              Text(
                'Could not load your collection',
                style: theme.textTheme.bodyMedium,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 4),
              Text(
                _authErrorMessage(error),
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
                textAlign: TextAlign.center,
              ),
            ],
          ),
        ),
      ),
      data: (rows) {
        if (rows.isEmpty) {
          return SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 48),
              child: Column(
                children: [
                  Icon(
                    LucideIcons.images,
                    size: 56,
                    color: theme.colorScheme.primary.withValues(alpha: 0.5),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    'No artworks yet',
                    style: theme.textTheme.titleMedium,
                  ),
                  const SizedBox(height: 4),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 48),
                    child: Text(
                      'Add your first piece to start building a provenance record you can hand over later.',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.tertiary,
                      ),
                      textAlign: TextAlign.center,
                    ),
                  ),
                ],
              ),
            ),
          );
        }
        return SliverList.separated(
          itemCount: rows.length,
          separatorBuilder: (_, _) => const SizedBox(height: 12),
          itemBuilder: (_, i) => _ArtworkCard(artwork: rows[i]),
        );
      },
    );
  }
}

class _ArtworkCard extends StatelessWidget {
  const _ArtworkCard({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/oeuvre/${artwork.id}'),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 92,
              child: _ArtworkThumb(artwork: artwork),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      artwork.title.isEmpty ? '(untitled)' : artwork.title,
                      style: theme.textTheme.titleSmall,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    if (artwork.artistName.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        artwork.artistName,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: theme.colorScheme.tertiary,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                    const SizedBox(height: 8),
                    _ReviewPill(status: artwork.reviewStatus),
                  ],
                ),
              ),
            ),
            if (artwork.hasNfc)
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Icon(
                  LucideIcons.wifi,
                  size: 16,
                  color: theme.colorScheme.primary,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Serves an Oeuvre photo over the API's own passthrough. The public
/// endpoint is unguarded (unguessable 64-byte key as the file name) so
/// a thumbnail renders without a token.
///
/// photoPath is the GCS key the server stores: `oeuvre/{uid}/{nonce}.{ext}`.
/// The real image route is `/v1/images/oeuvre/:uid/:file` (matches
/// frontend-art's oeuvrePhotoUrl helper). Before 2 Jan 2027 we were
/// concatenating the key straight onto the API base — server returned
/// 404, and the thumb silently fell back to the imageOff icon. Client
/// flagged it as "artwork is not coming properly".
String oeuvrePhotoUrl(String photoPath) {
  if (photoPath.isEmpty) return '';
  if (photoPath.startsWith('http://') || photoPath.startsWith('https://')) {
    return photoPath;
  }
  final stripped = photoPath.startsWith('oeuvre/')
      ? photoPath.substring('oeuvre/'.length)
      : photoPath;
  final parts = stripped.split('/');
  if (parts.length != 2) return '';
  return '${AppConfig.apiBaseUrl}/v1/images/oeuvre/${Uri.encodeComponent(parts[0])}/${Uri.encodeComponent(parts[1])}';
}

class _ArtworkThumb extends StatelessWidget {
  const _ArtworkThumb({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (artwork.photoPaths.isEmpty) {
      return Container(
        color: theme.colorScheme.surfaceContainerHighest,
        child: Icon(
          LucideIcons.image,
          color: theme.colorScheme.tertiary.withValues(alpha: 0.4),
        ),
      );
    }
    return Image.network(
      oeuvrePhotoUrl(artwork.photoPaths.first),
      fit: BoxFit.cover,
      errorBuilder: (_, _, _) => Container(
        color: theme.colorScheme.surfaceContainerHighest,
        child: Icon(
          LucideIcons.imageOff,
          color: theme.colorScheme.tertiary.withValues(alpha: 0.4),
        ),
      ),
    );
  }
}

class _ReviewPill extends StatelessWidget {
  const _ReviewPill({required this.status});

  final OeuvreReviewStatus status;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (bg, fg, icon) = switch (status) {
      OeuvreReviewStatus.draft => (
        theme.colorScheme.surfaceContainerHighest,
        theme.colorScheme.tertiary,
        LucideIcons.pencil,
      ),
      OeuvreReviewStatus.submitted => (
        theme.colorScheme.primary.withValues(alpha: 0.15),
        theme.colorScheme.primary,
        LucideIcons.hourglass,
      ),
      OeuvreReviewStatus.approved => (
        AppColors.success(theme.brightness).withValues(alpha: 0.15),
        AppColors.success(theme.brightness),
        LucideIcons.badgeCheck,
      ),
      OeuvreReviewStatus.rejected => (
        theme.colorScheme.error.withValues(alpha: 0.15),
        theme.colorScheme.error,
        LucideIcons.triangleAlert,
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: fg),
          const SizedBox(width: 4),
          Text(
            oeuvreReviewStatusLabel(status),
            style: theme.textTheme.labelSmall?.copyWith(
              color: fg,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

String _shortDate(DateTime d) =>
    '${d.day.toString().padLeft(2, '0')} ${_monthAbbrev(d.month)}';

String _monthAbbrev(int m) => const [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
][m];

String _authErrorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Try again in a moment.';
}
