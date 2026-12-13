import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/adaptive.dart';
import '../../../core/config.dart';
import '../../auth/providers/auth_providers.dart';
import '../providers/support_providers.dart';

/// The website's "Report an issue" form. The app version and platform travel
/// in `userAgent`, the field the website fills with the browser's.
class BugReportScreen extends ConsumerStatefulWidget {
  const BugReportScreen({super.key});

  static String get userAgent =>
      'GalleryZone app ${AppConfig.appVersion} '
      '(${kIsWeb ? 'web' : defaultTargetPlatform.name})';

  @override
  ConsumerState<BugReportScreen> createState() => _BugReportScreenState();
}

class _BugReportScreenState extends ConsumerState<BugReportScreen> {
  static const _categories = {
    'payment': 'Payment / Refund',
    'shipping': 'Shipping / Delivery',
    'nfc': 'NFC tag / Lock',
    'coa': 'Certificate / Display card',
    'onboarding': 'Signup / Login',
    'profile': 'Profile / KYC / Verification',
    'listing': 'Artwork listing / Upload',
    'other': 'Something else',
  };

  final _formKey = GlobalKey<FormState>();
  final _description = TextEditingController();
  final _steps = TextEditingController();
  String? _category;
  bool _isSending = false;

  @override
  void dispose() {
    _description.dispose();
    _steps.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _isSending = true);
    final steps = _steps.text.trim();
    try {
      await ref
          .read(supportRepositoryProvider)
          .submitBugReport(
            category: _category!,
            // The two length limits keep this within the API's 2000.
            description: steps.isEmpty
                ? _description.text.trim()
                : '${_description.text.trim()}\n\nSteps to reproduce:\n$steps',
            userAgent: BugReportScreen.userAgent,
          );
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Report sent. Thank you.')));
      Navigator.of(context).pop();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(authErrorMessage(error))));
      setState(() => _isSending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Report a bug')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        child: ContentWidth(
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: _category,
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: "What's it about?",
                  ),
                  items: [
                    for (final option in _categories.entries)
                      DropdownMenuItem(
                        value: option.key,
                        child: Text(option.value),
                      ),
                  ],
                  validator: (value) =>
                      value == null ? 'Pick a category' : null,
                  onChanged: (value) => _category = value,
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _description,
                  minLines: 3,
                  maxLines: 6,
                  maxLength: 1400,
                  validator: (value) => (value ?? '').trim().isEmpty
                      ? 'Describe what went wrong'
                      : null,
                  decoration: const InputDecoration(
                    labelText: 'What went wrong?',
                  ),
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _steps,
                  minLines: 2,
                  maxLines: 5,
                  maxLength: 500,
                  decoration: const InputDecoration(
                    labelText: 'Steps to reproduce (optional)',
                  ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  height: 46,
                  child: FilledButton(
                    onPressed: _isSending ? null : _submit,
                    child: Text(_isSending ? 'Sending…' : 'Send report'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
