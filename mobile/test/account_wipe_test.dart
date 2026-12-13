import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:gallery_zone/core/auth/firebase_rest_auth.dart';
import 'package:gallery_zone/core/auth/token_manager.dart';
import 'package:gallery_zone/core/backend.dart';
import 'package:gallery_zone/data/remote/offline_queued_nfc_repository.dart';
import 'package:gallery_zone/data/storage/mock_db.dart';

import 'support/fake_api.dart';

class _Store implements RefreshTokenStore {
  String? value = 'stored';

  @override
  Future<String?> read() async => value;

  @override
  Future<void> write(String token) async => value = token;

  @override
  Future<void> clear() async => value = null;
}

void main() {
  // How an approved deletion usually shows up: the Firebase user is disabled,
  // so the next token refresh is refused.
  for (final (code, wipes) in [('USER_DISABLED', 1), ('TOKEN_EXPIRED', 0)]) {
    test('a refresh refused with $code wipes $wipes time(s)', () async {
      final firebase = FakeApi()
        ..json('POST https://securetoken.googleapis.com/v1/token', {
          'error': {'message': code},
        }, status: 400);
      final tokens = TokenManager(
        auth: FirebaseRestAuth(apiKey: 'k', dio: firebase.http.dio()),
        store: _Store(),
      );
      var wiped = 0;
      tokens.onAccountGone = () async => wiped++;
      await tokens.load();

      expect(await tokens.idToken(), isNull);
      expect(tokens.hasSession, isFalse);
      expect(wiped, wipes);
    });
  }

  test(
    'the wipe drops cached collections and the NFC queue, nothing else',
    () async {
      SharedPreferences.setMockInitialValues({
        'gz-db-v1:artist-settings': '[]',
        OfflineQueuedNfcRepository.queueKey: '[]',
        'someone-elses-key': 'kept',
      });
      MockDb.resetForTesting();
      await MockDb.init();
      final prefs = await SharedPreferences.getInstance();

      await wipeAccountData(prefs);

      expect(prefs.getKeys(), {'someone-elses-key'});
    },
  );
}
