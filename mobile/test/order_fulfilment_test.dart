import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/core/theme/app_theme.dart';
import 'package:gallery_zone/data/models/artwork.dart';
import 'package:gallery_zone/data/models/order.dart';
import 'package:gallery_zone/data/remote/remote_artist_repository.dart';
import 'package:gallery_zone/data/repositories/artist_repository.dart';
import 'package:gallery_zone/features/artist/providers/artist_providers.dart';
import 'package:gallery_zone/features/artist/screens/artist_orders_screen.dart';
import 'package:image_picker/image_picker.dart';

import 'support/fake_api.dart';
import 'support/fake_http.dart';

Order _order(String id, OrderStatus status) => Order(
  id: id,
  artworkId: 'art-$id',
  addressId: 'addr',
  amount: 25000,
  gstAmount: 0,
  deliveryCharge: 0,
  status: status,
  createdAt: '2026-12-10T10:00:00.000Z',
  statusHistory: const [],
);

class _Artist implements ArtistRepository {
  _Artist(this.orders);

  final List<ArtistOrder> orders;
  final confirmed = <String>[];
  ParcelInput? sent;

  @override
  Future<List<ArtistOrder>> listOrders() async => orders;

  @override
  Future<List<ArtistArtwork>> listArtworks() async => const [];

  @override
  Future<void> confirmOrder(String orderId) async => confirmed.add(orderId);

  @override
  Future<bool> readyToShip(String orderId, ParcelInput parcel) async {
    sent = parcel;
    throw Exception('Add your pickup address in My Profile first');
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Picker implements ImagePicker {
  @override
  Future<XFile?> pickImage({
    required ImageSource source,
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
    CameraDevice preferredCameraDevice = CameraDevice.rear,
    bool requestFullMetadata = true,
  }) async => XFile('/photos/parcel.jpg');

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<void> _pump(WidgetTester tester, _Artist artist) async {
  tester.view.physicalSize = const Size(390 * 3, 3000 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      retry: (retryCount, error) => null,
      overrides: [
        artistRepositoryProvider.overrideWithValue(artist),
        imagePickerProvider.overrideWithValue(_Picker()),
      ],
      child: MaterialApp(
        theme: AppTheme.light,
        home: const Scaffold(body: ArtistOrdersTab()),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('a paid order is confirmed; the others say where they stand', (
    tester,
  ) async {
    final artist = _Artist([
      ArtistOrder(order: _order('paid', OrderStatus.paid), artistPayout: 1),
      ArtistOrder(
        order: _order('booked', OrderStatus.packed),
        artistPayout: 1,
        courierStage: 'pickup',
        trackingId: 'AWB5001',
        carrier: 'Delhivery',
        pickupDate: '2026-12-15 12:00:00',
        labelUrl: 'https://labels.example/5001.pdf',
      ),
      ArtistOrder(
        order: _order('waiting', OrderStatus.packed),
        artistPayout: 1,
        courierPending: true,
      ),
      ArtistOrder(
        order: _order('failed', OrderStatus.packed),
        artistPayout: 1,
        courierPending: true,
        bookingFailed: true,
      ),
    ]);
    await _pump(tester, artist);

    expect(find.text('AWB5001'), findsOneWidget);
    expect(find.text('15 Dec 2026'), findsOneWidget);
    expect(find.text('Print label'), findsOneWidget);
    expect(find.text('Courier not assigned yet'), findsOneWidget);
    expect(find.text('Booking failed: GalleryZone is on it'), findsOneWidget);
    expect(find.text('Ready to ship'), findsNothing);

    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(artist.confirmed, ['paid']);
  });

  testWidgets(
    'Ready to ship asks for the parcel and shows a refusal as it is',
    (tester) async {
      final artist = _Artist([
        ArtistOrder(order: _order('c', OrderStatus.confirmed), artistPayout: 1),
      ]);
      await _pump(tester, artist);
      await tester.tap(find.text('Ready to ship'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Book the courier'));
      await tester.pumpAndSettle();
      expect(artist.sent, isNull, reason: 'nothing entered yet');

      final fields = find.byType(TextFormField);
      for (final (i, value) in ['4.2', '90', '70', '12'].indexed) {
        await tester.enterText(fields.at(i), value);
      }
      await tester.tap(find.text('Camera'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Book the courier'));
      await tester.pumpAndSettle();

      expect(artist.sent!.weightKg, 4.2);
      expect(artist.sent!.heightCm, 12);
      expect(artist.sent!.photoPaths, ['/photos/parcel.jpg']);
      expect(
        find.text('Add your pickup address in My Profile first'),
        findsOneWidget,
      );
    },
  );

  test('the photos go to the bucket and their URLs to Ready to ship', () async {
    const base = '/v1/artist/orders/o1';
    final api = FakeApi()
      ..json('POST $base/packing-photos/upload-url', {
        'uploadUrl': 'https://bucket.example/p?sig=1',
        'url': 'https://api.example/v1/images/packing/o1/a.jpg',
        'headers': {'Content-Type': 'image/jpeg'},
      })
      ..on('PUT https://bucket.example/p?sig=1', (_) => jsonBody({}))
      ..json('POST $base/ready-to-ship', {'booked': true});
    final repository = RemoteArtistRepository(
      api.client(),
      readFile: (_) async => List.filled(64, 7),
    );

    final booked = await repository.readyToShip(
      'o1',
      const ParcelInput(
        weightKg: 4,
        lengthCm: 90,
        breadthCm: 70,
        heightCm: 12,
        photoPaths: ['/photos/a.jpg'],
      ),
    );

    expect(booked, isTrue);
    expect(api.bodiesOf('POST $base/ready-to-ship').single, {
      'weightKg': 4.0,
      'lengthCm': 90.0,
      'breadthCm': 70.0,
      'heightCm': 12.0,
      'photoUrls': ['https://api.example/v1/images/packing/o1/a.jpg'],
    });
  });
}
