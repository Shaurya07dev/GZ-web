import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:url_launcher/url_launcher.dart';

/// NFC pairing is blocked on iOS entitlement approval (com.galleryzone.app
/// NFC Tag Reading). The web app can link tags from any Android phone with
/// a browser today — the mobile build just tells the collector that and
/// hands them the direct URL so they can finish the pairing out of band.
///
/// When the iOS entitlement clears we'll wire flutter_nfc_kit here with the
/// same read-UID → POST /v2/oeuvre/artworks/:id/nfc/link → optional lock
/// flow the website already uses. flutter_nfc_kit is in pubspec, so the
/// change is self-contained.
class OeuvreNfcLinkScreen extends StatelessWidget {
  const OeuvreNfcLinkScreen({super.key, required this.artworkId});

  static const String path = '/oeuvre/:artworkId/nfc';

  final String artworkId;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final webUrl = 'https://galleryzone.art/oeuvre/$artworkId';
    return Scaffold(
      appBar: AppBar(title: const Text('Link NFC tag')),
      body: SafeArea(
        child: Padding(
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
                'Pair the NFC tag from the web app',
                style: theme.textTheme.titleLarge,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
              Text(
                'In-app NFC pairing on iPhone is pending an Apple entitlement review. Until that clears, pair the tag from the GalleryZone web app on any Android phone with a browser — same artwork, same account, same NTAG 213 chip.',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 32),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: theme.colorScheme.surfaceContainerLowest,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: theme.colorScheme.outlineVariant),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: SelectableText(
                        webUrl,
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),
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
        ),
      ),
    );
  }
}
