import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';

/// Oeuvre resale-royalty earnings. Users accumulate 2% on every resale
/// of a piece they originally registered. Payout is request-then-
/// admin-approve, same shape as the .in artist earnings.
class OeuvreEarningsScreen extends ConsumerStatefulWidget {
  const OeuvreEarningsScreen({super.key});

  static const String path = '/oeuvre/earnings';

  @override
  ConsumerState<OeuvreEarningsScreen> createState() =>
      _OeuvreEarningsScreenState();
}

class _OeuvreEarningsScreenState
    extends ConsumerState<OeuvreEarningsScreen> {
  final _amount = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _request(OeuvreEarnings data) async {
    final rupees = int.tryParse(_amount.text.trim());
    if (rupees == null || rupees <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter an amount in rupees')),
      );
      return;
    }
    final amountPaise = rupees * 100;
    if (amountPaise < data.minWithdrawalPaise) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Minimum payout is ₹${(data.minWithdrawalPaise / 100).toStringAsFixed(0)}',
          ),
        ),
      );
      return;
    }
    if (amountPaise > data.balancePaise) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'That is more than your available balance of ₹${(data.balancePaise / 100).toStringAsFixed(2)}',
          ),
        ),
      );
      return;
    }
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(oeuvreRepositoryProvider).requestPayout(amountPaise);
      ref.invalidate(oeuvreEarningsProvider);
      if (!mounted) return;
      messenger.showSnackBar(const SnackBar(
        content: Text("Payout requested — we'll email you within 2 working days."),
      ));
      _amount.clear();
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(_errorMessage(error))));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final earningsAsync = ref.watch(oeuvreEarningsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Earnings')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(oeuvreEarningsProvider);
          await ref.read(oeuvreEarningsProvider.future);
        },
        child: earningsAsync.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (error, _) => ListView(
            children: [
              Padding(
                padding: const EdgeInsets.all(32),
                child: Center(
                  child: Text(_errorMessage(error), textAlign: TextAlign.center),
                ),
              ),
            ],
          ),
          data: (data) => _body(data),
        ),
      ),
    );
  }

  Widget _body(OeuvreEarnings data) {
    final theme = Theme.of(context);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: theme.colorScheme.primary.withValues(alpha: 0.08),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: theme.colorScheme.primary.withValues(alpha: 0.3),
            ),
          ),
          child: Column(
            children: [
              Text('Available to withdraw',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.tertiary,
                  )),
              const SizedBox(height: 4),
              Text(
                _formatInr(data.balancePaise),
                style: theme.textTheme.displaySmall,
              ),
              const SizedBox(height: 4),
              Text(
                'Minimum payout ${_formatInr(data.minWithdrawalPaise)}',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (!data.bankAccountOnFile) ...[
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: theme.colorScheme.errorContainer,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(LucideIcons.triangleAlert, size: 18, color: theme.colorScheme.error),
                    const SizedBox(width: 8),
                    const Text('Add your bank account first',
                        style: TextStyle(fontWeight: FontWeight.w600)),
                  ],
                ),
                const SizedBox(height: 6),
                const Text(
                  'We need an account number + IFSC on your profile before we can send a payout.',
                ),
                const SizedBox(height: 10),
                FilledButton.icon(
                  onPressed: () => context.push('/oeuvre/profile'),
                  icon: const Icon(LucideIcons.landmark, size: 16),
                  label: const Text('Open profile'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        Text('Request a payout', style: theme.textTheme.titleSmall),
        const SizedBox(height: 10),
        TextField(
          controller: _amount,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          enabled: data.canWithdraw && !_submitting,
          decoration: InputDecoration(
            labelText: 'Amount (₹)',
            hintText: '${(data.minWithdrawalPaise / 100).toStringAsFixed(0)} or more',
            border: const OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 10),
        FilledButton.icon(
          onPressed: _submitting || !data.canWithdraw
              ? null
              : () => _request(data),
          icon: _submitting
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(LucideIcons.send, size: 18),
          label: const Text('Request payout'),
        ),
        if (!data.canWithdraw && data.bankAccountOnFile) ...[
          const SizedBox(height: 6),
          Text(
            data.balancePaise < data.minWithdrawalPaise
                ? 'You need at least ${_formatInr(data.minWithdrawalPaise)} in your balance to request a payout.'
                : 'Payout is unavailable right now.',
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.tertiary,
            ),
          ),
        ],
        const SizedBox(height: 24),
        if (data.withdrawals.isNotEmpty) ...[
          Text('History', style: theme.textTheme.titleSmall),
          const SizedBox(height: 8),
          for (final w in data.withdrawals) _HistoryRow(withdrawal: w),
        ],
      ],
    );
  }
}

class _HistoryRow extends StatelessWidget {
  const _HistoryRow({required this.withdrawal});

  final OeuvreWithdrawal withdrawal;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final (color, label) = switch (withdrawal.status) {
      OeuvreWithdrawalStatus.completed => (
        AppColors.success(theme.brightness),
        'Paid',
      ),
      OeuvreWithdrawalStatus.rejected => (theme.colorScheme.error, 'Rejected'),
      OeuvreWithdrawalStatus.failed => (theme.colorScheme.error, 'Failed'),
      OeuvreWithdrawalStatus.pending => (
        theme.colorScheme.primary,
        'Pending',
      ),
    };
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(
        border: Border(
          bottom: BorderSide(color: theme.colorScheme.outlineVariant),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_formatInr(withdrawal.amountPaise),
                    style: theme.textTheme.bodyMedium),
                Text(
                  'Requested ${_formatDate(withdrawal.requestedAt)}'
                  '${withdrawal.processedAt == null ? "" : " · Decided ${_formatDate(withdrawal.processedAt!)}"}',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.tertiary,
                  ),
                ),
              ],
            ),
          ),
          Text(label,
              style: theme.textTheme.labelSmall?.copyWith(
                color: color,
                fontWeight: FontWeight.w600,
              )),
        ],
      ),
    );
  }
}

String _formatInr(int paise) {
  final r = paise / 100;
  return '₹${r.toStringAsFixed(2)}';
}

String _formatDate(DateTime d) {
  return '${d.day.toString().padLeft(2, '0')} ${_month(d.month)} ${d.year}';
}

String _month(int m) =>
    const ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m];

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
