import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/core/api/api_error.dart';
import 'package:gallery_zone/core/config.dart';
import 'package:gallery_zone/data/models/auth.dart';
import 'package:gallery_zone/data/mock/mock_support_repository.dart';
import 'package:gallery_zone/data/remote/remote_support_repository.dart';
import 'package:gallery_zone/features/auth/providers/auth_providers.dart';
import 'package:gallery_zone/features/auth/screens/verify_email_screen.dart';
import 'package:gallery_zone/features/support/providers/support_providers.dart';
import 'package:gallery_zone/features/support/screens/bug_report_screen.dart';
import 'package:gallery_zone/features/support/screens/contact_form_screen.dart';
import 'package:gallery_zone/features/support/widgets/support_actions.dart';

import 'support/fake_api.dart';

/// Records what the screens send.
class _Support extends MockSupportRepository {
  final sent = <String>[];

  @override
  Future<void> resendVerification() async => sent.add('resend');

  @override
  Future<void> submitEnquiry({
    required String type,
    required String name,
    required String email,
    required String senderRole,
    required String message,
  }) async => sent.add('$type|$name|$email|$senderRole|$message');

  @override
  Future<void> submitBugReport({
    required String category,
    required String description,
    required String userAgent,
  }) async => sent.add('$category|$description|$userAgent');
}

Future<_Support> _pump(WidgetTester tester, Widget screen, {Role? role}) async {
  final support = _Support();
  tester.view.physicalSize = const Size(360, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        initialRoleProvider.overrideWithValue(role),
        supportRepositoryProvider.overrideWithValue(support),
      ],
      child: MaterialApp(home: screen),
    ),
  );
  await tester.pumpAndSettle();
  return support;
}

void main() {
  group('RemoteSupportRepository', () {
    test('resendVerification posts with the signed-in token', () async {
      final api = FakeApi()
        ..json('POST /v1/auth/resend-verification', {
          'accepted': true,
        }, status: 202);

      await RemoteSupportRepository(api.client()).resendVerification();

      expect(api.calls, ['POST /v1/auth/resend-verification']);
      expect(api.requests.single.headers['Authorization'], 'Bearer tok');
    });

    test('submitEnquiry sends the contact fields, signed out', () async {
      final api = FakeApi()..json('POST /v1/contact', {'id': 'e1'});

      await RemoteSupportRepository(api.client()).submitEnquiry(
        type: 'support',
        name: ' Asha ',
        email: ' asha@example.com ',
        senderRole: 'artist',
        message: ' Hello ',
      );

      expect(api.bodiesOf('POST /v1/contact').single, {
        'type': 'support',
        'name': 'Asha',
        'email': 'asha@example.com',
        'senderRole': 'artist',
        'message': 'Hello',
      });
      expect(api.requests.single.headers['Authorization'], isNull);
    });

    test('submitBugReport sends category, description and app', () async {
      final api = FakeApi()..json('POST /v1/support/bug-reports', {'id': 'b1'});

      await RemoteSupportRepository(api.client()).submitBugReport(
        category: 'nfc',
        description: ' Broken ',
        userAgent: 'GalleryZone app 1.0.0+1 (android)',
      );

      expect(api.bodiesOf('POST /v1/support/bug-reports').single, {
        'category': 'nfc',
        'description': 'Broken',
        'userAgent': 'GalleryZone app 1.0.0+1 (android)',
      });
    });

    test('a refusal reaches the caller', () async {
      final api = FakeApi()
        ..problem('POST /v1/contact', 429, 'rate_limited', 'Too many requests');

      await expectLater(
        RemoteSupportRepository(api.client()).submitEnquiry(
          type: 'general',
          name: 'A',
          email: 'a@example.com',
          senderRole: 'collector',
          message: 'm',
        ),
        throwsA(isA<ApiError>()),
      );
    });
  });

  test('the mock accepts all three', () async {
    final mock = MockSupportRepository();
    await mock.resendVerification();
    await mock.submitEnquiry(
      type: 'general',
      name: 'A',
      email: 'a@example.com',
      senderRole: 'collector',
      message: 'm',
    );
    await mock.submitBugReport(
      category: 'other',
      description: 'd',
      userAgent: 'u',
    );
  });

  test('the version sent with bug reports matches pubspec.yaml', () {
    final line = File('pubspec.yaml')
        .readAsLinesSync()
        .firstWhere((l) => l.startsWith('version:'));
    expect(AppConfig.appVersion, line.split(':').last.trim());
  });

  testWidgets('contact form validates before sending', (tester) async {
    final support = await _pump(tester, const ContactFormScreen());

    await tester.tap(find.text('Send message'));
    await tester.pump();
    expect(find.text('Enter your name'), findsOneWidget);
    expect(find.text('Enter a valid email address'), findsOneWidget);
    expect(find.text('Enter a message'), findsOneWidget);
    expect(support.sent, isEmpty);

    await tester.enterText(find.byType(TextFormField).at(0), 'Asha');
    await tester.enterText(
      find.byType(TextFormField).at(1),
      'asha@example.com',
    );
    await tester.enterText(find.byType(TextFormField).at(2), 'Hello');
    await tester.tap(find.text('Send message'));
    await tester.pumpAndSettle();

    expect(support.sent, ['support|Asha|asha@example.com|collector|Hello']);
    expect(find.text('Message sent'), findsOneWidget);
  });

  testWidgets('bug report needs a category and a description', (tester) async {
    // Opened from the Support buttons, so there is a screen to go back to.
    final support = await _pump(
      tester,
      const Scaffold(body: SupportActions()),
    );
    await tester.tap(find.text('Report a bug'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Send report'));
    await tester.pump();
    expect(find.text('Pick a category'), findsOneWidget);
    expect(find.text('Describe what went wrong'), findsOneWidget);
    expect(support.sent, isEmpty);

    await tester.tap(find.byType(DropdownButtonFormField<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Something else').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).at(0), 'It broke');
    await tester.enterText(find.byType(TextFormField).at(1), 'Open the app');
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();

    expect(support.sent, [
      'other|It broke\n\nSteps to reproduce:\nOpen the app|'
          '${BugReportScreen.userAgent}',
    ]);
    expect(find.byType(BugReportScreen), findsNothing);
  });

  testWidgets('a dead link lets a signed-in user resend, then cools down', (
    tester,
  ) async {
    final support = await _pump(
      tester,
      const VerifyEmailScreen(token: 'invalid'),
      role: Role.artist,
    );
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Resend email'));
    await tester.pump();

    expect(support.sent, ['resend']);
    expect(find.text('Resend in 60s'), findsOneWidget);
    await tester.tap(find.text('Resend in 60s'));
    expect(support.sent, ['resend']);

    await tester.pump(const Duration(seconds: 61));
    expect(find.text('Resend email'), findsOneWidget);
    await tester.pumpAndSettle();
  });

  testWidgets('a signed-out visitor is told to sign in, with no button', (
    tester,
  ) async {
    await _pump(tester, const VerifyEmailScreen(token: 'invalid'));
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();

    expect(find.textContaining('Sign in, then open this link'), findsOneWidget);
    expect(find.text('Resend email'), findsNothing);
  });
}
