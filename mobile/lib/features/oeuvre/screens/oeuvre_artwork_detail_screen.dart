import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';
import 'oeuvre_dashboard_screen.dart' show oeuvrePhotoUrl;

/// One Oeuvre artwork — review state banner, photo, metadata, and the
/// actions that make sense for the current state (pay fee, submit for
/// review, link NFC stub, initiate transfer).
class OeuvreArtworkDetailScreen extends ConsumerWidget {
  const OeuvreArtworkDetailScreen({super.key, required this.artworkId});

  static const String path = '/oeuvre/:artworkId';

  final String artworkId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final artworkAsync = ref.watch(oeuvreArtworkProvider(artworkId));
    return Scaffold(
      appBar: AppBar(title: const Text('Artwork')),
      body: artworkAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => _ErrorView(message: _errorMessage(error)),
        data: (artwork) {
          if (artwork == null) {
            return const _ErrorView(
              message: 'This artwork no longer exists, or you have no access to it.',
            );
          }
          return _ArtworkBody(artwork: artwork);
        },
      ),
    );
  }
}

class _ArtworkBody extends ConsumerWidget {
  const _ArtworkBody({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(oeuvreArtworkProvider(artwork.id));
        await ref.read(oeuvreArtworkProvider(artwork.id).future);
      },
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        children: [
          _ReviewBanner(artwork: artwork),
          const SizedBox(height: 16),
          _PhotoCarousel(photoPaths: artwork.photoPaths),
          // Upload surface — only exposed while the artwork can still
          // be edited. Server also refuses photo appends on submitted/
          // approved pieces; this just keeps the button out of sight
          // so a user doesn't tap it only to get an error.
          if (artwork.reviewStatus == OeuvreReviewStatus.draft ||
              artwork.reviewStatus == OeuvreReviewStatus.rejected) ...[
            const SizedBox(height: 8),
            _AddPhotoButton(artwork: artwork),
          ],
          const SizedBox(height: 24),
          Text(
            artwork.title.isEmpty ? '(untitled)' : artwork.title,
            style: theme.textTheme.headlineSmall,
          ),
          if (artwork.artistName.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              'by ${artwork.artistName}',
              style: theme.textTheme.titleSmall?.copyWith(
                color: theme.colorScheme.tertiary,
              ),
            ),
          ],
          if (artwork.isCommission) ...[
            const SizedBox(height: 8),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.secondaryContainer,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(LucideIcons.star, size: 12, color: theme.colorScheme.secondary),
                      const SizedBox(width: 4),
                      Text(
                        'Commission',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: theme.colorScheme.secondary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ],
          const SizedBox(height: 20),
          _MetadataGrid(artwork: artwork),
          if (artwork.description.isNotEmpty) ...[
            const SizedBox(height: 20),
            Text('About', style: theme.textTheme.titleSmall),
            const SizedBox(height: 4),
            Text(artwork.description, style: theme.textTheme.bodyMedium),
          ],
          if (artwork.acquiredNote != null && artwork.acquiredNote!.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text('How you acquired it', style: theme.textTheme.titleSmall),
            const SizedBox(height: 4),
            Text(artwork.acquiredNote!, style: theme.textTheme.bodyMedium),
          ],
          const SizedBox(height: 24),
          _ActionBlock(artwork: artwork),
        ],
      ),
    );
  }
}

class _ReviewBanner extends StatelessWidget {
  const _ReviewBanner({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (title, body, bg, fg, icon) = switch (artwork.reviewStatus) {
      OeuvreReviewStatus.draft => (
        'Draft',
        artwork.feeStatus == OeuvreFeeStatus.paid
            ? 'All set — submit for review when the details are complete.'
            : 'Fee is due before you can submit this piece for admin review.',
        theme.colorScheme.surfaceContainerHighest,
        theme.colorScheme.tertiary,
        LucideIcons.pencil,
      ),
      OeuvreReviewStatus.submitted => (
        'In review',
        'A GalleryZone admin will approve or request changes within a few days.',
        theme.colorScheme.primary.withValues(alpha: 0.12),
        theme.colorScheme.primary,
        LucideIcons.hourglass,
      ),
      OeuvreReviewStatus.approved => (
        'Approved',
        artwork.hasNfc
            ? 'Linked to an NFC tag. You can hand ownership over now.'
            : 'Link an NFC tag to finish setting this piece up for handover.',
        AppColors.success(theme.brightness).withValues(alpha: 0.12),
        AppColors.success(theme.brightness),
        LucideIcons.badgeCheck,
      ),
      OeuvreReviewStatus.rejected => (
        'Needs changes',
        artwork.rejectReason ?? 'The admin asked for edits. Fix them and resubmit.',
        theme.colorScheme.error.withValues(alpha: 0.12),
        theme.colorScheme.error,
        LucideIcons.triangleAlert,
      ),
    };
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: fg),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: fg,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(body, style: theme.textTheme.bodySmall),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PhotoCarousel extends StatelessWidget {
  const _PhotoCarousel({required this.photoPaths});

  final List<String> photoPaths;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (photoPaths.isEmpty) {
      return AspectRatio(
        aspectRatio: 4 / 3,
        child: Container(
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                LucideIcons.imagePlus,
                size: 48,
                color: theme.colorScheme.tertiary.withValues(alpha: 0.4),
              ),
              const SizedBox(height: 8),
              Text(
                'No photos yet',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
              ),
            ],
          ),
        ),
      );
    }
    return AspectRatio(
      aspectRatio: 4 / 3,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: PageView.builder(
          itemCount: photoPaths.length,
          itemBuilder: (_, i) => Image.network(
            oeuvrePhotoUrl(photoPaths[i]),
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) => Container(
              color: theme.colorScheme.surfaceContainerHighest,
              child: Icon(
                LucideIcons.imageOff,
                color: theme.colorScheme.tertiary.withValues(alpha: 0.4),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MetadataGrid extends StatelessWidget {
  const _MetadataGrid({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final rows = <_MetaRow>[
      _MetaRow('Art form', oeuvreArtFormLabel(artwork.artForm)),
      if (artwork.medium.isNotEmpty) _MetaRow('Medium', artwork.medium),
      if (artwork.dimensions.isNotEmpty)
        _MetaRow('Dimensions', artwork.dimensions),
      if (artwork.yearCreated != null)
        _MetaRow('Year', artwork.yearCreated!.toString()),
      if (artwork.weightKg != null)
        _MetaRow('Weight', '${artwork.weightKg} kg'),
    ];
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: theme.colorScheme.outlineVariant),
      ),
      child: Column(
        children: [
          for (final (i, row) in rows.indexed) ...[
            if (i > 0) Divider(height: 16, color: theme.colorScheme.outlineVariant),
            Row(
              children: [
                SizedBox(
                  width: 100,
                  child: Text(
                    row.label,
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.tertiary,
                    ),
                  ),
                ),
                Expanded(child: Text(row.value, style: theme.textTheme.bodyMedium)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _MetaRow {
  const _MetaRow(this.label, this.value);
  final String label;
  final String value;
}

/// The right-for-this-state set of actions. Fee + NFC link + transfer are
/// fleshed out in later waves; wave 3 renders the buttons as stubs so the
/// shape of the screen is honest about what it will do.
class _ActionBlock extends ConsumerWidget {
  const _ActionBlock({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final actions = <Widget>[];

    if (artwork.reviewStatus == OeuvreReviewStatus.draft ||
        artwork.reviewStatus == OeuvreReviewStatus.rejected) {
      if (artwork.feeStatus == OeuvreFeeStatus.unpaid) {
        actions.add(
          FilledButton.icon(
            onPressed: () => context.push('/oeuvre/${artwork.id}/fee'),
            icon: const Icon(LucideIcons.creditCard, size: 18),
            label: const Text('Pay registration fee'),
          ),
        );
      } else {
        actions.add(
          FilledButton.icon(
            onPressed: () => _submit(context, ref),
            icon: const Icon(LucideIcons.send, size: 18),
            label: Text(
              artwork.reviewStatus == OeuvreReviewStatus.rejected
                  ? 'Resubmit for review'
                  : 'Submit for review',
            ),
          ),
        );
      }
      actions.add(
        OutlinedButton.icon(
          onPressed: () => context.push('/oeuvre/${artwork.id}/edit'),
          icon: const Icon(LucideIcons.pencil, size: 18),
          label: const Text('Edit details'),
        ),
      );
    }

    if (artwork.reviewStatus == OeuvreReviewStatus.approved) {
      if (!artwork.hasNfc) {
        actions.add(
          FilledButton.icon(
            onPressed: () => context.push('/oeuvre/${artwork.id}/nfc'),
            icon: const Icon(LucideIcons.wifi, size: 18),
            label: const Text('Link NFC tag'),
          ),
        );
      }
      if (artwork.hasNfc) {
        actions.add(
          FilledButton.icon(
            onPressed: () => context.push('/oeuvre/${artwork.id}/transfer'),
            icon: const Icon(LucideIcons.repeat2, size: 18),
            label: const Text('Hand over ownership'),
          ),
        );
      }
      actions.add(
        OutlinedButton.icon(
          onPressed: () => context.push('/verify/oeuvre/${artwork.passportId}'),
          icon: const Icon(LucideIcons.qrCode, size: 18),
          label: const Text('View public passport'),
        ),
      );
    }

    if (actions.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: theme.colorScheme.surfaceContainerLowest,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: theme.colorScheme.outlineVariant),
        ),
        child: Row(
          children: [
            Icon(LucideIcons.hourglass, size: 16, color: theme.colorScheme.tertiary),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Nothing to do while admin review is pending.',
                style: theme.textTheme.bodySmall,
              ),
            ),
          ],
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (i, action) in actions.indexed) ...[
          if (i > 0) const SizedBox(height: 8),
          action,
        ],
      ],
    );
  }

  Future<void> _submit(BuildContext context, WidgetRef ref) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(oeuvreRepositoryProvider).submitForReview(artwork.id);
      ref.invalidate(oeuvreArtworkProvider(artwork.id));
      ref.invalidate(oeuvreArtworksProvider);
      messenger.showSnackBar(
        const SnackBar(content: Text('Submitted for review')),
      );
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(content: Text(_errorMessage(error))),
      );
    }
  }

}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              LucideIcons.triangleAlert,
              size: 40,
              color: theme.colorScheme.error,
            ),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}

/// Picks an image from the camera or the gallery and uploads it to the
/// signed PUT URL the API hands back. 8-photo cap is enforced server-side;
/// this just pre-disables the button to be clear about it.
class _AddPhotoButton extends ConsumerStatefulWidget {
  const _AddPhotoButton({required this.artwork});

  final OeuvreArtwork artwork;

  @override
  ConsumerState<_AddPhotoButton> createState() => _AddPhotoButtonState();
}

class _AddPhotoButtonState extends ConsumerState<_AddPhotoButton> {
  bool _uploading = false;

  Future<void> _pick(ImageSource source) async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _uploading = true);
    try {
      final picker = ImagePicker();
      final file = await picker.pickImage(
        source: source,
        // Server caps at 10 MB and image_picker compresses to JPEG by default
        // on iOS; these constraints keep most phone shots comfortably under.
        maxWidth: 3000,
        maxHeight: 3000,
        imageQuality: 88,
      );
      if (file == null) {
        if (mounted) setState(() => _uploading = false);
        return;
      }
      final bytes = await File(file.path).readAsBytes();
      final contentType = _contentTypeFor(file.path);
      if (contentType == null) {
        throw Exception('Only JPEG, PNG or WebP photos are supported.');
      }
      await ref.read(oeuvreRepositoryProvider).uploadPhoto(
            artworkId: widget.artwork.id,
            bytes: bytes,
            contentType: contentType,
          );
      ref.invalidate(oeuvreArtworkProvider(widget.artwork.id));
      ref.invalidate(oeuvreArtworksProvider);
      if (!mounted) return;
      messenger.showSnackBar(const SnackBar(content: Text('Photo added')));
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(_errorMessage(error))));
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  void _showPicker() {
    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(LucideIcons.camera),
              title: const Text('Take a photo'),
              onTap: () {
                Navigator.of(ctx).pop();
                _pick(ImageSource.camera);
              },
            ),
            ListTile(
              leading: const Icon(LucideIcons.image),
              title: const Text('Choose from gallery'),
              onTap: () {
                Navigator.of(ctx).pop();
                _pick(ImageSource.gallery);
              },
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final atCap = widget.artwork.photoPaths.length >= 8;
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton.icon(
        onPressed: _uploading || atCap ? null : _showPicker,
        icon: _uploading
            ? const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(LucideIcons.imagePlus, size: 18),
        label: Text(
          _uploading
              ? 'Uploading…'
              : atCap
              ? 'Maximum 8 photos'
              : 'Add photo (${widget.artwork.photoPaths.length}/8)',
        ),
      ),
    );
  }
}

String? _contentTypeFor(String path) {
  final ext = path.split('.').last.toLowerCase();
  return switch (ext) {
    'jpg' || 'jpeg' => 'image/jpeg',
    'png' => 'image/png',
    'webp' => 'image/webp',
    _ => null,
  };
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
