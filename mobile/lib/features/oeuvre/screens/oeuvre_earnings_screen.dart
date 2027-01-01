import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';

/// Oeuvre resale-royalty earnings — read-only view. The artist sees
/// what's owed + bank details + past payouts. GalleryZone transfers
/// the money directly within 7 days of each transaction; no self-serve
/// request form anymore.
///
/// Simplified 1 Jan 2027 per owner directive: "Remove minimum
/// withdrawal as we don't have any wallet system — all money will be
/// in our bank accounts only, whenever a transaction happens within 7
/// days it's duty of GalleryZone to pay them." Matches the parallel
/// simplification of the .in artist wallet (web task #345).
class OeuvreEarningsScreen extends ConsumerWidget {
  const OeuvreEarningsScreen({super.key});

  static const String path = '/oeuvre/earnings';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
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
          data: (data) => _body(context, data),
        ),
      ),
    );
  }

  Widget _body(BuildContext context, OeuvreEarnings data) {
    final theme = Theme.of(context);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: theme.colorScheme.primary.withValues(alpha: 0.08),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: theme.colorScheme.primary.withValues(alpha: 0.3),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Owed to you',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                _formatInr(data.balancePaise),
                style: theme.textTheme.displaySmall,
              ),
              const SizedBox(height: 8),
              Text(
                'GalleryZone transfers this to your bank within 7 days of '
                'each transaction. No minimum — whatever you\'re owed gets '
                'paid.',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.tertiary,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (!data.bankAccountOnFile && data.balancePaise > 0) ...[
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
                    Icon(
                      LucideIcons.triangleAlert,
                      size: 18,
                      color: theme.colorScheme.error,
                    ),
                    const SizedBox(width: 8),
                    const Text(
                      'Add your bank account',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                const Text(
                  'We need an account number + IFSC on your profile '
                  'before we can send the payout.',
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
                Text(
                  _formatInr(withdrawal.amountPaise),
                  style: theme.textTheme.bodyMedium,
                ),
                Text(
                  '${_formatDate(withdrawal.requestedAt)}'
                  '${withdrawal.processedAt == null ? "" : " · ${withdrawal.status == OeuvreWithdrawalStatus.completed ? "Paid" : "Decided"} ${_formatDate(withdrawal.processedAt!)}"}',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.tertiary,
                  ),
                ),
              ],
            ),
          ),
          Text(
            label,
            style: theme.textTheme.labelSmall?.copyWith(
              color: color,
              fontWeight: FontWeight.w600,
            ),
          ),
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

String _month(int m) => const [
  '',
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
][m];

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
