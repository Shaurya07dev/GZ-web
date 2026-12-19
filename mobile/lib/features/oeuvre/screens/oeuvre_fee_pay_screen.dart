import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/payments/payment_gateway.dart';
import '../../../data/models/oeuvre.dart';
import '../../checkout/providers/checkout_providers.dart';
import '../providers/oeuvre_providers.dart';

/// One-time registration fee for an Oeuvre artwork. Server creates the
/// Razorpay order (idempotent — reuses the existing order id if the piece
/// already has one awaiting capture), the app opens the native sheet via
/// the shared PaymentGateway, and the signed result goes back to
/// /fee/verify where the server re-reads the gateway to confirm the
/// capture before marking the piece fee-paid.
class OeuvreFeePayScreen extends ConsumerStatefulWidget {
  const OeuvreFeePayScreen({super.key, required this.artworkId});

  static const String path = '/oeuvre/:artworkId/fee';

  final String artworkId;

  @override
  ConsumerState<OeuvreFeePayScreen> createState() =>
      _OeuvreFeePayScreenState();
}

class _OeuvreFeePayScreenState extends ConsumerState<OeuvreFeePayScreen> {
  OeuvreFeeIntent? _intent;
  String? _error;
  bool _loading = true;
  bool _paying = false;

  @override
  void initState() {
    super.initState();
    _loadIntent();
  }

  Future<void> _loadIntent() async {
    try {
      final intent = await ref
          .read(oeuvreRepositoryProvider)
          .createFeeIntent(widget.artworkId);
      if (!mounted) return;
      setState(() {
        _intent = intent;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = _errorMessage(error);
        _loading = false;
      });
    }
  }

  Future<void> _pay() async {
    final intent = _intent;
    if (intent == null) return;
    setState(() => _paying = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final gateway = ref.read(paymentGatewayProvider);
      final result = await gateway.pay(GatewaySession(
        keyId: intent.keyId,
        gatewayOrderId: intent.orderId,
        amountPaise: intent.amountPaise,
        currency: intent.currency == OeuvreFeeCurrency.usd ? 'USD' : 'INR',
        name: 'GalleryZone Oeuvre',
        description: intent.description,
        prefillName: intent.prefillName ?? '',
        prefillEmail: intent.prefillEmail ?? '',
        prefillContact: intent.prefillContact ?? '',
      ));
      await ref.read(oeuvreRepositoryProvider).verifyFee(
            widget.artworkId,
            razorpayOrderId: result.orderId,
            razorpayPaymentId: result.paymentId,
            razorpaySignature: result.signature,
          );
      ref.invalidate(oeuvreArtworkProvider(widget.artworkId));
      ref.invalidate(oeuvreArtworksProvider);
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Fee received. You can submit the piece for review now.')),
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
      appBar: AppBar(title: const Text('Registration fee')),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Padding(
        padding: const EdgeInsets.all(32),
        child: Center(child: Text(_error!, textAlign: TextAlign.center)),
      );
    }
    final intent = _intent!;
    final theme = Theme.of(context);
    final rupees = intent.currency == OeuvreFeeCurrency.inr
        ? '₹${(intent.amountPaise / 100).toStringAsFixed(2)}'
        : '\$${(intent.amountPaise / 100).toStringAsFixed(2)}';
    return Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: theme.colorScheme.primary.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: theme.colorScheme.primary.withValues(alpha: 0.3),
              ),
            ),
            child: Column(
              children: [
                Icon(LucideIcons.gem, size: 40, color: theme.colorScheme.primary),
                const SizedBox(height: 10),
                Text('One-time registration fee', style: theme.textTheme.titleSmall),
                const SizedBox(height: 4),
                Text(rupees, style: theme.textTheme.displaySmall),
                const SizedBox(height: 4),
                Text(
                  intent.description,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.tertiary,
                  ),
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),
          Text(
            'Covers the admin review and the passport/NFC infrastructure for this artwork. Nothing else is charged for this piece — royalties are collected on resale transfers only.',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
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
            label: Text(_paying ? 'Opening Razorpay…' : 'Pay $rupees'),
          ),
        ],
      ),
    );
  }
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Could not open the payment sheet. Try again in a moment.';
}
