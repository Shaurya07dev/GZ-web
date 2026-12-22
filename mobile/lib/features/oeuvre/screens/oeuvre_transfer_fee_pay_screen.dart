import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/payments/payment_gateway.dart';
import '../../../core/theme/app_theme.dart';
import '../../../data/models/oeuvre.dart';
import '../../checkout/providers/checkout_providers.dart';
import '../providers/oeuvre_providers.dart';

/// Sender's 5% resale fee for an Oeuvre ownership transfer. Opens
/// Razorpay via the shared PaymentGateway; on capture, the server-side
/// verify re-reads the gateway and writes the OeuvreSettlement ledger
/// row. Only after that can the recipient accept the transfer.
class OeuvreTransferFeePayScreen extends ConsumerStatefulWidget {
  const OeuvreTransferFeePayScreen({super.key, required this.transferId});

  static const String path = '/oeuvre/transfers/:transferId/pay-fee';

  final String transferId;

  @override
  ConsumerState<OeuvreTransferFeePayScreen> createState() =>
      _OeuvreTransferFeePayScreenState();
}

class _OeuvreTransferFeePayScreenState
    extends ConsumerState<OeuvreTransferFeePayScreen> {
  OeuvreTransferFeeIntent? _intent;
  OeuvreTransfer? _transfer;
  String? _loadError;
  bool _loading = true;
  bool _paying = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final repo = ref.read(oeuvreRepositoryProvider);
      final rows = await repo.myTransfers();
      final match = rows.where((t) => t.id == widget.transferId).toList();
      if (match.isEmpty) {
        if (!mounted) return;
        setState(() {
          _loadError = 'This transfer is not visible on your account.';
          _loading = false;
        });
        return;
      }
      final transfer = match.first;
      if (transfer.feeStatus == OeuvreTransferFeeStatus.paid) {
        if (!mounted) return;
        setState(() {
          _transfer = transfer;
          _loading = false;
        });
        return;
      }
      final intent = await repo.createTransferFeeIntent(widget.transferId);
      if (!mounted) return;
      setState(() {
        _transfer = transfer;
        _intent = intent;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loadError = _errorMessage(error);
        _loading = false;
      });
    }
  }

  Future<void> _pay() async {
    final intent = _intent;
    final transfer = _transfer;
    if (intent == null || transfer == null) return;
    setState(() => _paying = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final gateway = ref.read(paymentGatewayProvider);
      final result = await gateway.pay(GatewaySession(
        keyId: intent.razorpayKeyId,
        gatewayOrderId: intent.razorpayOrderId,
        amountPaise: intent.amountPaise,
        currency: 'INR',
        name: 'GalleryZone Oeuvre',
        description: 'Oeuvre transfer fee — ${transfer.artworkTitle}',
      ));
      await ref.read(oeuvreRepositoryProvider).verifyTransferFee(
            widget.transferId,
            razorpayOrderId: result.orderId,
            razorpayPaymentId: result.paymentId,
            razorpaySignature: result.signature,
          );
      ref.invalidate(oeuvreTransfersProvider);
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Fee paid. The recipient can accept now.')),
      );
      router.pop();
    } on PaymentDismissedException {
      if (!mounted) return;
      setState(() => _paying = false);
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(_errorMessage(error))));
      setState(() => _paying = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Transfer fee')),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_loadError != null) {
      return Padding(
        padding: const EdgeInsets.all(32),
        child: Center(child: Text(_loadError!, textAlign: TextAlign.center)),
      );
    }
    final transfer = _transfer!;
    final theme = Theme.of(context);
    if (transfer.feeStatus == OeuvreTransferFeeStatus.paid) {
      return Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(LucideIcons.badgeCheck,
                size: 48, color: AppColors.success(theme.brightness)),
            const SizedBox(height: 12),
            const Text('Fee already paid — the recipient can accept now.',
                textAlign: TextAlign.center),
          ],
        ),
      );
    }
    final intent = _intent!;
    return Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Pay the 5% transfer fee', style: theme.textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
            'Transferring "${transfer.artworkTitle}"',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
            ),
          ),
          const SizedBox(height: 20),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: theme.colorScheme.surfaceContainerLowest,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: theme.colorScheme.outlineVariant),
            ),
            child: Column(
              children: [
                _row(theme, 'Transfer price', intent.givingPricePaise, muted: true),
                const SizedBox(height: 4),
                _row(theme, 'You pay (5%)', intent.amountPaise, bold: true),
                const SizedBox(height: 8),
                Divider(color: theme.colorScheme.outlineVariant),
                const SizedBox(height: 4),
                _row(theme, 'Artist royalty (2%)', intent.artistRoyaltyPaise, muted: true),
                _row(theme, 'Platform (3%)', intent.platformFeePaise, muted: true),
              ],
            ),
          ),
          const Spacer(),
          FilledButton.icon(
            onPressed: _paying ? null : _pay,
            icon: _paying
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(LucideIcons.creditCard, size: 18),
            label: Text(_paying
                ? 'Opening Razorpay…'
                : 'Pay ${intent.displayAmount.isEmpty ? _formatInr(intent.amountPaise) : intent.displayAmount}'),
          ),
          const SizedBox(height: 8),
          Text(
            'The recipient will be notified to accept the moment Razorpay confirms the capture.',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }

  Widget _row(ThemeData theme, String label, int paise, {bool bold = false, bool muted = false}) {
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: muted ? theme.colorScheme.tertiary : null,
              fontWeight: bold ? FontWeight.w600 : null,
            ),
          ),
        ),
        Text(
          _formatInr(paise),
          style: theme.textTheme.bodyMedium?.copyWith(
            color: muted ? theme.colorScheme.tertiary : null,
            fontWeight: bold ? FontWeight.w600 : null,
          ),
        ),
      ],
    );
  }
}

String _formatInr(int paise) {
  return '₹${(paise / 100).toStringAsFixed(2)}';
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Could not open the payment sheet. Try again in a moment.';
}
