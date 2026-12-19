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
  bool _submitting = false;

  @override
  void dispose() {
    _email.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final phone = _phone.text.trim();
      await ref.read(oeuvreRepositoryProvider).initiateTransfer(
            artworkId: widget.artworkId,
            toEmail: _email.text,
            toPhone: phone.isEmpty ? null : phone,
          );
      ref.invalidate(oeuvreTransfersProvider);
      ref.invalidate(oeuvreArtworkProvider(widget.artworkId));
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Transfer invite sent')),
      );
      router.pop();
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
                label: const Text('Send transfer invite'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Could not send the invite. Try again in a moment.';
}
