import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('portal shells write GalleryZone, never GZ (client, 23 Dec 2026)', () {
    final shells = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where((file) => file.path.endsWith('_shell.dart'))
        .toList();
    expect(shells, isNotEmpty);
    for (final shell in shells) {
      expect(
        shell.readAsStringSync(),
        isNot(matches(RegExp(r"'GZ'|GZ GalleryZone", caseSensitive: false))),
        reason: shell.path,
      );
    }
  });
}
