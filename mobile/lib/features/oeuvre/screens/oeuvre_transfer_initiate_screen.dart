import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../providers/oeuvre_providers.dart';

/// Owner starts an ownership hand-over on a specific artwork. The recipient
/// is identified by email (and optional phone). The server finalises the
/// link when the recipient accepts — if the recipient doesn't have a
/// GalleryZone account yet, the transfer stays pending and auto-matches
/// when they sign up with the matching email (backend auth.controller.ts
/// linkPendingOeuvreTransfersToNewUser).
class OeuvreTransferInitiateScreen extends ConsumerStatefulWidget {
  const OeuvreTransferInitiateScreen({super.key, required this.artworkId});

  static const String path = '/oeuvre/:artworkId/transfer';
  final String artworkId;

  @override
  ConsumerState<OeuvreTransferInitiateScreen> createState() =>
      _OeuvreTransferInitiateScreenState();
}

class _OeuvreTransferInitiateScreenState
    extends ConsumerState<OeuvreTransferInitiateScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _price = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _email.dispose();
    _phone.dispose();
    _price.dispose();
    super.dispose();
  }

  int get _givingPricePaise {
    final rupees = double.tryParse(_price.text.trim().replaceAll(',', ''));
    if (rupees == null || rupees <= 0) return 0;
    return (rupees * 100).round();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    if (_givingPricePaise < 1) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter the price this piece is changing hands at')),
      );
      return;
    }
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final phone = _phone.text.trim();
      final transfer = await ref.read(oeuvreRepositoryProvider).initiateTransfer(
            artworkId: widget.artworkId,
            toEmail: _email.text,
            givingPricePaise: _givingPricePaise,
            toPhone: phone.isEmpty ? null : phone,
          );
      ref.invalidate(oeuvreTransfersProvider);
      ref.invalidate(oeuvreArtworkProvider(widget.artworkId));
      if (!mounted) return;
      // Send the sender straight to pay the 5% fee — the recipient can't
      // accept until it's captured, so landing them anywhere else is an
      // extra hop. The dashboard will show the pending transfer anyway.
      router.pushReplacement('/oeuvre/transfers/${transfer.id}/pay-fee');
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(content: Text(_errorMessage(error))),
      );
      setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Hand over ownership')),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: theme.colorScheme.surfaceContainerLowest,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: theme.colorScheme.outlineVariant),
                ),
                child: Row(
                  children: [
                    Icon(LucideIcons.info, size: 20, color: theme.colorScheme.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'The recipient gets an email and a secure link to accept. If they already have a GalleryZone account on this email, ownership moves the moment they accept. Otherwise, the invite waits and links automatically the first time they sign in.',
                        style: theme.textTheme.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              TextFormField(
                controller: _email,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(
                  labelText: 'Recipient email',
                  hintText: 'their@email.com',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  final v = value?.trim() ?? '';
                  if (v.isEmpty) return 'Email is required';
                  if (!v.contains('@') || !v.contains('.')) {
                    return 'Enter a valid email';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _phone,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(
                  labelText: 'Phone (optional)',
                  hintText: '+91…',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _price,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(
                  labelText: 'Transfer price (₹)',
                  hintText: 'e.g. 25000',
                  helperText:
                      'The price this piece is changing hands at. GalleryZone '
                      'collects 5% — 2% back to you as the registered artist, '
                      '3% to the platform. You pay before the recipient can accept.',
                  helperMaxLines: 3,
                  border: OutlineInputBorder(),
                ),
                onChanged: (_) => setState(() {}),
                validator: (value) {
                  final price = _givingPricePaise;
                  if (price < 1) return 'Enter a valid price in rupees';
                  return null;
                },
              ),
              if (_givingPricePaise > 0) ...[
                const SizedBox(height: 12),
                _FeePreview(givingPricePaise: _givingPricePaise),
              ],
              const SizedBox(height: 20),
              FilledButton.icon(
                onPressed: _submitting ? null : _submit,
                icon: _submitting
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(LucideIcons.send, size: 18),
                label: const Text('Continue to fee payment'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _FeePreview extends StatelessWidget {
  const _FeePreview({required this.givingPricePaise});

  final int givingPricePaise;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final fee = (givingPricePaise * 5 / 100).round();
    final artist = (givingPricePaise * 2 / 100).round();
    final platform = fee - artist;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: theme.colorScheme.outlineVariant),
      ),
      child: Column(
        children: [
          _row(theme, 'You pay (5% fee)', fee, bold: true),
          const SizedBox(height: 4),
          _row(theme, 'of which artist royalty (2%)', artist, muted: true),
          _row(theme, 'of which platform (3%)', platform, muted: true),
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
            style: theme.textTheme.bodySmall?.copyWith(
              color: muted ? theme.colorScheme.tertiary : null,
              fontWeight: bold ? FontWeight.w600 : null,
            ),
          ),
        ),
        Text(
          '₹${(paise / 100).toStringAsFixed(2)}',
          style: theme.textTheme.bodySmall?.copyWith(
            color: muted ? theme.colorScheme.tertiary : null,
            fontWeight: bold ? FontWeight.w600 : null,
          ),
        ),
      ],
    );
  }
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Could not send the invite. Try again in a moment.';
}
