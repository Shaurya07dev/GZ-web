import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui';

/// Seeded random numbers (mulberry32), so every background is drawn exactly
/// the same way on every launch and every phone.
///
/// Uses 64-bit integer wrap-around, which holds on Android and iOS (the AOT
/// VM). Not meant for the web build, where Dart ints are doubles.
class SeededRandom {
  SeededRandom(int seed) : _a = seed & 0xFFFFFFFF;

  int _a;

  double next() {
    _a = (_a + 0x6D2B79F5) & 0xFFFFFFFF;
    var t = _imul(_a ^ (_a >> 15), 1 | _a);
    t = ((t + _imul(t ^ (t >> 7), 61 | t)) & 0xFFFFFFFF) ^ t;
    return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0;
  }

  static int _imul(int a, int b) => (a * b) & 0xFFFFFFFF;
}

/// 2D simplex noise, roughly -1..1, from a fixed seed.
class Simplex2 {
  Simplex2(int seed) {
    final rnd = SeededRandom(seed);
    final p = List<int>.generate(256, (i) => i);
    for (var i = 255; i > 0; i--) {
      final j = (rnd.next() * (i + 1)).floor();
      final t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (var i = 0; i < 512; i++) {
      _perm[i] = p[i & 255];
    }
  }

  final Uint8List _perm = Uint8List(512);

  static const _grad = <List<int>>[
    [1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1],
  ];
  static final double _f2 = 0.5 * (math.sqrt(3) - 1);
  static final double _g2 = (3 - math.sqrt(3)) / 6;

  double noise(double xin, double yin) {
    final s = (xin + yin) * _f2;
    final i = (xin + s).floor(), j = (yin + s).floor();
    final t = (i + j) * _g2;
    final x0 = xin - (i - t), y0 = yin - (j - t);
    final i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
    final x1 = x0 - i1 + _g2, y1 = y0 - j1 + _g2;
    final x2 = x0 - 1 + 2 * _g2, y2 = y0 - 1 + 2 * _g2;
    final ii = i & 255, jj = j & 255;
    var n = 0.0;
    var q = 0.5 - x0 * x0 - y0 * y0;
    if (q > 0) {
      final g = _grad[_perm[ii + _perm[jj]] & 7];
      q *= q;
      n += q * q * (g[0] * x0 + g[1] * y0);
    }
    q = 0.5 - x1 * x1 - y1 * y1;
    if (q > 0) {
      final g = _grad[_perm[ii + i1 + _perm[jj + j1]] & 7];
      q *= q;
      n += q * q * (g[0] * x1 + g[1] * y1);
    }
    q = 0.5 - x2 * x2 - y2 * y2;
    if (q > 0) {
      final g = _grad[_perm[ii + 1 + _perm[jj + 1]] & 7];
      q *= q;
      n += q * q * (g[0] * x2 + g[1] * y2);
    }
    return 70 * n;
  }

  /// Fractal sum of [octaves] layers, normalised back to roughly -1..1.
  double fbm(double x, double y, int octaves) {
    var sum = 0.0, amp = 0.5, freq = 1.0, norm = 0.0;
    for (var o = 0; o < octaves; o++) {
      sum += amp * noise(x * freq + o * 17.3, y * freq - o * 9.1);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }
}

double gauss(double v) => math.exp(-v * v);

/// A scalar field sampled on a square grid, for drawing contour lines.
class SampledField {
  SampledField(double width, double height, this.cell, double Function(double x, double y) f)
      : cols = (width / cell).ceil() + 1,
        rows = (height / cell).ceil() + 1 {
    values = Float32List(cols * rows);
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        values[j * cols + i] = f(i * cell, j * cell);
      }
    }
  }

  final double cell;
  final int cols, rows;
  late final Float32List values;

  // Marching-squares segments per corner case (tl 8, tr 4, br 2, bl 1);
  // edges are 0 top, 1 right, 2 bottom, 3 left.
  static const _cases = <List<List<int>>>[
    [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[0, 1], [3, 2]], [[0, 2]], [[0, 3]],
    [[0, 3]], [[0, 2]], [[0, 3], [2, 1]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], [],
  ];

  /// The contour line at [level], as a path of short segments.
  Path contour(double level) {
    final path = Path();
    for (var j = 0; j < rows - 1; j++) {
      final y0 = j * cell;
      for (var i = 0; i < cols - 1; i++) {
        final a = values[j * cols + i], b = values[j * cols + i + 1];
        final c = values[(j + 1) * cols + i + 1], d = values[(j + 1) * cols + i];
        final k = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
        if (k == 0 || k == 15) continue;
        final x0 = i * cell;
        Offset edge(int e) => switch (e) {
              0 => Offset(x0 + cell * (level - a) / (b - a), y0),
              1 => Offset(x0 + cell, y0 + cell * (level - b) / (c - b)),
              2 => Offset(x0 + cell * (level - d) / (c - d), y0 + cell),
              _ => Offset(x0, y0 + cell * (level - a) / (d - a)),
            };
        for (final seg in _cases[k]) {
          final p = edge(seg[0]), q = edge(seg[1]);
          path
            ..moveTo(p.dx, p.dy)
            ..lineTo(q.dx, q.dy);
        }
      }
    }
    return path;
  }
}
