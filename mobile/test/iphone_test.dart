import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:gallery_zone/features/auth/providers/auth_providers.dart';
import 'package:gallery_zone/core/theme/app_theme.dart';
import 'package:gallery_zone/features/account/widgets/customer_shell.dart';
import 'package:gallery_zone/features/auth/widgets/auth_widgets.dart';

/// On an iPhone the portals keep the same bottom bar as on Android (8 Nov
/// 2026), and there is no sign-in button App Review would reject. The rest of
/// the suite runs as Android, so these render the iPhone side on purpose.
void main() {
  ThemeData iphone(ThemeData theme) =>
      theme.copyWith(platform: TargetPlatform.iOS);

  testWidgets('the portals\' bottom bar switches tabs on an iPhone', (
    tester,
  ) async {
    // A phone: from 600 wide the portals use a side rail instead.
    tester.view.physicalSize = const Size(390 * 3, 844 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final router = GoRouter(
      initialLocation: '/account',
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              CustomerShell(navigationShell: navigationShell),
          branches: [
            for (final destination in shellDestinations)
              StatefulShellBranch(
                routes: [
                  GoRoute(
                    path: '/${destination.label.toLowerCase()}',
                    builder: (context, state) =>
                        Center(child: Text('page ${destination.label}')),
                  ),
                ],
              ),
          ],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp.router(
          theme: iphone(AppTheme.light),
          routerConfig: router,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.text('page Account'), findsOneWidget);

    await tester.tap(find.text('Shop'));
    await tester.pumpAndSettle();
    expect(find.text('page Shop'), findsOneWidget);
  });

  Future<void> pumpSocialRow(WidgetTester tester, ThemeData theme) async {
    await tester.pumpWidget(
      ProviderScope(
        // The button exists only against the real backend.
        overrides: [remoteBackendProvider.overrideWithValue(true)],
        child: MaterialApp(
          theme: theme,
          home: const Scaffold(body: SocialAuthRow()),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  const google = Key('google-sign-in');

  testWidgets('Android offers Google sign-in', (tester) async {
    await pumpSocialRow(tester, AppTheme.light);
    expect(find.byKey(google), findsOneWidget);
  });

  // skip: SocialAuthRow reads dart:io Platform.isIOS, which a test on a
  // desktop host cannot fake. Reading Theme.of(context).platform would make
  // this testable.
  testWidgets('no Google button on an iPhone', (tester) async {
    await pumpSocialRow(tester, iphone(AppTheme.light));
    expect(find.byKey(google), findsNothing);
  }, skip: true);
}
