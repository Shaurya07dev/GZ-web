import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/format.dart';
import '../../../core/launch.dart';
import '../../../data/models/order.dart';
import '../../../data/repositories/artist_repository.dart';
import '../providers/artist_providers.dart';
import '../screens/coa_nfc_screen.dart';
import 'artist_widgets.dart';

/// Port of the courier side of `orders-table.tsx` and `order-fulfilment.tsx`
/// (BH-12): Confirm a paid order, Ready to ship a confirmed one, which books
/// the courier, then the booking. The API decides what is allowed; its
/// refusals are shown as they come.

const _maxPhotos = 8;

const _stageLabels = {
  'pickup': 'Awaiting pickup',
  'in_transit': 'In transit',
  'out_for_delivery': 'Out for delivery',
  'delivered': 'Delivered',
};

String _errorText(Object error) =>
    error.toString().replaceFirst('Exception: ', '');

class OrderFulfilment extends ConsumerStatefulWidget {
  const OrderFulfilment({super.key, required this.entry});

  final ArtistOrder entry;

  @override
  ConsumerState<OrderFulfilment> createState() => _OrderFulfilmentState();
}

class _OrderFulfilmentState extends ConsumerState<OrderFulfilment> {
  bool _confirming = false;

  Future<void> _confirm() async {
    final messenger = ScaffoldMessenger.of(context);
    final repository = ref.read(artistRepositoryProvider);
    final container = ProviderScope.containerOf(context, listen: false);
    setState(() => _confirming = true);
    try {
      await repository.confirmOrder(widget.entry.order.id);
    } on Exception catch (error) {
      messenger.showSnackBar(SnackBar(content: Text(_errorText(error))));
    }
    container.invalidate(artistOrdersProvider);
    if (mounted) setState(() => _confirming = false);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final entry = widget.entry;
    final order = entry.order;
    final stage = entry.courierStage;
    final waiting =
        entry.courierPending ||
        (order.status == OrderStatus.packed && stage == null);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (entry.bookingFailed)
          Text(
            'Booking failed: GalleryZone is on it',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.error,
            ),
          )
        else if (waiting)
          Text('Courier not assigned yet', style: theme.textTheme.bodySmall)
        else if (stage != null) ...[
          PortalDetailRow(
            label: 'Shipment',
            value: _stageLabels[stage] ?? stage,
          ),
          if (entry.carrier != null)
            PortalDetailRow(label: 'Courier', value: entry.carrier!),
          if (entry.trackingId != null)
            PortalDetailRow(label: 'AWB', value: entry.trackingId!),
          if (entry.pickupDate != null && stage == 'pickup')
            PortalDetailRow(
              label: 'Pickup',
              value: formatShortDate(entry.pickupDate!),
            ),
          if (entry.expectedDate != null && stage != 'delivered')
            PortalDetailRow(
              label: 'Expected',
              value: formatShortDate(entry.expectedDate!),
            ),
          if (entry.labelUrl != null)
            OutlinedButton.icon(
              onPressed: () => openExternal(context, entry.labelUrl!),
              icon: const Icon(LucideIcons.printer, size: 16),
              label: const Text('Print label'),
            ),
        ],
        if (order.status == OrderStatus.paid)
          FilledButton(
            onPressed: _confirming ? null : _confirm,
            child: Text(_confirming ? 'Confirming…' : 'Confirm'),
          ),
        if (order.status == OrderStatus.confirmed)
          FilledButton(
            onPressed: () => showModalBottomSheet<void>(
              context: context,
              isScrollControlled: true,
              useSafeArea: true,
              showDragHandle: true,
              builder: (_) => _ReadyToShipSheet(
                orderId: order.id,
                artworkId: order.artworkId,
              ),
            ),
            child: const Text('Ready to ship'),
          ),
      ],
    );
  }
}

class _ReadyToShipSheet extends ConsumerStatefulWidget {
  const _ReadyToShipSheet({required this.orderId, required this.artworkId});

  final String orderId;
  final String artworkId;

  @override
  ConsumerState<_ReadyToShipSheet> createState() => _ReadyToShipSheetState();
}

class _ReadyToShipSheetState extends ConsumerState<_ReadyToShipSheet> {
  final _form = GlobalKey<FormState>();
  final _weight = TextEditingController();
  final _length = TextEditingController();
  final _breadth = TextEditingController();
  final _height = TextEditingController();
  final _photos = <String>[];
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    for (final controller in [_weight, _length, _breadth, _height]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _addPhotos(ImageSource source) async {
    final room = _maxPhotos - _photos.length;
    if (room <= 0) return;
    try {
      final picker = ref.read(imagePickerProvider);
      final picked = source == ImageSource.gallery && room >= 2
          ? await picker.pickMultiImage(
              maxWidth: 2000,
              imageQuality: 85,
              limit: room,
            )
          : [
              ?await picker.pickImage(
                source: source,
                maxWidth: 2000,
                imageQuality: 85,
              ),
            ];
      if (!mounted) return;
      setState(
        () => _photos.addAll(picked.take(room).map((file) => file.path)),
      );
    } on Exception {
      // A denied camera or photos permission lands here.
      if (!mounted) return;
      setState(
        () => _error =
            "Couldn't open the camera or photos. Check the app's permissions.",
      );
    }
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    if (_photos.isEmpty) {
      setState(() => _error = 'Add a photo of the packed parcel.');
      return;
    }
    final repository = ref.read(artistRepositoryProvider);
    final container = ProviderScope.containerOf(context, listen: false);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final booked = await repository.readyToShip(
        widget.orderId,
        ParcelInput(
          weightKg: double.parse(_weight.text.trim()),
          lengthCm: double.parse(_length.text.trim()),
          breadthCm: double.parse(_breadth.text.trim()),
          heightCm: double.parse(_height.text.trim()),
          photoPaths: List.of(_photos),
        ),
      );
      container.invalidate(artistOrdersProvider);
      if (mounted) navigator.pop();
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            booked
                ? 'The courier is booked. Print the label and stick it on the parcel.'
                : 'Marked ready to ship. Courier not assigned yet.',
          ),
        ),
      );
    } on Exception catch (error) {
      // A timeout can leave the order already packed, so read it again.
      container.invalidate(artistOrdersProvider);
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = _errorText(error);
      });
    }
  }

  Widget _number(String label, TextEditingController controller, double max) =>
      Expanded(
        child: TextFormField(
          controller: controller,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: label),
          validator: (value) {
            final number = double.tryParse((value ?? '').trim());
            if (number == null || number <= 0) return 'Enter a number';
            return number > max ? 'At most ${max.toInt()}' : null;
          },
        ),
      );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final artwork = ref
        .watch(artistArtworksProvider)
        .value
        ?.where((entry) => entry.artwork.id == widget.artworkId)
        .firstOrNull
        ?.artwork;

    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        16,
        0,
        16,
        16 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Form(
        key: _form,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Ready to ship', style: theme.textTheme.titleMedium),
            const SizedBox(height: 8),
            if (artwork?.nfcLockedAt != null)
              Text('NFC tag: locked.', style: theme.textTheme.bodySmall)
            else if (artwork != null)
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'NFC tag: not locked yet.',
                      style: theme.textTheme.bodySmall,
                    ),
                  ),
                  TextButton(
                    onPressed: () {
                      final router = GoRouter.of(context);
                      Navigator.of(context).pop();
                      router.push(CoaNfcScreen.path);
                    },
                    child: const Text('Lock the tag'),
                  ),
                ],
              ),
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _number('Weight (kg)', _weight, 100),
                const SizedBox(width: 12),
                _number('Length (cm)', _length, 300),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _number('Breadth (cm)', _breadth, 300),
                const SizedBox(width: 12),
                _number('Height (cm)', _height, 300),
              ],
            ),
            const SizedBox(height: 16),
            Text(
              'Photos of the packed parcel: ${_photos.length} of $_maxPhotos',
              style: theme.textTheme.bodyMedium,
            ),
            Wrap(
              spacing: 8,
              children: [
                for (var i = 0; i < _photos.length; i++)
                  InputChip(
                    label: Text('Photo ${i + 1}'),
                    onDeleted: _sending
                        ? null
                        : () => setState(() => _photos.removeAt(i)),
                  ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _sending
                        ? null
                        : () => _addPhotos(ImageSource.camera),
                    icon: const Icon(LucideIcons.camera, size: 16),
                    label: const Text('Camera'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _sending
                        ? null
                        : () => _addPhotos(ImageSource.gallery),
                    icon: const Icon(LucideIcons.images, size: 16),
                    label: const Text('Gallery'),
                  ),
                ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.error,
                ),
              ),
            ],
            const SizedBox(height: 12),
            FilledButton(
              onPressed: _sending ? null : _submit,
              child: Text(
                _sending ? 'Booking the courier…' : 'Book the courier',
              ),
            ),
          ],
        ),
      ),
    );
  }
}
