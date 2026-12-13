import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../screens/bug_report_screen.dart';
import '../screens/contact_form_screen.dart';

/// The two forms, offered on each portal's Support screen.
class SupportActions extends StatelessWidget {
  const SupportActions({super.key});

  void _open(BuildContext context, Widget screen) =>
      Navigator.of(context)
          .push(MaterialPageRoute<void>(builder: (_) => screen));

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 12,
      runSpacing: 8,
      children: [
        OutlinedButton.icon(
          onPressed: () => _open(context, const ContactFormScreen()),
          icon: const Icon(LucideIcons.send, size: 16),
          label: const Text('Send us a message'),
        ),
        OutlinedButton.icon(
          onPressed: () => _open(context, const BugReportScreen()),
          icon: const Icon(LucideIcons.bug, size: 16),
          label: const Text('Report a bug'),
        ),
      ],
    );
  }
}
