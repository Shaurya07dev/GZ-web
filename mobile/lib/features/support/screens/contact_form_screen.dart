import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/adaptive.dart';
import '../../auth/providers/auth_providers.dart';
import '../../../data/models/auth.dart';
import '../providers/support_providers.dart';

/// The website's `/contact` form, with the same fields and values.
class ContactFormScreen extends ConsumerStatefulWidget {
  const ContactFormScreen({super.key});

  @override
  ConsumerState<ContactFormScreen> createState() => _ContactFormScreenState();
}

class _ContactFormScreenState extends ConsumerState<ContactFormScreen> {
  static const _types = {
    'general': 'General question',
    'support': 'Support',
    'advertisement': 'Advertisement',
    'collaboration': 'Collaboration',
  };
  static const _roles = {
    'artist': 'Artist',
    'aggregator': 'Aggregator',
    'collector': 'Collector',
  };
  static final _emailShape = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _message = TextEditingController();
  String _type = 'support';
  late String _role = switch (ref.read(sessionProvider)) {
    Role.artist => 'artist',
    Role.aggregator => 'aggregator',
    _ => 'collector',
  };
  bool _isSending = false;
  bool _sent = false;

  @override
  void initState() {
    super.initState();
    // Fill in who is signed in, without overwriting anything already typed.
    ref.listenManual(accountProvider, (_, next) {
      final user = next.value;
      if (user == null) return;
      if (_name.text.isEmpty) _name.text = user.name;
      if (_email.text.isEmpty) _email.text = user.email;
    }, fireImmediately: true);
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _isSending = true);
    try {
      await ref
          .read(supportRepositoryProvider)
          .submitEnquiry(
            type: _type,
            name: _name.text,
            email: _email.text,
            senderRole: _role,
            message: _message.text,
          );
      if (mounted) setState(() => _sent = true);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(authErrorMessage(error))));
    } finally {
      if (mounted) setState(() => _isSending = false);
    }
  }

  Widget _picker(
    String label,
    String value,
    Map<String, String> options,
    ValueChanged<String> onChanged,
  ) => DropdownButtonFormField<String>(
    initialValue: value,
    isExpanded: true,
    decoration: InputDecoration(labelText: label),
    items: [
      for (final option in options.entries)
        DropdownMenuItem(value: option.key, child: Text(option.value)),
    ],
    onChanged: (next) => onChanged(next!),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Get in touch')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        child: ContentWidth(
          child: _sent
              ? Column(
                  children: [
                    Text('Message sent', style: theme.textTheme.titleLarge),
                    const SizedBox(height: 8),
                    const Text('We typically reply within 1 business day.'),
                    const SizedBox(height: 20),
                    FilledButton(
                      onPressed: () => Navigator.of(context).pop(),
                      child: const Text('Done'),
                    ),
                  ],
                )
              : Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _picker(
                        'What is this about?',
                        _type,
                        _types,
                        (value) => _type = value,
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        controller: _name,
                        maxLength: 80,
                        textCapitalization: TextCapitalization.words,
                        validator: (value) => (value ?? '').trim().isEmpty
                            ? 'Enter your name'
                            : null,
                        decoration: const InputDecoration(
                          labelText: 'Full name',
                          counterText: '',
                        ),
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        controller: _email,
                        maxLength: 160,
                        keyboardType: TextInputType.emailAddress,
                        validator: (value) =>
                            _emailShape.hasMatch((value ?? '').trim())
                            ? null
                            : 'Enter a valid email address',
                        decoration: const InputDecoration(
                          labelText: 'Email address',
                          counterText: '',
                        ),
                      ),
                      const SizedBox(height: 14),
                      _picker(
                        'I am a…',
                        _role,
                        _roles,
                        (value) => _role = value,
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        controller: _message,
                        minLines: 4,
                        maxLines: 8,
                        maxLength: 2000,
                        validator: (value) => (value ?? '').trim().isEmpty
                            ? 'Enter a message'
                            : null,
                        decoration: const InputDecoration(labelText: 'Message'),
                      ),
                      const SizedBox(height: 16),
                      SizedBox(
                        height: 46,
                        child: FilledButton(
                          onPressed: _isSending ? null : _submit,
                          child: Text(_isSending ? 'Sending…' : 'Send message'),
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
