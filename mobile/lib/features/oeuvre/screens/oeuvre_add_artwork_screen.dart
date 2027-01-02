import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../data/models/oeuvre.dart';
import '../providers/oeuvre_providers.dart';

/// New Oeuvre artwork, or an edit on an existing draft. The form matches
/// the fields the backend's `createOeuvreArtwork` validator expects — the
/// server is the source of truth for what's required at submit time.
///
/// Photo upload lives on the detail screen (post-create). We save the
/// text metadata first so the artwork row exists, then the detail
/// screen's "Add photo" button appends photos to that row.
class OeuvreAddArtworkScreen extends ConsumerStatefulWidget {
  const OeuvreAddArtworkScreen({super.key, this.artworkId});

  static const String path = '/oeuvre/new';
  static const String editPath = '/oeuvre/:artworkId/edit';

  /// When set, the form loads this artwork and PATCHes it. Omitted means
  /// a fresh POST.
  final String? artworkId;

  @override
  ConsumerState<OeuvreAddArtworkScreen> createState() =>
      _OeuvreAddArtworkScreenState();
}

class _OeuvreAddArtworkScreenState
    extends ConsumerState<OeuvreAddArtworkScreen> {
  final _formKey = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _description = TextEditingController();
  final _medium = TextEditingController();
  final _dimensions = TextEditingController();
  final _artistName = TextEditingController();
  final _yearCreated = TextEditingController();
  final _acquiredNote = TextEditingController();
  // Price in rupees as typed. Optional — empty renders as "Price on
  // request" on the passport. Added 1 Jan 2027 per owner directive.
  final _price = TextEditingController();
  OeuvreArtForm _artForm = OeuvreArtForm.painting;

  bool _submitting = false;
  bool _loaded = false;

  @override
  void initState() {
    super.initState();
    if (widget.artworkId == null) {
      _loaded = true;
    } else {
      _loadForEdit();
    }
  }

  Future<void> _loadForEdit() async {
    final existing =
        await ref.read(oeuvreRepositoryProvider).getArtwork(widget.artworkId!);
    if (!mounted) return;
    if (existing == null) {
      setState(() => _loaded = true);
      return;
    }
    _title.text = existing.title;
    _description.text = existing.description;
    _medium.text = existing.medium;
    _dimensions.text = existing.dimensions;
    _artistName.text = existing.artistName;
    _yearCreated.text = existing.yearCreated?.toString() ?? '';
    _acquiredNote.text = existing.acquiredNote ?? '';
    _price.text = existing.pricePaise != null
        ? (existing.pricePaise! / 100).toStringAsFixed(0)
        : '';
    setState(() {
      _artForm = existing.artForm;
      _loaded = true;
    });
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _medium.dispose();
    _dimensions.dispose();
    _artistName.dispose();
    _yearCreated.dispose();
    _acquiredNote.dispose();
    _price.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    try {
      final repo = ref.read(oeuvreRepositoryProvider);
      final year = int.tryParse(_yearCreated.text.trim());
      final acquired = _acquiredNote.text.trim();
      final priceRupees = double.tryParse(
        _price.text.replaceAll(',', '').trim(),
      );
      final pricePaise = (priceRupees != null && priceRupees >= 0)
          ? (priceRupees * 100).round()
          : null;
      OeuvreArtwork saved;
      if (widget.artworkId == null) {
        saved = await repo.createArtwork(
          title: _title.text,
          description: _description.text,
          artForm: _artForm,
          medium: _medium.text,
          dimensions: _dimensions.text,
          artistName: _artistName.text,
          yearCreated: year,
          acquiredNote: acquired.isEmpty ? null : acquired,
          pricePaise: pricePaise,
        );
      } else {
        saved = await repo.updateArtwork(
          widget.artworkId!,
          title: _title.text,
          description: _description.text,
          artForm: _artForm,
          medium: _medium.text,
          dimensions: _dimensions.text,
          artistName: _artistName.text,
          yearCreated: year,
          acquiredNote: acquired,
          pricePaise: pricePaise,
        );
      }
      ref.invalidate(oeuvreArtworksProvider);
      ref.invalidate(oeuvreArtworkProvider(saved.id));
      router.pushReplacement('/oeuvre/${saved.id}');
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
    final isEdit = widget.artworkId != null;
    if (!_loaded) {
      return Scaffold(
        appBar: AppBar(title: Text(isEdit ? 'Edit artwork' : 'Add artwork')),
        body: const Center(child: CircularProgressIndicator()),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(isEdit ? 'Edit artwork' : 'Add artwork')),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _field(
                controller: _title,
                label: 'Title',
                hint: 'The piece\'s name',
                validator: _required('Title'),
              ),
              _field(
                controller: _artistName,
                label: 'Artist',
                hint: 'Who made it',
                validator: _required('Artist'),
              ),
              _field(
                controller: _price,
                label: 'Price (₹)',
                hint: 'e.g. 25000 — leave blank for "Price on request"',
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: false,
                ),
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              ),
              _artFormDropdown(),
              _field(
                controller: _medium,
                label: 'Medium',
                hint: 'e.g. oil on canvas',
                validator: _required('Medium'),
              ),
              _field(
                controller: _dimensions,
                label: 'Dimensions',
                hint: 'e.g. 60 × 90 cm',
                validator: _required('Dimensions'),
              ),
              _field(
                controller: _yearCreated,
                label: 'Year created',
                hint: 'optional',
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                validator: (value) {
                  if (value == null || value.trim().isEmpty) return null;
                  final year = int.tryParse(value.trim());
                  if (year == null) return 'Enter a year as a number';
                  if (year < 1500 || year > DateTime.now().year) {
                    return 'Enter a plausible year';
                  }
                  return null;
                },
              ),
              _field(
                controller: _description,
                label: 'Description',
                hint: 'A short description of the piece',
                maxLines: 3,
              ),
              _field(
                controller: _acquiredNote,
                label: 'How you acquired it',
                hint: 'optional — commission, gift, auction, etc.',
                maxLines: 2,
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _submitting ? null : _save,
                icon: _submitting
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(LucideIcons.save, size: 18),
                label: Text(isEdit ? 'Save changes' : 'Save as draft'),
              ),
              const SizedBox(height: 8),
              Text(
                isEdit
                    ? 'Edits are only allowed while the piece is a draft or has been returned for changes.'
                    : 'You can edit and add photos after the draft is created. The admin review happens once you submit and the registration fee is paid.',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.tertiary,
                    ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _field({
    required TextEditingController controller,
    required String label,
    String? hint,
    int maxLines = 1,
    TextInputType? keyboardType,
    List<TextInputFormatter>? inputFormatters,
    String? Function(String?)? validator,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: TextFormField(
      controller: controller,
      maxLines: maxLines,
      keyboardType: keyboardType,
      inputFormatters: inputFormatters,
      validator: validator,
      decoration: InputDecoration(
        labelText: label,
        hintText: hint,
        border: const OutlineInputBorder(),
      ),
    ),
  );

  Widget _artFormDropdown() => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: DropdownButtonFormField<OeuvreArtForm>(
      initialValue: _artForm,
      decoration: const InputDecoration(
        labelText: 'Art form',
        border: OutlineInputBorder(),
      ),
      items: [
        for (final form in OeuvreArtForm.values)
          DropdownMenuItem(value: form, child: Text(oeuvreArtFormLabel(form))),
      ],
      onChanged: (value) => setState(() => _artForm = value ?? _artForm),
    ),
  );

  String? Function(String?) _required(String label) =>
      (value) => value == null || value.trim().isEmpty ? '$label is required' : null;
}

String _errorMessage(Object error) {
  final text = error.toString();
  if (text.startsWith('Exception: ')) return text.substring(11);
  return 'Could not save. Try again in a moment.';
}
