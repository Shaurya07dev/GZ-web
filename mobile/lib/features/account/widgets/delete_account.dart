import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/theme/app_theme.dart';
import '../../../data/models/auth.dart';
import '../../auth/providers/auth_providers.dart';

/// Account deletion, shared by all three portals.
///
/// Google Play requires an app that creates accounts to offer deletion from
/// inside the app, not only on a website, so this is a submission
/// requirement rather than a nicety. It is one flow in one file because the
/// three portals delete exactly the same thing.
///
/// Deletion is a request an admin approves, so the sheet shows where the
/// request stands and lets a pending one be cancelled. The wording follows the
/// website's delete-account card. Filing takes a reason and a confirm dialog,
/// but not a typed-out confirmation.
class DeleteAccountTile extends StatelessWidget {
  const DeleteAccountTile({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(
        LucideIcons.trash2,
        size: 20,
        color: theme.colorScheme.error,
      ),
      title: Text(
        'Delete account',
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.error,
        ),
      ),
      subtitle: Text(
        'Request deletion, or check your request',
        style: theme.textTheme.labelSmall,
      ),
      onTap: () => showDeleteAccountSheet(context),
    );
  }
}

Future<void> showDeleteAccountSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (context) => const _DeleteAccountSheet(),
  );
}

/// Autodispose: the status is read again each time the sheet opens.
final _deletionStatusProvider =
    FutureProvider.autoDispose<AccountDeletionStatus>(
      (ref) => ref.watch(authRepositoryProvider).getAccountDeletionStatus(),
    );

class _DeleteAccountSheet extends ConsumerStatefulWidget {
  const _DeleteAccountSheet();

  @override
  ConsumerState<_DeleteAccountSheet> createState() =>
      _DeleteAccountSheetState();
}

class _DeleteAccountSheetState extends ConsumerState<_DeleteAccountSheet> {
  final _reason = TextEditingController();
  bool _working = false;
  bool _justSent = false;
  // Shown in the sheet: a snackbar would sit hidden behind it.
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action, {required bool sent}) async {
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      await action();
      ref.invalidate(_deletionStatusProvider);
      await ref.read(_deletionStatusProvider.future);
      if (mounted) setState(() => _justSent = sent);
    } catch (error) {
      if (mounted) setState(() => _error = authErrorMessage(error));
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _submit() async {
    final reason = _reason.text.trim();
    // The website's rule; the API itself only refuses an empty reason.
    if (reason.length < 5) {
      setState(() => _error = 'Tell us why in a line or two');
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete my account'),
        content: const Text(
          'An admin will review this request. Once approved, your name, email and '
          "phone are scrubbed and you won't be able to sign in again.",
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Keep my account'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Theme.of(context).colorScheme.error,
              foregroundColor: Theme.of(context).colorScheme.onError,
            ),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Send deletion request'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _run(
      () => ref.read(authRepositoryProvider).requestAccountDeletion(reason),
      sent: true,
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final status = ref.watch(_deletionStatusProvider);
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        20,
        0,
        20,
        24 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Delete my account', style: theme.textTheme.titleLarge),
          const SizedBox(height: 6),
          Text(
            'Permanently remove your account. Your transaction records are retained for 8 years as '
            'required by Indian tax and consumer-protection law, but personal details (name, email, '
            'phone) are scrubbed.',
            style: theme.textTheme.bodySmall?.copyWith(height: 1.5),
          ),
          const SizedBox(height: 16),
          ...status.when(
            loading: () => const [
              Center(child: CircularProgressIndicator()),
              SizedBox(height: 8),
              Text('Checking status…', textAlign: TextAlign.center),
            ],
            error: (error, _) => [
              Text(authErrorMessage(error), style: theme.textTheme.bodySmall),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => ref.invalidate(_deletionStatusProvider),
                child: const Text('Retry'),
              ),
            ],
            data: (value) => switch (value) {
              AccountDeletionStatus.pending => _pending(theme),
              AccountDeletionStatus.approved => const [
                Text('Your account has already been deleted.'),
              ],
              AccountDeletionStatus.none ||
              AccountDeletionStatus.rejected => _form(theme),
            },
          ),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(
              _error!,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          ],
          const SizedBox(height: 8),
          TextButton(
            onPressed: _working ? null : () => Navigator.of(context).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  List<Widget> _pending(ThemeData theme) => [
    if (_justSent) ...[
      Text('Request received', style: theme.textTheme.titleMedium),
      const SizedBox(height: 4),
    ],
    const Text('Your request is pending admin review.'),
    const SizedBox(height: 4),
    Text(
      "You'll receive an email as soon as the account is removed. You can cancel it until then.",
      style: theme.textTheme.bodySmall,
    ),
    const SizedBox(height: 14),
    OutlinedButton(
      onPressed: _working
          ? null
          : () => _run(
              ref.read(authRepositoryProvider).cancelAccountDeletion,
              sent: false,
            ),
      child: Text(_working ? 'Cancelling…' : 'Cancel request'),
    ),
  ];

  List<Widget> _form(ThemeData theme) => [
    const Text('This cannot be undone once an admin approves the request.'),
    const SizedBox(height: 12),
    TextField(
      controller: _reason,
      enabled: !_working,
      minLines: 2,
      maxLines: 4,
      maxLength: 1000,
      decoration: const InputDecoration(
        labelText: 'Why are you leaving?',
        hintText: 'Help us improve — a line or two is enough.',
      ),
    ),
    const SizedBox(height: 8),
    Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: theme.colorScheme.error.withValues(alpha: 0.07),
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(
          color: theme.colorScheme.error.withValues(alpha: 0.3),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            LucideIcons.triangleAlert,
            size: 15,
            color: theme.colorScheme.error,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              'If a refund or payout is still pending, contact Support before deleting so GalleryZone can '
              'reconcile it to the original payment method or verified bank account.',
              style: theme.textTheme.labelSmall?.copyWith(height: 1.45),
            ),
          ),
        ],
      ),
    ),
    const SizedBox(height: 16),
    SizedBox(
      height: 44,
      child: FilledButton.icon(
        style: FilledButton.styleFrom(
          backgroundColor: theme.colorScheme.error,
          foregroundColor: theme.colorScheme.onError,
        ),
        onPressed: _working ? null : _submit,
        icon: const Icon(LucideIcons.trash2, size: 16),
        label: Text(_working ? 'Submitting…' : 'Request deletion'),
      ),
    ),
  ];
}
