import 'dart:ui' as ui;

import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

import 'backdrop_painters.dart';

/// The background behind every screen.
///
/// The set was agreed with GalleryZone on 3 Dec 2026: No. 4 carrying the light
/// of No. 12, then 29, 36 and 3, "in rotation", with 4 and 29 stronger; 53M was
/// added for the working screens, later swapped for 58M (Marbling) at the top
/// right, and No. 11 (Molten) joined for the reading screens (5 Dec 2026). Each page carries its own background (see
/// [BackdropPageTransitionsBuilder]), so it travels with the page when you
/// navigate instead of sitting still under two sliding screens.
enum AppBackdrop {
  /// No. 04A, Sunburst Light. Stronger.
  sunburst(1.3),

  /// No. 29, Facets. Stronger.
  facets(1.3),

  /// No. 36, Champagne. As designed.
  champagne(1.0),

  /// No. 03, Silk. As designed.
  silk(1.0),

  /// No. 58M, Marbling in the top-right corner, drawn light so text over it reads.
  marbling(1.0),

  /// No. 11, Molten: pools of gold under film grain. As designed.
  molten(1.0);

  const AppBackdrop(this.strength);

  /// 1.0 is "as designed", 1.3 is "stronger".
  final double strength;
}

/// Manish's four, in his order, less the sunburst: that one is for the sign-in
/// screens only (client, 11 Dec 2026). The marketplace home shows one per day.
const backdropRotation = [AppBackdrop.facets, AppBackdrop.champagne, AppBackdrop.silk];

AppBackdrop rotationFor(DateTime day) =>
    backdropRotation[day.difference(DateTime(day.year)).inDays % backdropRotation.length];

/// Which background a screen gets, from its location. Mirrors the page plan
/// on the "Final backgrounds" page.
AppBackdrop backdropFor(String location, {DateTime? today}) {
  final path = Uri.tryParse(location)?.path ?? location;
  bool under(String p) => path == p || path.startsWith('$p/');
  bool matches(String pattern) => RegExp(pattern).hasMatch(path);

  // Marketplace home, signed out and inside the collector portal: the rotation.
  if (path == '/marketplace' || path == '/account/shop') return rotationFor(today ?? DateTime.now());
  // Buy: nothing should pull the eye away from the price and the Pay button.
  if (under('/checkout') || under('/account/cart') || matches(r'^/marketplace/[^/]+$') || matches(r'^/account/transfers/[^/]+/pay$')) {
    return AppBackdrop.champagne;
  }
  // Welcome: the sign-in screens. The only place the sunburst appears.
  const welcome = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/onboarding/verify'];
  if (welcome.any(under)) return AppBackdrop.sunburst;
  // Own and verify: passports, certificates and what a collector owns.
  if (path == '/account' ||
      under('/verify') ||
      under('/transfer') ||
      under('/account/collection') ||
      under('/account/coa-nfc') ||
      under('/account/resale') ||
      under('/dashboard/coa-nfc') ||
      matches(r'^/account/orders/[^/]+$')) {
    return AppBackdrop.facets;
  }
  // Read: the story pages, the shelf, the wishlist and help.
  const read = ['/about', '/blogs', '/art-supplies', '/account/wishlist', '/account/support', '/dashboard/support', '/aggregator/dashboard/support'];
  if (read.any(under)) return AppBackdrop.molten;
  // Browse: the artists, over a calm middle.
  if (under('/artists')) return AppBackdrop.silk;
  // Work: the artist and aggregator portals, account pages, settings, support, legal.
  return AppBackdrop.marbling;
}

/// Painted backgrounds, kept as pictures so a page that reuses a background
/// at the same size and theme costs one draw call.
class BackdropCache {
  BackdropCache._();

  static final _pictures = <String, ui.Picture>{};

  static ui.Picture picture(AppBackdrop backdrop, Size size, Brightness brightness) {
    final key = '${backdrop.name}|${size.width.round()}x${size.height.round()}|${brightness.name}';
    final hit = _pictures.remove(key);
    if (hit != null) return _pictures[key] = hit; // most recently used goes last
    final recorder = ui.PictureRecorder();
    paintBackdrop(Canvas(recorder, Offset.zero & size), size, backdrop, brightness);
    final picture = recorder.endRecording();
    _pictures[key] = picture;
    // A dozen covers every background in both themes at one or two sizes.
    // Evicted pictures are left to the garbage collector: a layer on screen may still hold them.
    while (_pictures.length > 12) {
      _pictures.remove(_pictures.keys.first);
    }
    return picture;
  }
}

void paintBackdrop(Canvas canvas, Size size, AppBackdrop backdrop, Brightness brightness) {
  final p = BackdropPalette.of(brightness, backdrop.strength);
  switch (backdrop) {
    case AppBackdrop.sunburst:
      paintSunburstLight(canvas, size, p);
    case AppBackdrop.facets:
      paintFacets(canvas, size, p);
    case AppBackdrop.champagne:
      paintChampagne(canvas, size, p);
    case AppBackdrop.molten:
      paintMolten(canvas, size, p);
    case AppBackdrop.silk:
      paintSilk(canvas, size, p);
    case AppBackdrop.marbling:
      paintMarblingCorner(canvas, size, p);
  }
}

/// One background, filling its box, on its own layer so content repaints never redraw it.
class BackdropLayer extends StatelessWidget {
  const BackdropLayer({super.key, required this.backdrop});

  final AppBackdrop backdrop;

  @override
  Widget build(BuildContext context) => RepaintBoundary(
        child: CustomPaint(
          painter: _BackdropPainter(backdrop, Theme.of(context).brightness),
          child: const SizedBox.expand(),
        ),
      );
}

class _BackdropPainter extends CustomPainter {
  const _BackdropPainter(this.backdrop, this.brightness);

  final AppBackdrop backdrop;
  final Brightness brightness;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    canvas.drawPicture(BackdropCache.picture(backdrop, size, brightness));
  }

  @override
  bool shouldRepaint(_BackdropPainter old) => old.backdrop != backdrop || old.brightness != brightness;
}

/// A page with its background behind it.
class BackdropPage extends StatelessWidget {
  const BackdropPage({super.key, required this.location, required this.child});

  final String location;
  final Widget child;

  @override
  Widget build(BuildContext context) => Stack(
        fit: StackFit.expand,
        children: [BackdropLayer(backdrop: backdropFor(location)), child],
      );
}

/// A plain surface for portal shells, so the area around their navigation bar
/// is never see-through. Each page inside the shell brings its own background.
class ShellGround extends StatelessWidget {
  const ShellGround({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => ColoredBox(color: Theme.of(context).colorScheme.surface, child: child);
}

/// The platform's own page transition, with the page's background attached
/// underneath. go_router keys each page by its location, which picks the background.
class BackdropPageTransitionsBuilder extends PageTransitionsBuilder {
  const BackdropPageTransitionsBuilder(this.inner);

  final PageTransitionsBuilder inner;

  @override
  DelegatedTransitionBuilder? get delegatedTransition => inner.delegatedTransition;

  @override
  Duration get transitionDuration => inner.transitionDuration;

  @override
  Duration get reverseTransitionDuration => inner.reverseTransitionDuration;

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    final settings = route.settings;
    final key = settings is Page<Object?> ? settings.key : null;
    final location = key is ValueKey<String> ? key.value : (settings.name ?? '');
    return inner.buildTransitions<T>(route, context, animation, secondaryAnimation, BackdropPage(location: location, child: child));
  }
}

/// The app's page transitions: the platform defaults of this Flutter version, each page carrying its background.
const backdropPageTransitions = PageTransitionsTheme(
  builders: {
    TargetPlatform.android: BackdropPageTransitionsBuilder(PredictiveBackPageTransitionsBuilder()),
    TargetPlatform.iOS: BackdropPageTransitionsBuilder(CupertinoPageTransitionsBuilder()),
    TargetPlatform.macOS: BackdropPageTransitionsBuilder(CupertinoPageTransitionsBuilder()),
    TargetPlatform.windows: BackdropPageTransitionsBuilder(ZoomPageTransitionsBuilder()),
    TargetPlatform.linux: BackdropPageTransitionsBuilder(ZoomPageTransitionsBuilder()),
  },
);
