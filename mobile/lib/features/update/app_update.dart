/// Force update (BH-21): the API names the oldest version it still serves, and
/// an older install shows [UpdateRequiredScreen] instead of the app. This has
/// to be in the first store release — it can't be added to an installed build.
library;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/config.dart';
import '../../core/launch.dart';
import '../auth/providers/auth_providers.dart';
import '../marketplace/widgets/artwork_card.dart' show EmptyState;

/// True when [installed] is a lower version than [minimum]. Compares the
/// dot-separated numbers and ignores a `+build`; a part that isn't a number
/// counts as 0, so a mistyped minimum locks nobody out.
bool isOlderVersion(String installed, String minimum) {
  List<int> parts(String version) => [
    for (final part in version.split('+').first.split('.'))
      int.tryParse(part.trim()) ?? 0,
  ];
  final have = parts(installed);
  final need = parts(minimum);
  for (var i = 0; i < have.length || i < need.length; i++) {
    final h = i < have.length ? have[i] : 0;
    final n = i < need.length ? need[i] : 0;
    if (h != n) return h < n;
  }
  return false;
}

/// Asked once, on start. Only a clear answer from the API blocks: offline or a
/// failed call leaves the app usable.
final updateRequiredProvider = FutureProvider<bool>((ref) async {
  if (kIsWeb || !ref.watch(remoteBackendProvider)) return false;
  final platform = switch (defaultTargetPlatform) {
    TargetPlatform.android => 'android',
    TargetPlatform.iOS => 'ios',
    _ => null,
  };
  if (platform == null) return false;
  final config = await ref
      .watch(apiClientProvider)
      .getMap('/v1/app-config', auth: false);
  final minimum = (config['minAppVersion'] as Map?)?[platform];
  // appBuildName follows `--build-name`; the constant covers a run without it.
  return minimum is String &&
      isOlderVersion(appBuildName ?? AppConfig.appVersion, minimum);
});

class UpdateRequiredScreen extends StatelessWidget {
  const UpdateRequiredScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final storeUrl = defaultTargetPlatform == TargetPlatform.iOS
        ? AppConfig.appStoreUrl
        : AppConfig.playStoreUrl;
    return Scaffold(
      body: SafeArea(
        child: Builder(
          builder: (context) => EmptyState(
            icon: LucideIcons.download,
            title: 'Update GalleryZone',
            description:
                'This version of the app is too old to work with GalleryZone. '
                'Install the latest one to carry on.',
            action: FilledButton(
              onPressed: () => openExternal(context, storeUrl),
              child: const Text('Update now'),
            ),
          ),
        ),
      ),
    );
  }
}
