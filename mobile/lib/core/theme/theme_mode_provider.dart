import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// User's light/dark preference, persisted to SharedPreferences so the
/// choice survives app restarts. Default is dark — matches .in and .art's
/// defaultTheme="dark" so a user who has picked dark on either web
/// surface lands on dark here too.
///
/// Only two values are supported: ThemeMode.light and ThemeMode.dark.
/// We explicitly do NOT honour ThemeMode.system so the two web surfaces
/// and the app never silently disagree because of a device setting.
const _themeModePrefsKey = 'gz.themeMode.v1';

enum _StoredMode {
  light('light'),
  dark('dark');

  const _StoredMode(this.raw);
  final String raw;

  static _StoredMode? fromRaw(String? raw) {
    for (final m in values) {
      if (m.raw == raw) return m;
    }
    return null;
  }

  ThemeMode toThemeMode() =>
      this == _StoredMode.dark ? ThemeMode.dark : ThemeMode.light;

  static _StoredMode fromThemeMode(ThemeMode m) =>
      m == ThemeMode.dark ? _StoredMode.dark : _StoredMode.light;
}

class ThemeModeNotifier extends Notifier<ThemeMode> {
  @override
  ThemeMode build() {
    final prefs = ref.watch(themeModePrefsProvider);
    final stored = _StoredMode.fromRaw(prefs.getString(_themeModePrefsKey));
    return (stored ?? _StoredMode.dark).toThemeMode();
  }

  /// Flip to the other mode and persist. One-line user action.
  Future<void> toggle() async {
    final prefs = ref.read(themeModePrefsProvider);
    final next = state == ThemeMode.dark ? ThemeMode.light : ThemeMode.dark;
    state = next;
    await prefs.setString(
      _themeModePrefsKey,
      _StoredMode.fromThemeMode(next).raw,
    );
  }

  /// Set directly (settings screen, deep link). Persists if changed.
  Future<void> setMode(ThemeMode mode) async {
    if (mode == state) return;
    final prefs = ref.read(themeModePrefsProvider);
    state = mode;
    await prefs.setString(
      _themeModePrefsKey,
      _StoredMode.fromThemeMode(mode).raw,
    );
  }
}

/// Resolved SharedPreferences instance. Overridden in main.dart with the
/// already-loaded instance so the notifier has synchronous access to the
/// stored value on first build — no first-frame flash of the wrong theme.
final themeModePrefsProvider = Provider<SharedPreferences>(
  (ref) => throw StateError(
    'themeModePrefsProvider must be overridden in ProviderScope.overrides',
  ),
);

final themeModeProvider = NotifierProvider<ThemeModeNotifier, ThemeMode>(
  ThemeModeNotifier.new,
);
