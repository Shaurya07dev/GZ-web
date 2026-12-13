import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:gallery_zone/core/api/api_error.dart';
import 'package:gallery_zone/data/mock/mock_auth_repository.dart';
import 'package:gallery_zone/data/models/auth.dart';
import 'package:gallery_zone/features/account/widgets/delete_account.dart';
import 'package:gallery_zone/features/auth/providers/auth_providers.dart';

class _FakeRepo extends MockAuthRepository {
  _FakeRepo(this.status);

  AccountDeletionStatus status;
  final reasons = <String>[];
  int cancels = 0;

  @override
  Future<AccountDeletionStatus> getAccountDeletionStatus() async => status;

  @override
  Future<void> requestAccountDeletion(String reason) async {
    reasons.add(reason);
    status = AccountDeletionStatus.pending;
  }

  @override
  Future<void> cancelAccountDeletion() async {
    cancels++;
    status = AccountDeletionStatus.none;
  }
}

Future<void> _open(WidgetTester tester, _FakeRepo repo) async {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [authRepositoryProvider.overrideWithValue(repo)],
      child: const MaterialApp(home: Scaffold(body: DeleteAccountTile())),
    ),
  );
  await tester.tap(find.text('Delete account'));
  await tester.pumpAndSettle();
}

void main() {
  test('a deleted account counts as closed, so the stored session ends', () {
    const error = ApiError(status: 403, code: 'account_deleted', message: '');
    expect(error.isAccountClosed, isTrue);
  });

  testWidgets('a pending request shows its status and can be cancelled', (
    tester,
  ) async {
    final repo = _FakeRepo(AccountDeletionStatus.pending);
    await _open(tester, repo);

    expect(find.text('Your request is pending admin review.'), findsOneWidget);
    expect(find.text('Request deletion'), findsNothing);

    await tester.tap(find.text('Cancel request'));
    await tester.pumpAndSettle();

    expect(repo.cancels, 1);
    expect(find.text('Request deletion'), findsOneWidget);
  });

  testWidgets('submitting needs a reason, then files it and shows it received', (
    tester,
  ) async {
    final repo = _FakeRepo(AccountDeletionStatus.none);
    await _open(tester, repo);

    await tester.tap(find.text('Request deletion'));
    await tester.pumpAndSettle();
    expect(find.text('Tell us why in a line or two'), findsOneWidget);
    expect(repo.reasons, isEmpty);

    await tester.enterText(find.byType(TextField), '  Moving away  ');
    await tester.tap(find.text('Request deletion'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send deletion request'));
    await tester.pumpAndSettle();

    expect(repo.reasons, ['Moving away']);
    expect(find.text('Request received'), findsOneWidget);
    expect(find.text('Cancel request'), findsOneWidget);
  });
}
