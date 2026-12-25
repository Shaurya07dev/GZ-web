import 'dart:async';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../../data/repositories/customer_repository.dart';

const _banner = MethodChannel('galleryzone/push');

/// Android shows nothing for a push that arrives while the app is open, so ask
/// MainActivity to put up the same notification the phone would have. iOS does
/// it by itself (setForegroundNotificationPresentationOptions).
@visibleForTesting
Future<void> showBannerWhileOpen(RemoteMessage message) async {
  final note = message.notification;
  final id = message.messageId;
  if (defaultTargetPlatform != TargetPlatform.android ||
      note?.title == null ||
      id == null) {
    return;
  }
  try {
    await _banner.invokeMethod<void>('show', {
      'id': id,
      'title': note!.title,
      'body': note.body ?? '',
    });
  } catch (error) {
    debugPrint('FCM: banner failed — $error');
  }
}

/// Push notifications on mobile via FCM — added 31 Oct 2026 for parity with
/// the server-side FCM infrastructure.
///
/// Standard FCM wiring:
///   1. Firebase.initializeApp() — reads google-services.json / Info.plist
///   2. Ask for notification permission (iOS prompts, Android ≥13 prompts)
///   3. Read the current token and register it with the backend
///   4. Subscribe to onTokenRefresh so a rotated token is re-registered
///
/// This service is deliberately failure-tolerant: if the native config is
/// missing (dev build without google-services.json), every call becomes a
/// no-op and the app still works. The register-with-backend step only runs
/// when there is a signed-in session, so unauthenticated launches don't
/// hit a 401 shouting match with the API.
///
/// Backend endpoints (/v1/account/notifications/devices) and the
/// `pushEnabled` preference are already shipped; this is the device-side
/// half of the loop.
class FcmService {
  FcmService({required this.repository});

  final CustomerRepository repository;
  bool _available = false;
  bool _initialized = false;
  StreamSubscription<String>? _tokenRefreshSub;
  StreamSubscription<RemoteMessage>? _foregroundSub;
  StreamSubscription<RemoteMessage>? _openedSub;

  /// Fired when a push arrives while the app is in the foreground. The
  /// backend sends notifications over FCM but also persists them to the
  /// in-app inbox; a listener here re-fetches the inbox so the bell badge
  /// and inbox screen reflect the new row immediately — without a pull-
  /// to-refresh. Added 9 Nov 2026 alongside the inbox screen.
  final _onForegroundController = StreamController<RemoteMessage>.broadcast();
  Stream<RemoteMessage> get onForegroundMessage =>
      _onForegroundController.stream;

  /// Fired when the user taps a push notification (from the system tray or
  /// the lock screen) and the app resumes. The `data` payload carries the
  /// GalleryZone URL path so the router can push the matching screen.
  final _onNotificationTapController =
      StreamController<RemoteMessage>.broadcast();
  Stream<RemoteMessage> get onNotificationTap =>
      _onNotificationTapController.stream;

  /// True after a successful [initialize]. Call sites can use this to hide
  /// the "push" toggle when the device can't deliver anyway.
  bool get isAvailable => _available;

  /// Boots Firebase + Messaging. Idempotent and never throws into the
  /// caller — a missing google-services.json is normal in dev and reads as
  /// "FCM disabled on this device".
  Future<void> initialize() async {
    if (_initialized) return;
    _initialized = true;
    try {
      await Firebase.initializeApp();
    } catch (error) {
      debugPrint('FCM: Firebase.initializeApp failed — $error');
      // No native config → silently disabled, same as the server's PushSender.
      return;
    }
    try {
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('FCM: notification permission denied by user');
        return;
      }
      _available = true;
      // iOS: banner, sound and badge while the app is open too.
      await messaging.setForegroundNotificationPresentationOptions(
        alert: true,
        badge: true,
        sound: true,
      );
      _tokenRefreshSub = messaging.onTokenRefresh.listen(_handleToken);
      // Foreground: show it, and emit so UI providers can invalidate their caches.
      _foregroundSub = FirebaseMessaging.onMessage.listen((message) {
        _onForegroundController.add(message);
        unawaited(showBannerWhileOpen(message));
      });
      // Background tap: user tapped a system-tray notification to open
      // the app. `getInitialMessage` catches the cold-start case where
      // the tap launched the app from scratch; `onMessageOpenedApp` is
      // the warm resume case.
      final initial = await messaging.getInitialMessage();
      if (initial != null) {
        // Delay a frame so route listeners have mounted by the time we
        // emit the deep-link intent.
        scheduleMicrotask(() => _onNotificationTapController.add(initial));
      }
      _openedSub = FirebaseMessaging.onMessageOpenedApp.listen(
        _onNotificationTapController.add,
      );
    } catch (error) {
      debugPrint('FCM: initialize failed — $error');
    }
  }

  /// Reads the current device token and registers it with the backend.
  /// Call when a user signs in; token registration is per-user so an app
  /// that signed-out and signed-in-as-someone-else doesn't deliver pushes
  /// to the previous account.
  Future<void> registerForCurrentUser() async {
    if (!_available) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null || token.isEmpty) return;
      await _handleToken(token);
    } catch (error) {
      debugPrint('FCM: register failed — $error');
    }
  }

  /// Takes this phone off the account. Call BEFORE the session's tokens are
  /// cleared: the backend only takes a device off for its signed-in owner.
  /// The token is deleted on the phone either way, so pushes stop even when
  /// the backend can't be reached. [tellServer] is false once the session is
  /// already dead and the call could only fail.
  Future<void> unregisterCurrentDevice({bool tellServer = true}) async {
    if (!_available) return;
    const wait = Duration(seconds: 4);
    if (tellServer) {
      try {
        final token = await FirebaseMessaging.instance.getToken().timeout(wait);
        if (token != null && token.isNotEmpty) {
          await repository.revokeFcmToken(token).timeout(wait);
        }
      } catch (error) {
        debugPrint('FCM: revoke failed — $error');
      }
    }
    try {
      await FirebaseMessaging.instance.deleteToken().timeout(wait);
    } catch (error) {
      debugPrint('FCM: delete token failed — $error');
    }
  }

  Future<void> _handleToken(String token) async {
    try {
      await repository.registerFcmToken(
        token: token,
        platform: _platformName(),
        deviceLabel: _deviceLabel(),
      );
    } catch (error) {
      // A 401 means no session — ignore and let the next sign-in retry.
      debugPrint('FCM: backend register failed — $error');
    }
  }

  String _platformName() {
    if (kIsWeb) return 'web';
    if (Platform.isIOS) return 'ios';
    if (Platform.isAndroid) return 'android';
    return 'web';
  }

  String? _deviceLabel() {
    if (kIsWeb) return 'Web';
    if (Platform.isIOS) return 'iOS';
    if (Platform.isAndroid) return 'Android';
    return null;
  }

  Future<void> dispose() async {
    await _tokenRefreshSub?.cancel();
    await _foregroundSub?.cancel();
    await _openedSub?.cancel();
    await _onForegroundController.close();
    await _onNotificationTapController.close();
    _tokenRefreshSub = null;
    _foregroundSub = null;
    _openedSub = null;
  }
}
