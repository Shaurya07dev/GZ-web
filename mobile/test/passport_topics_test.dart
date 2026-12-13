import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';

import 'package:gallery_zone/core/router/app_router.dart';
import 'package:gallery_zone/features/auth/providers/auth_providers.dart';
import 'package:gallery_zone/features/marketplace/data/passport_topics.dart';
import 'package:gallery_zone/features/marketplace/screens/passport_topic_screen.dart';

void main() {
  for (final topic in passportTopics) {
    testWidgets('the ${topic.title} topic renders its title', (tester) async {
      await tester.pumpWidget(
        MaterialApp(home: PassportTopicScreen(topic: topic)),
      );
      expect(find.widgetWithText(AppBar, topic.title), findsOneWidget);
      expect(find.text(topic.headline), findsOneWidget);
    });
  }

  test('the website addresses open these screens, signed out too', () {
    final container = ProviderContainer(
      overrides: [initialRoleProvider.overrideWithValue(null)],
    );
    addTearDown(container.dispose);
    final router = container.read(routerProvider);
    addTearDown(router.dispose);
    bool opens(String path) =>
        !router.configuration.findMatch(Uri.parse(path)).isError;

    for (final slug in ['identity', 'certificate', 'provenance', 'legacy']) {
      expect(redirectFor(null, '/passport/$slug'), isNull, reason: slug);
      expect(opens('/passport/$slug'), isTrue, reason: slug);
    }
    expect(opens('/passport'), isTrue);
    expect(opens('/passport/unknown'), isFalse);
  });

  testWidgets('the index opens a topic, and Next moves on from it', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 2000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final router = GoRouter(
      initialLocation: PassportTopicsScreen.path,
      routes: [
        GoRoute(
          path: PassportTopicsScreen.path,
          builder: (context, state) => const PassportTopicsScreen(),
        ),
        for (final topic in passportTopics)
          GoRoute(
            path: PassportTopicScreen.routeFor(topic),
            builder: (context, state) => PassportTopicScreen(topic: topic),
          ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    expect(passportTopics.map((t) => t.title), [
      'Identity',
      'Certificate',
      'Provenance',
      'Legacy',
    ]);

    await tester.tap(find.text('Identity'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Next: Certificate'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(AppBar, 'Certificate'), findsOneWidget);

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('What is a passport?'), findsOneWidget);
  });
}
