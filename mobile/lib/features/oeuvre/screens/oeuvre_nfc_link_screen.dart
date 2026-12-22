import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/config.dart';
import '../../../core/theme/app_theme.dart';
import '../../nfc/providers/nfc_providers.dart';
import '../providers/oeuvre_providers.dart';

/// Links an NFC tag to an Oeuvre artwork. On Android (or any phone with
/// NFC switched on) this does the real write + record flow directly;
/// on a phone without NFC (iOS pre-entitlement included) it falls back
/// to a web-app pointer.
class OeuvreNfcLinkScreen extends ConsumerStatefulWidget {
  const OeuvreNfcLinkScreen({super.key, required this.artworkId});

  static const String path = '/oeuvre/:artworkId/nfc';

  final String artworkId;

  @override
  ConsumerState<OeuvreNfcLinkScreen> createState() =>
      _OeuvreNfcLinkScreenState();
}

enum _Step { idle, waitingForTag, writing, recording, locking, done, error }

class _OeuvreNfcLinkScreenState extends ConsumerState<OeuvreNfcLinkScreen> {
  _Step _step = _Step.idle;
  String? _error;
  String? _linkedUid;

  Future<void> _link() async {
    final device = ref.read(nfcDeviceProvider);
    final artwork =
        await ref.read(oeuvreArtworkProvider(widget.artworkId).future);
    if (artwork == null) {
      setState(() {
        _step = _Step.error;
        _error = 'This artwork no longer exists on your account.';
      });
      return;
    }
    final passportUrl =
        '${AppConfig.oeuvreSiteUrl}/verify/oeuvre/${Uri.encodeComponent(artwork.passportId)}';
    try {
      setState(() {
        _step = _Step.waitingForTag;
        _error = null;
      });
      final chip = await device.poll(timeout: const Duration(seconds: 20));
      if (!chip.isMifareUltralight) {
        await device.finish(error: 'That is not an NTAG 213 tag.');
        throw Exception(
          'This tag is not NTAG 213 — use the chips GalleryZone ships.',
        );
      }

      setState(() => _step = _Step.writing);
      await device.writeUrl(passportUrl);

      setState(() => _step = _Step.recording);
      await ref.read(oeuvreRepositoryProvider).linkNfc(
            artworkId: widget.artworkId,
            tagUid: chip.uid,
          );

      await device.finish(message: 'Tag linked.');
      ref.invalidate(oeuvreArtworkProvider(widget.artworkId));
      ref.invalidate(oeuvreArtworksProvider);
      if (!mounted) return;
      setState(() {
        _step = _Step.done;
        _linkedUid = chip.uid;
      });
    } catch (error) {
      await device.finish(error: 'Linking failed.');
      if (!mounted) return;
      setState(() {
        _step = _Step.error;
        _error = _errorMessage(error);
      });
    }
  }

  Future<void> _lock() async {
    setState(() {
      _step = _Step.locking;
      _error = null;
    });
    try {
      await ref.read(oeuvreRepositoryProvider).lockNfc(widget.artworkId);
      ref.invalidate(oeuvreArtworkProvider(widget.artworkId));
      if (!mounted) return;
      setState(() => _step = _Step.done);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Tag locked.')),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _step = _Step.error;
        _error = _errorMessage(error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final nfcAvailable = ref.watch(nfcAvailableProvider).value ?? false;
    return Scaffold(
      appBar: AppBar(title: const Text('Link NFC tag')),
      body: SafeArea(
        child: nfcAvailable ? _hasNfcBody() : _noNfcBody(),
      ),
    );
  }

  Widget _hasNfcBody() {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 16),
          Center(
            child: Icon(
              _step == _Step.done ? LucideIcons.badgeCheck : LucideIcons.wifi,
              size: 64,
              color: _step == _Step.done
                  ? AppColors.success(theme.brightness)
                  : theme.colorScheme.primary.withValues(alpha: 0.7),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            switch (_step) {
              _Step.idle => 'Ready to write',
              _Step.waitingForTag => 'Hold the tag to the back of your phone',
              _Step.writing => 'Writing the passport URL…',
              _Step.recording => 'Recording the link with GalleryZone…',
              _Step.locking => 'Locking the tag…',
              _Step.done => 'Tag linked',
              _Step.error => 'Something went wrong',
            },
            style: theme.textTheme.titleMedium,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 10),
          Text(
            switch (_step) {
              _Step.idle =>
                'Press Link to write this artwork\'s passport URL to an NTAG 213 chip. The chip can be sealed into the piece afterwards.',
              _Step.done =>
                'The chip now resolves to the artwork\'s public passport when scanned. Lock the tag to make the URL permanent.',
              _Step.error => _error ?? 'Try again.',
              _ => 'Keep the tag still until the sheet closes.',
            },
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
            ),
            textAlign: TextAlign.center,
          ),
          if (_step == _Step.done && _linkedUid != null) ...[
            const SizedBox(height: 10),
            Text(
              'Tag UID: $_linkedUid',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.tertiary,
              ),
              textAlign: TextAlign.center,
            ),
          ],
          const Spacer(),
          if (_step == _Step.idle || _step == _Step.error)
            FilledButton.icon(
              onPressed: _link,
              icon: const Icon(LucideIcons.wifi, size: 18),
              label: const Text('Link tag'),
            )
          else if (_step == _Step.done)
            FilledButton.icon(
              onPressed: _lock,
              icon: const Icon(LucideIcons.lock, size: 18),
              label: const Text('Lock tag (permanent)'),
            )
          else
            const FilledButton(
              onPressed: null,
              child: SizedBox(
                height: 20,
                width: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
        ],
      ),
    );
  }

  Widget _noNfcBody() {
    final theme = Theme.of(context);
    final webUrl = '${AppConfig.oeuvreSiteUrl}/oeuvre/${widget.artworkId}';
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 40),
          Center(
            child: Icon(
              LucideIcons.wifi,
              size: 64,
              color: theme.colorScheme.primary.withValues(alpha: 0.6),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'This phone can\'t write NFC tags',
            style: theme.textTheme.titleLarge,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          Text(
            'Either NFC is switched off or the OS doesn\'t allow it in-app yet (iPhone is waiting on Apple\'s NFC Tag Reading entitlement). Pair the tag from any Android phone with a browser — same artwork, same account, same NTAG 213 chip.',
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.tertiary,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 24),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: theme.colorScheme.surfaceContainerLowest,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: theme.colorScheme.outlineVariant),
            ),
            child: SelectableText(webUrl, style: theme.textTheme.bodySmall),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: () async {
              final uri = Uri.parse(webUrl);
              if (await canLaunchUrl(uri)) {
                await launchUrl(uri, mode: LaunchMode.externalApplication);
              }
            },
            icon: const Icon(LucideIcons.externalLink, size: 18),
            label: const Text('Open web app'),
          ),
        ],
      ),
    );
  }
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
