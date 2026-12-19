import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';

/// Recipient-side (and sender-side) view of one transfer. Shows the piece
/// being handed over plus the right-for-this-party action buttons:
///
///  - Recipient on a pending transfer: Accept / Reject (reason required
///    for reject).
///  - Sender on a pending transfer: Cancel.
///  - Anyone on a decided transfer: just the outcome, read-only.
///
/// The "which party am I" split is resolved by the server (the transfer
/// won't resolve for people who aren't on either side), so this screen
/// just surfaces whichever actions the pending state allows.
class OeuvreTransferDecideScreen extends ConsumerStatefulWidget {
  const OeuvreTransferDecideScreen({super.key, required this.transferId});

  static const String path = '/oeuvre/transfers/:transferId';

  final String transferId;

  @override
  ConsumerState<OeuvreTransferDecideScreen> createState() =>
      _OeuvreTransferDecideScreenState();
}

class _OeuvreTransferDecideScreenState
    extends ConsumerState<OeuvreTransferDecideScreen> {
  bool _submitting = false;
  OeuvreTransfer? _transfer;
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final rows = await ref.read(oeuvreRepositoryProvider).myTransfers();
      final match = rows.where((t) => t.id == widget.transferId).toList();
      if (!mounted) return;
      setState(() {
        _transfer = match.isEmpty ? null : match.first;
        _loadError =
            match.isEmpty ? 'This transfer is not visible on your account.' : null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() => _loadError = _errorMessage(error));
    }
  }

  Future<void> _act(
    Future<OeuvreTransfer> Function() action, {
    required String successMessage,
  }) async {
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final updated = await action();
      ref.invalidate(oeuvreTransfersProvider);
      if (updated.artworkId.isNotEmpty) {
        ref.invalidate(oeuvreArtworkProvider(updated.artworkId));
      }
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(successMessage)));
      router.pop();
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(SnackBar(content: Text(_errorMessage(error))));
      setState(() => _submitting = false);
    }
  }

  Future<void> _reject() async {
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => _RejectReasonDialog(),
    );
    if (reason == null || reason.trim().isEmpty) return;
    await _act(
      () => ref.read(oeuvreRepositoryProvider).rejectTransfer(
            widget.transferId,
            reason: reason,
          ),
      successMessage: 'Transfer rejected',
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Transfer')),
      body: _buildBody(),
    );
  }

  Widget _buildBody() {
    if (_loadError != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Text(_loadError!, textAlign: TextAlign.center),
        ),
      );
    }
    final transfer = _transfer;
    if (transfer == null) {
      return const Center(child: CircularProgressIndicator());
    }
    final theme = Theme.of(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(transfer.artworkTitle, style: theme.textTheme.headlineSmall),
        const SizedBox(height: 4),
        Text(
          'Transfer • ${oeuvreTransferStatusLabel(transfer.status)}',
          style: theme.textTheme.titleSmall?.copyWith(
            color: theme.colorScheme.tertiary,
          ),
        ),
        const SizedBox(height: 20),
        _TransferParties(transfer: transfer),
        const SizedBox(height: 20),
        if (transfer.reason != null && transfer.reason!.isNotEmpty) ...[
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: theme.colorScheme.errorContainer,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(LucideIcons.triangleAlert, size: 16, color: theme.colorScheme.error),
                const SizedBox(width: 8),
                Expanded(child: Text(transfer.reason!)),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (transfer.status == OeuvreTransferStatus.pending) _actionButtons(transfer),
      ],
    );
  }

  Widget _actionButtons(OeuvreTransfer transfer) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      FilledButton.icon(
        onPressed: _submitting
            ? null
            : () => _act(
                () => ref
                    .read(oeuvreRepositoryProvider)
                    .acceptTransfer(widget.transferId),
                successMessage: 'Transfer accepted — ownership moved',
              ),
        icon: const Icon(LucideIcons.check, size: 18),
        label: const Text('Accept'),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        onPressed: _submitting ? null : _reject,
        icon: const Icon(LucideIcons.x, size: 18),
        label: const Text('Reject with a reason'),
      ),
      const SizedBox(height: 8),
      TextButton.icon(
        onPressed: _submitting
            ? null
            : () => _act(
                () => ref
                    .read(oeuvreRepositoryProvider)
                    .cancelTransfer(widget.transferId),
                successMessage: 'Transfer cancelled',
              ),
        icon: const Icon(LucideIcons.ban, size: 18),
        label: const Text('Cancel (sender only)'),
      ),
    ],
  );
}

class _TransferParties extends StatelessWidget {
  const _TransferParties({required this.transfer});

  final OeuvreTransfer transfer;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final rows = <Widget>[
      _row(theme, 'From', transfer.fromUserId.isEmpty ? '—' : transfer.fromUserId),
      _row(
        theme,
        'To',
        transfer.toContact.email ??
            transfer.toContact.phone ??
            transfer.toUserId ??
            '—',
      ),
      _row(theme, 'Started', _fullDate(transfer.initiatedAt)),
      _row(theme, 'Expires', _fullDate(transfer.expiresAt)),
    ];
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: theme.colorScheme.outlineVariant),
      ),
      child: Column(
        children: [
          for (final (i, row) in rows.indexed) ...[
            if (i > 0) Divider(height: 16, color: theme.colorScheme.outlineVariant),
            row,
          ],
        ],
      ),
    );
  }

  Widget _row(ThemeData theme, String label, String value) => Row(
    children: [
      SizedBox(
        width: 80,
        child: Text(
          label,
          style: theme.textTheme.bodySmall?.copyWith(
            color: theme.colorScheme.tertiary,
          ),
        ),
      ),
      Expanded(child: Text(value, style: theme.textTheme.bodyMedium)),
    ],
  );
}

class _RejectReasonDialog extends StatefulWidget {
  @override
  State<_RejectReasonDialog> createState() => _RejectReasonDialogState();
}

class _RejectReasonDialogState extends State<_RejectReasonDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Reject this transfer'),
    content: TextField(
      controller: _reason,
      autofocus: true,
      maxLines: 3,
      decoration: const InputDecoration(
        hintText: 'Why? (sent to the sender)',
        border: OutlineInputBorder(),
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed: () => Navigator.of(context).pop(_reason.text),
        child: const Text('Reject'),
      ),
    ],
  );
}

String _fullDate(DateTime d) =>
    '${d.day.toString().padLeft(2, '0')} ${_monthAbbrev(d.month)} ${d.year}';

String _monthAbbrev(int m) => const [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
][m];

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'That did not work. Try again in a moment.';
}
