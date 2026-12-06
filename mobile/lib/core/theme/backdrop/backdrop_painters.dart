import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

import 'backdrop_math.dart';

/// Brand colours for the backgrounds, from `frontend-web/app/globals.css`.
/// In light, "glow" is the deeper gold (as on the website) so emphasis keeps
/// its contrast on stone; in dark it is the brighter gold.
class BackdropPalette {
  const BackdropPalette._({
    required this.light,
    required this.bg,
    required this.fg,
    required this.gold,
    required this.glow,
    required this.deep,
    required this.spark,
    required this.beam,
    required this.mote,
    required this.champ,
    required this.hi,
    required this.k,
  });

  factory BackdropPalette.of(ui.Brightness brightness, double strength) =>
      brightness == ui.Brightness.light
          ? BackdropPalette._(
              light: true,
              bg: const Color(0xFFF3EFE9),
              fg: const Color(0xFF211E18),
              gold: const Color(0xFFA9782C),
              glow: const Color(0xFF8A6423),
              deep: const Color(0xFF6E4F1B),
              spark: const Color(0xFFD4A752),
              beam: const Color(0xFFFFFFFF),
              mote: const Color(0xFF8A6423),
              champ: const Color(0xFFE6D2A8),
              hi: const Color(0xFFFFFFFF),
              k: strength,
            )
          : BackdropPalette._(
              light: false,
              bg: const Color(0xFF0B0A08),
              fg: const Color(0xFFF1ECE0),
              gold: const Color(0xFFC89A4A),
              glow: const Color(0xFFE9C57A),
              deep: const Color(0xFF8A6423),
              spark: const Color(0xFFF6DFA6),
              beam: const Color(0xFFF3DDA6),
              mote: const Color(0xFFF6E3B4),
              champ: const Color(0xFF3A2C14),
              hi: const Color(0xFFF1ECE0),
              k: strength,
            );

  final bool light;
  final Color bg, fg, gold, glow, deep, spark, beam, mote, champ, hi;

  /// Strength: 1 is "as designed", 1.3 is "stronger".
  final double k;

  /// The opacity of a mark: one value for light, one for dark, scaled by the strength.
  double a(double lightAlpha, double darkAlpha) => math.min(1.0, (light ? lightAlpha : darkAlpha) * k);
}

Color _c(Color c, double alpha) => c.withValues(alpha: alpha.clamp(0.0, 1.0));
const _maskOpaque = Color(0xFF000000), _maskSoft = Color(0xB3000000), _maskClear = Color(0x00000000);

Paint _stroke(Color color, double width) => Paint()
  ..style = PaintingStyle.stroke
  ..color = color
  ..strokeWidth = width;

/// No. 04A, Sunburst Light: No. 4's Deco sunburst rising from the foot, with
/// No. 12's spotlight beams in every other gap between the gold rays.
void paintSunburstLight(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  if (p.light) canvas.drawRect(bounds, Paint()..color = _c(p.deep, 0.06 * p.k));
  final o = Offset(w * 0.5, h), r0 = w * 0.36, reach = math.sqrt(w * w * 0.3025 + h * h) * 1.02;
  const n = 40, up = math.pi * 1.5;
  double ang(int i) => math.pi + (i + 0.5) / n * math.pi;

  final r1 = reach * 0.92;
  for (var i = 0; i < n - 1; i += 2) {
    final a0 = ang(i), a1 = ang(i + 1);
    final alpha = p.a(0.55, 0.13) * (0.25 + 0.75 * gauss(((a0 + a1) / 2 - up) / 0.42));
    final wedge = Path()
      ..moveTo(o.dx + math.cos(a0) * r0, o.dy + math.sin(a0) * r0)
      ..arcTo(Rect.fromCircle(center: o, radius: r1), a0, a1 - a0, false)
      ..arcTo(Rect.fromCircle(center: o, radius: r0), a1, a0 - a1, false)
      ..close();
    canvas.drawPath(
      wedge,
      Paint()
        ..shader = ui.Gradient.radial(
          o,
          r1,
          [_c(p.beam, alpha), _c(p.beam, alpha * 0.45), _c(p.beam, 0)],
          [r0 / r1, (r0 + 0.55 * (r1 - r0)) / r1, 1],
        ),
    );
  }

  // Every ray is one unbroken line from the last ring band (between the two
  // outer semicircles) out past the screen edge. The inner rings stay clear,
  // so it reads as a sun, not a tunnel, and the band's lines are the rays
  // themselves, so they always line up (client, 6 Dec 2026). Widths alternate
  // outward from the centre, mirror-symmetric.
  for (var i = 0; i < n; i++) {
    final th = ang(i), hl = gauss((th - up) / 0.22);
    final col = hl > 0.35 ? p.glow : p.gold;
    final alpha = math.min(1.0, p.a(0.3, 0.26) + hl * p.a(0.45, 0.5));
    final dir = Offset(math.cos(th), math.sin(th));
    canvas.drawLine(
      o + dir * (r0 * 0.9),
      o + dir * reach,
      Paint()
        ..shader = ui.Gradient.radial(o, reach, [_c(col, alpha), _c(col, alpha), _c(col, alpha * 0.35)], [0, r0 / reach, 1])
        ..strokeWidth = math.min(i, n - 1 - i).isOdd ? 0.7 : 1.0
        ..strokeCap = StrokeCap.butt,
    );
  }

  canvas.drawRect(bounds, Paint()..shader = ui.Gradient.radial(o, r0 * 1.7, [_c(p.gold, p.a(0.18, 0.2)), _c(p.gold, 0)]));
  const steps = [0.42, 0.58, 0.74, 0.9, 1.0];
  for (var k = 0; k < steps.length; k++) {
    canvas.drawArc(
      Rect.fromCircle(center: o, radius: r0 * steps[k]),
      math.pi,
      math.pi,
      false,
      _stroke(_c(p.gold, p.a(0.4, 0.4) * (0.55 + 0.45 * steps[k])), k == steps.length - 1 ? 1.1 : 0.7),
    );
  }

  // Dust turning in the light.
  final rnd = SeededRandom(412), dust = Paint();
  for (var m = 0; m < 46; m++) {
    final i = (rnd.next() * (n / 2)).floor() * 2;
    final a = ang(i) + rnd.next() * (ang(i + 1) - ang(i));
    final r = r0 + math.pow(rnd.next(), 0.7).toDouble() * (reach * 0.8 - r0);
    final x = o.dx + math.cos(a) * r, y = o.dy + math.sin(a) * r;
    final radius = 0.5 + rnd.next() * 1.1, fade = 0.4 + 0.6 * rnd.next();
    if (x < 0 || x > w || y < 0) continue;
    dust.color = _c(p.mote, p.a(0.5, 0.75) * fade * (0.3 + 0.7 * gauss((a - up) / 0.5)));
    canvas.drawCircle(Offset(x, y), radius, dust);
  }
}

/// No. 29, Facets: cut-crystal facets across the top, fading out by 62% of the height.
void paintFacets(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  final rnd = SeededRandom(91);
  const cols = 6, rows = 9;
  final cw = w / (cols - 1), ch = h * 0.62 / (rows - 1);
  final pts = List.generate(
    rows,
    (j) => List.generate(cols, (i) {
      final x = i * cw + (i == 0 || i == cols - 1 ? 0 : (rnd.next() - 0.5) * cw * 0.7);
      final y = j * ch + (j == 0 ? 0 : (rnd.next() - 0.5) * ch * 0.7);
      return Offset(x, y);
    }),
  );
  canvas.saveLayer(bounds, Paint());
  final fill = Paint(), edge = _stroke(_c(p.light ? p.hi : p.glow, p.a(0.7, 0.1)), 0.6);
  void tri(Offset a, Offset b, Offset c) {
    final v = rnd.next(), bright = v > 0.82;
    fill.color = bright
        ? _c(p.light ? p.hi : p.spark, p.a(0.75, 0.12))
        : _c(p.gold, p.a(0.04 + v * 0.16, 0.02 + v * 0.12));
    final path = Path()
      ..moveTo(a.dx, a.dy)
      ..lineTo(b.dx, b.dy)
      ..lineTo(c.dx, c.dy)
      ..close();
    canvas
      ..drawPath(path, fill)
      ..drawPath(path, edge);
  }

  for (var j = 0; j < rows - 1; j++) {
    for (var i = 0; i < cols - 1; i++) {
      final a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      if ((i + j).isOdd) {
        tri(a, b, c);
        tri(a, c, d);
      } else {
        tri(a, b, d);
        tri(b, c, d);
      }
    }
  }
  canvas.drawRect(
    bounds,
    Paint()
      ..blendMode = BlendMode.dstIn
      ..shader = ui.Gradient.linear(Offset.zero, Offset(0, h * 0.62), [_maskOpaque, _maskSoft, _maskClear], [0, 0.55, 1]),
  );
  canvas.restore();
}

/// No. 36, Champagne: a warm wash settling into the ground by mid-screen, under a fine grain.
void paintChampagne(Canvas canvas, Size size, BackdropPalette p) {
  final h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  canvas.drawRect(
    bounds,
    Paint()
      ..shader = ui.Gradient.linear(
        Offset.zero,
        Offset(0, h * 0.62),
        [_c(p.champ, p.a(0.85, 0.85)), _c(p.champ, p.a(0.3, 0.3)), _c(p.champ, 0)],
        [0, 0.55, 1],
      ),
  );
  _grain(canvas, size, p, 36);
}

/// Film grain over the whole screen, in a single draw call.
void _grain(Canvas canvas, Size size, BackdropPalette p, int seed) {
  final w = size.width, h = size.height;
  final rnd = SeededRandom(seed), count = (w * h / 7).round(), points = Float32List(count * 2);
  for (var i = 0; i < count; i++) {
    points[i * 2] = rnd.next() * w;
    points[i * 2 + 1] = rnd.next() * h;
  }
  canvas.drawRawPoints(
    ui.PointMode.points,
    points,
    Paint()
      ..color = _c(p.light ? p.fg : const Color(0xFFFFFFFF), p.light ? 0.05 : 0.035)
      ..strokeWidth = 1,
  );
}

/// No. 11, Molten, held still: four slow pools of gold (a warm one top right,
/// a bright one low in the middle) under a fine film grain.
void paintMolten(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  final pools = [
    (p.gold, 0.85, 0.22, 0.24, p.a(0.26, 0.3)),
    (p.champ, 0.9, 0.885, 0.34, p.a(0.55, 0.6)),
    (p.light ? p.spark : p.glow, 0.6, 0.6, 0.74, p.a(0.32, 0.16)),
    (p.deep, 0.95, 0.0, 0.9, p.a(0.1, 0.4)),
  ];
  for (final (color, r, x, y, alpha) in pools) {
    canvas.drawRect(
      bounds,
      Paint()
        ..shader = ui.Gradient.radial(
          Offset(x * w, y * h),
          r * w,
          [_c(color, alpha), _c(color, alpha * 0.4), _c(color, 0)],
          [0, 0.55, 1],
        ),
    );
  }
  _grain(canvas, size, p, 11);
}

/// No. 03, Silk: two ribbons of hairlines folding like draped silk, shown as a still.
void paintSilk(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height;
  canvas.drawRect(Offset.zero & size, Paint()..color = p.bg);
  const t = 8.0; // the frame the study showed
  void ribbon(double yb, double tilt, double amp, double width, double speed, double ph, int n, double alpha) {
    final step = math.max(3.0, w / 80);
    for (var i = 0; i < n; i++) {
      final u = i / (n - 1) - 0.5, la = alpha * (0.35 + 0.65 * math.cos(u * math.pi));
      final path = Path();
      var first = true;
      for (var x = -step; x <= w + step; x += step) {
        final xx = x / w, fold = math.sin(xx * 4.2 + t * speed + ph);
        final y = h * yb + (xx - 0.5) * w * tilt + math.sin(xx * 3.2 + t * speed * 0.7 + ph) * h * amp + u * w * width * fold;
        if (first) {
          path.moveTo(x, y);
          first = false;
        } else {
          path.lineTo(x, y);
        }
      }
      canvas.drawPath(
        path,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 0.6
          ..shader = ui.Gradient.linear(
            Offset.zero,
            Offset(w, 0),
            [_c(p.gold, 0), _c(p.gold, la), _c(p.glow, la * 1.3), _c(p.gold, 0)],
            [0, 0.28, 0.62, 1],
          ),
      );
    }
  }

  ribbon(0.24, -0.35, 0.05, 0.3, 0.22, 0, 64, p.a(0.52, 0.52));
  ribbon(0.8, 0.25, 0.035, 0.18, -0.17, 2.2, 40, p.a(0.38, 0.4));
}

/// No. 58M, Marbling in one corner, drawn light for the working screens: one
/// marbled swirl tucked into the top right, faint enough that text over it
/// stays easy to read.
void paintMarblingCorner(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  final n = Simplex2(58), n2 = Simplex2(581), n3 = Simplex2(582), sc = 1.7 / w;
  final field = SampledField(w, h * 0.5, math.max(3.0, w / 95), (x, y) {
    final xx = x * sc, yy = y * sc;
    return n.fbm(xx + 1.6 * n2.fbm(xx, yy, 2), yy + 1.6 * n3.fbm(xx + 5.2, yy + 1.3, 2), 2);
  });
  canvas.saveLayer(bounds, Paint());
  for (var li = 0; li < 11; li++) {
    final major = li % 3 == 0;
    canvas.drawPath(
      field.contour(-0.78 + li * 0.15),
      _stroke(
        major ? _c(p.glow, p.a(0.34, 0.42)) : _c(p.gold, p.a(0.2, 0.28)),
        major ? 1.1 : 0.75,
      ),
    );
  }
  canvas.drawRect(
    bounds,
    Paint()
      ..blendMode = BlendMode.dstIn
      ..shader = ui.Gradient.radial(Offset(w, h * 0.1), h * 0.3, [_maskOpaque, _maskSoft, _maskClear], [0, 0.6, 1]),
  );
  canvas.restore();
}

/// The help assistant's ground: a soft champagne light from the top, a fan of
/// fine gold arcs in the lower-right corner, under film grain. Quiet enough to
/// read chat over.
void paintAssistantGround(Canvas canvas, Size size, BackdropPalette p) {
  final w = size.width, h = size.height, bounds = Offset.zero & size;
  canvas.drawRect(bounds, Paint()..color = p.bg);
  canvas.drawRect(
    bounds,
    Paint()
      ..shader = ui.Gradient.radial(
        Offset(w * 0.3, -h * 0.05),
        w * 0.9,
        [_c(p.champ, p.a(0.7, 0.6)), _c(p.champ, p.a(0.22, 0.2)), _c(p.champ, 0)],
        [0, 0.5, 1],
      ),
  );
  final corner = Offset(w, h), base = math.min(w, h);
  for (var i = 0; i < 9; i++) {
    final r = base * (0.18 + i * 0.075), fade = 1 - i / 9;
    canvas.drawArc(
      Rect.fromCircle(center: corner, radius: r),
      math.pi,
      math.pi / 2,
      false,
      _stroke(_c(i % 3 == 0 ? p.glow : p.gold, p.a(0.32, 0.36) * fade), i % 3 == 0 ? 1.1 : 0.7),
    );
  }
  _grain(canvas, size, p, 7);
}
