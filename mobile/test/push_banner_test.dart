import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/core/push/fcm_service.dart';

void main() {
  final messenger =
      TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
  const channel = MethodChannel('galleryzone/push');
  final shown = <Object?>[];
  setUp(() {
    shown.clear();
    messenger.setMockMethodCallHandler(channel, (call) async {
      shown.add(call.arguments);
      return null;
    });
  });
  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    messenger.setMockMethodCallHandler(channel, null);
  });

  const push = RemoteMessage(
    messageId: 'm1',
    notification: RemoteNotification(title: 'Out for delivery', body: 'Today'),
  );

  test('a push while the app is open is shown, with the id its tap needs', () async {
    await showBannerWhileOpen(push);
    expect(shown, [
      {'id': 'm1', 'title': 'Out for delivery', 'body': 'Today'},
    ]);
  });

  test('nothing without words, and not twice on iOS', () async {
    await showBannerWhileOpen(const RemoteMessage(messageId: 'm2'));
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await showBannerWhileOpen(push);
    expect(shown, isEmpty);
  });

  test('a phone that cannot show it does not break the app', () async {
    messenger.setMockMethodCallHandler(channel, null);
    await showBannerWhileOpen(push);
  });
}
