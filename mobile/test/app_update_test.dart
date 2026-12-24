import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/core/api/api_client.dart';
import 'package:gallery_zone/core/theme/theme_mode_provider.dart';
import 'package:gallery_zone/features/auth/providers/auth_providers.dart';
import 'package:gallery_zone/features/update/app_update.dart';
import 'package:gallery_zone/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/fake_http.dart';

Future<bool> _required(FakeHttp http) {
  final container = ProviderContainer(
    retry: (count, error) => null,
    overrides: [
      remoteBackendProvider.overrideWithValue(true),
      apiClientProvider.overrideWithValue(
        ApiClient(
          baseUrl: 'https://api.test',
          idToken: ({bool forceRefresh = false}) async => null,
          dio: http.dio(),
        ),
      ),
    ],
  );
  addTearDown(container.dispose);
  return container.read(updateRequiredProvider.future);
}

FakeHttp _minimum(String version) => FakeHttp(
  (_) => jsonBody({
    'minAppVersion': {'android': version, 'ios': '0.0.0'},
  }),
);

void main() {
  test('compares versions number by number', () {
    expect(isOlderVersion('1.0.0', '1.0.1'), isTrue);
    expect(isOlderVersion('1.9.0', '1.10.0'), isTrue);
    expect(isOlderVersion('1.2', '1.2.1'), isTrue);
    expect(isOlderVersion('1.0.0+1', '1.0.0'), isFalse);
    expect(isOlderVersion('2.0.0', '1.9.9'), isFalse);
    expect(isOlderVersion('1.0.0', '0.0.0'), isFalse);
    expect(isOlderVersion('1.0.0', 'soon'), isFalse);
  });

  test('asks the API and blocks only an older install', () async {
    final http = _minimum('99.0.0');
    expect(await _required(http), isTrue);
    expect(http.requests.single.path, '/v1/app-config');
    expect(await _required(_minimum('0.0.0')), isFalse);
  });

  test('a failed check never turns into a block', () async {
    await expectLater(_required(FakeHttp(offline)), throwsA(anything));
  });

  testWidgets('the update screen replaces the app', (tester) async {
    // GalleryZoneApp reads the themeMode from a provider that expects a
    // SharedPreferences override — identical pattern to the main.dart
    // runApp block, just in the test's mock context.
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          updateRequiredProvider.overrideWith((ref) => true),
          initialRoleProvider.overrideWithValue(null),
          themeModePrefsProvider.overrideWithValue(prefs),
        ],
        child: const GalleryZoneApp(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Update GalleryZone'), findsOneWidget);
    expect(find.text('Update now'), findsOneWidget);
    expect(find.byType(Navigator), findsNothing);
  });
}
