import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';

/// Oeuvre user's profile — name, phone, and the bank account the 2%
/// resale royalty pays out to. Backed by /v1/me/profile (shared with
/// .in), so the fields map 1:1 to what the .art web profile page edits.
class OeuvreProfileScreen extends ConsumerStatefulWidget {
  const OeuvreProfileScreen({super.key});

  static const String path = '/oeuvre/profile';

  @override
  ConsumerState<OeuvreProfileScreen> createState() =>
      _OeuvreProfileScreenState();
}

class _OeuvreProfileScreenState extends ConsumerState<OeuvreProfileScreen> {
  final _formKey = GlobalKey<FormState>();
  final _fullName = TextEditingController();
  final _phone = TextEditingController();
  final _bankAccountNumber = TextEditingController();
  final _bankConfirm = TextEditingController();
  final _ifsc = TextEditingController();
  final _bankHolderName = TextEditingController();
  bool _editingBank = false;
  bool _submitting = false;
  bool _hydrated = false;

  @override
  void dispose() {
    _fullName.dispose();
    _phone.dispose();
    _bankAccountNumber.dispose();
    _bankConfirm.dispose();
    _ifsc.dispose();
    _bankHolderName.dispose();
    super.dispose();
  }

  void _hydrate(OeuvreProfile profile) {
    if (_hydrated) return;
    _hydrated = true;
    _fullName.text = profile.fullName ?? '';
    _phone.text = profile.phone ?? '';
    _ifsc.text = profile.ifsc ?? '';
    _bankHolderName.text = profile.bankHolderName ?? '';
    // Account number is never sent back in full; the field stays blank
    // and the masked value renders alongside it as a read-only pill.
  }

  Future<void> _save(OeuvreProfile current) async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final patch = <String, dynamic>{};
      if (_fullName.text.trim() != (current.fullName ?? '')) {
        patch['fullName'] = _fullName.text.trim();
      }
      if (_phone.text.trim() != (current.phone ?? '')) {
        patch['phone'] = _phone.text.trim();
      }
      if (_editingBank) {
        patch['bankAccountNumber'] = _bankAccountNumber.text.trim();
        patch['ifsc'] = _ifsc.text.trim().toUpperCase();
        patch['bankHolderName'] = _bankHolderName.text.trim();
      }
      if (patch.isEmpty) {
        setState(() => _submitting = false);
        messenger.showSnackBar(const SnackBar(content: Text('Nothing to save')));
        return;
      }
      await ref.read(oeuvreRepositoryProvider).updateProfile(
            fullName: patch['fullName'] as String?,
            phone: patch['phone'] as String?,
            bankAccountNumber: patch['bankAccountNumber'] as String?,
            ifsc: patch['ifsc'] as String?,
            bankHolderName: patch['bankHolderName'] as String?,
          );
      ref.invalidate(oeuvreProfileProvider);
      ref.invalidate(oeuvreEarningsProvider);
      if (!mounted) return;
      messenger.showSnackBar(const SnackBar(content: Text('Profile saved')));
      setState(() {
        _editingBank = false;
        _bankAccountNumber.clear();
        _bankConfirm.clear();
      });
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(_errorMessage(error))));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final profileAsync = ref.watch(oeuvreProfileProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Profile & bank')),
      body: profileAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Text(_errorMessage(error), textAlign: TextAlign.center),
          ),
        ),
        data: (profile) {
          _hydrate(profile);
          return _body(profile);
        },
      ),
    );
  }

  Widget _body(OeuvreProfile profile) {
    final theme = Theme.of(context);
    return SafeArea(
      child: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text('Signed in as', style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                )),
            const SizedBox(height: 2),
            Text(profile.email, style: theme.textTheme.titleMedium),
            const SizedBox(height: 20),
            Text('Your details', style: theme.textTheme.titleSmall),
            const SizedBox(height: 10),
            TextFormField(
              controller: _fullName,
              decoration: const InputDecoration(
                labelText: 'Full name',
                border: OutlineInputBorder(),
              ),
              validator: (value) {
                final v = value?.trim() ?? '';
                if (v.isEmpty) return 'Enter your name';
                return null;
              },
            ),
            const SizedBox(height: 10),
            TextFormField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(
                labelText: 'Phone',
                hintText: '+91…',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 24),
            Text('Bank account', style: theme.textTheme.titleSmall),
            const SizedBox(height: 4),
            Text(
              'Where your 2% artist royalty on resales lands. We never store the full account number — only a masked copy for display.',
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.tertiary,
              ),
            ),
            const SizedBox(height: 12),
            if (profile.hasBankAccount && !_editingBank) ...[
              _BankCard(profile: profile),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () => setState(() => _editingBank = true),
                icon: const Icon(LucideIcons.pencil, size: 16),
                label: const Text('Change bank account'),
              ),
            ] else ...[
              TextFormField(
                controller: _bankHolderName,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(
                  labelText: 'Account holder name',
                  hintText: 'As it appears on the bank account',
                  border: OutlineInputBorder(),
                ),
                validator: (value) =>
                    _editingBank && (value?.trim().isEmpty ?? true)
                        ? 'Enter the account holder name'
                        : null,
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _bankAccountNumber,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: const InputDecoration(
                  labelText: 'Account number',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  if (!_editingBank && !profile.hasBankAccount && (value?.trim().isEmpty ?? true)) {
                    return 'Enter your bank account number';
                  }
                  if (_editingBank) {
                    final v = value?.trim() ?? '';
                    if (v.length < 6) return 'Account number looks too short';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _bankConfirm,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: const InputDecoration(
                  labelText: 'Confirm account number',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  if (_editingBank && (value ?? '') != _bankAccountNumber.text) {
                    return 'Account numbers do not match';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: _ifsc,
                textCapitalization: TextCapitalization.characters,
                decoration: const InputDecoration(
                  labelText: 'IFSC',
                  border: OutlineInputBorder(),
                ),
                validator: (value) {
                  final v = (value ?? '').trim().toUpperCase();
                  if (_editingBank) {
                    if (!RegExp(r'^[A-Z]{4}0[A-Z0-9]{6}$').hasMatch(v)) {
                      return 'IFSC looks invalid (e.g. HDFC0000123)';
                    }
                  }
                  return null;
                },
              ),
              if (_editingBank && profile.hasBankAccount) ...[
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () {
                    setState(() {
                      _editingBank = false;
                      _bankAccountNumber.clear();
                      _bankConfirm.clear();
                      _ifsc.text = profile.ifsc ?? '';
                      _bankHolderName.text = profile.bankHolderName ?? '';
                    });
                  },
                  child: const Text('Keep the account I have on file'),
                ),
              ],
            ],
            const SizedBox(height: 24),
            FilledButton.icon(
              onPressed: _submitting ? null : () => _save(profile),
              icon: _submitting
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(LucideIcons.save, size: 18),
              label: const Text('Save profile'),
            ),
          ],
        ),
      ),
    );
  }
}

class _BankCard extends StatelessWidget {
  const _BankCard({required this.profile});

  final OeuvreProfile profile;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: theme.colorScheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(LucideIcons.landmark,
                  size: 18, color: theme.colorScheme.primary),
              const SizedBox(width: 8),
              Text('Bank on file',
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: theme.colorScheme.primary,
                  )),
            ],
          ),
          const SizedBox(height: 10),
          Text(profile.bankHolderName ?? '—',
              style: theme.textTheme.bodyMedium),
          const SizedBox(height: 2),
          Text(
            '${profile.bankAccountMasked ?? "————"} · IFSC ${profile.ifsc ?? "—"}',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
