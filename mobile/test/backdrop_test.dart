import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/core/theme/backdrop/app_backdrop.dart';
import 'package:gallery_zone/core/theme/backdrop/backdrop_math.dart';

void main() {
  group('backdropFor follows the page plan', () {
    final day1 = DateTime(2026, 1, 1); // day 0 of the year: first in the rotation
    test('welcome screens get the sunburst', () {
      expect(backdropFor('/login'), AppBackdrop.sunburst);
      expect(backdropFor('/register?role=artist'), AppBackdrop.sunburst);
      expect(backdropFor('/verify-email'), AppBackdrop.sunburst);
    });
    test('buying gets champagne, never the rotation', () {
      expect(backdropFor('/checkout'), AppBackdrop.champagne);
      expect(backdropFor('/account/cart'), AppBackdrop.champagne);
      expect(backdropFor('/marketplace/abc123'), AppBackdrop.champagne);
      expect(backdropFor('/account/transfers/t1/pay'), AppBackdrop.champagne);
    });
    test('owning and verifying gets facets', () {
      expect(backdropFor('/verify/abc123'), AppBackdrop.facets);
      expect(backdropFor('/account/collection'), AppBackdrop.facets);
      expect(backdropFor('/account/orders/o1'), AppBackdrop.facets);
      expect(backdropFor('/account'), AppBackdrop.facets);
    });
    test('artists get silk, reading gets molten, working screens get the marbling corner', () {
      expect(backdropFor('/artists/a1'), AppBackdrop.silk);
      expect(backdropFor('/blogs'), AppBackdrop.molten);
      expect(backdropFor('/about'), AppBackdrop.molten);
      expect(backdropFor('/account/support'), AppBackdrop.molten);
      expect(backdropFor('/dashboard/support'), AppBackdrop.molten);
      expect(backdropFor('/aggregator/dashboard/support'), AppBackdrop.molten);
      expect(backdropFor('/account/orders'), AppBackdrop.marbling);
      expect(backdropFor('/dashboard/sales'), AppBackdrop.marbling);
      expect(backdropFor('/aggregator/inventory'), AppBackdrop.marbling);
      expect(backdropFor(''), AppBackdrop.marbling);
    });
    test('the marketplace home rotates daily through three, in order', () {
      final seen = [for (var d = 0; d < 4; d++) backdropFor('/marketplace', today: day1.add(Duration(days: d)))];
      expect(seen, [AppBackdrop.facets, AppBackdrop.champagne, AppBackdrop.silk, AppBackdrop.facets]);
      expect(backdropFor('/account/shop', today: day1), AppBackdrop.facets);
    });
    test('the sunburst is on the sign-in screens and nowhere else (client, 11 Dec 2026)', () {
      const elsewhere = ['/marketplace', '/account/shop', '/account', '/checkout', '/about', '/artists', '/dashboard', '/aggregator/inventory'];
      for (var d = 0; d < 7; d++) {
        for (final path in elsewhere) {
          expect(backdropFor(path, today: day1.add(Duration(days: d))), isNot(AppBackdrop.sunburst), reason: '$path, day $d');
        }
      }
    });
  });

  test('seeded random is repeatable and stays in 0..1', () {
    final a = SeededRandom(412), b = SeededRandom(412);
    for (var i = 0; i < 1000; i++) {
      final v = a.next();
      expect(v, b.next());
      expect(v >= 0 && v < 1, isTrue);
    }
  });

  test('every background paints in both themes without throwing', () {
    const size = Size(390, 844);
    for (final backdrop in AppBackdrop.values) {
      for (final brightness in Brightness.values) {
        final recorder = ui.PictureRecorder();
        paintBackdrop(Canvas(recorder), size, backdrop, brightness);
        expect(recorder.endRecording(), isNotNull);
      }
    }
  });
}
