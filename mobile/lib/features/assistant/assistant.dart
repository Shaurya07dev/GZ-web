import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/backdrop/backdrop_painters.dart';

part 'faq_knowledge_base.dart';

/// The help assistant: the website's (features/assistant), answering from the
/// same questions and answers, matched on the phone with no network call.
class FaqEntry {
  const FaqEntry({
    required this.audience,
    required this.question,
    this.aliases = const [],
    this.tags = const [],
    required this.answer,
  });

  final String audience;
  final String question;
  final List<String> aliases;
  final List<String> tags;
  final String answer;
}

const _stopWords = {
  'a',
  'an',
  'the',
  'is',
  'are',
  'do',
  'does',
  'did',
  'i',
  'my',
  'me',
  'to',
  'of',
  'for',
  'in',
  'on',
  'what',
  'whats',
  'how',
  'can',
  'it',
  'its',
  'and',
  'or',
  'you',
  'your',
  'with',
  'be',
  'will',
  'this',
  'that',
  'there',
  'any',
  'about',
  'we',
  'when',
  'where',
  'who',
  'which',
  'if',
  'at',
  'from',
  'by',
};

List<String> _words(String text) => text
    .toLowerCase()
    .replaceAll(RegExp(r"[^a-z0-9 ]+"), ' ')
    .split(' ')
    .where((w) => w.isNotEmpty)
    .toList();

List<String> _content(List<String> words) {
  final kept = words.where((w) => !_stopWords.contains(w)).toList();
  return kept.isEmpty ? words : kept;
}

/// Same word, a plural or other ending ("certificates"), or one typo.
bool _close(String a, String b) {
  if (a == b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }
  if (a.length < 5 || (a.length - b.length).abs() > 1) return false;
  return _editDistance(a, b) <= 1;
}

int _editDistance(String a, String b) {
  var prev = List<int>.generate(b.length + 1, (i) => i);
  for (var i = 1; i <= a.length; i++) {
    final cur = [i, ...List<int>.filled(b.length, 0)];
    for (var j = 1; j <= b.length; j++) {
      final cost = a[i - 1] == b[j - 1] ? 0 : 1;
      cur[j] = [
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + cost,
      ].reduce((x, y) => x < y ? x : y);
    }
    prev = cur;
  }
  return prev[b.length];
}

/// How well [query] words cover [phrase], 0..1: mostly how many of the
/// query's words it has, a little how few extra words it has.
double _similarity(List<String> query, String phrase) {
  final words = _content(_words(phrase));
  if (query.isEmpty || words.isEmpty) return 0;
  final hits = query.where((q) => words.any((w) => _close(q, w))).length;
  final used = words.where((w) => query.any((q) => _close(q, w))).length;
  return 0.7 * hits / query.length + 0.3 * used / words.length;
}

/// The best answer for [query], or null when nothing is a confident match
/// (the caller then points to Support, as the website does).
FaqEntry? findBestFaqMatch(String query) {
  final q = _content(_words(query));
  if (query.trim().length < 2 || q.isEmpty) return null;
  FaqEntry? best;
  var bestScore = 0.0;
  for (final entry in faqKnowledgeBase) {
    var score = _similarity(q, entry.question);
    for (final alias in entry.aliases) {
      final s = _similarity(q, alias) * 0.95;
      if (s > score) score = s;
    }
    final tagHits = q.where((w) => entry.tags.any((t) => _close(w, t))).length;
    final tagScore = 0.8 * tagHits / q.length;
    if (tagScore > score) score = tagScore;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/// The first screen an answer names that the app has ("/account/orders").
String? _linkIn(String answer) {
  final match = RegExp(
    r'(/(?:account|dashboard|aggregator)/[a-z-]+|/marketplace)(?![a-z/<-])',
  ).firstMatch(answer);
  return match?.group(1);
}

const _greeting =
    "Hi! I'm the GalleryZone help assistant. Ask me anything about how the "
    'platform works: buying, selling, COA/NFC, payments, aggregators. Pick a '
    'question below or type your own.';

String _fallback(String query) =>
    "I don't have an answer for \"$query\" yet. For help, open a Support "
    'ticket from your menu or email support@galleryzone.in. A person will get '
    'back to you within a day.';

/// The small "Ask" button that sits above a screen's main floating button.
class AssistantButton extends StatelessWidget {
  const AssistantButton({super.key});

  @override
  Widget build(BuildContext context) => FloatingActionButton.small(
    heroTag: 'assistant',
    tooltip: 'Ask GalleryZone',
    onPressed: () => showAssistant(context),
    child: const Icon(LucideIcons.messageCircle),
  );
}

/// [primary] with the assistant button stacked above it, for a Scaffold's
/// floatingActionButton.
class WithAssistant extends StatelessWidget {
  const WithAssistant({super.key, required this.primary});

  final Widget primary;

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    crossAxisAlignment: CrossAxisAlignment.end,
    children: [const AssistantButton(), const SizedBox(height: 12), primary],
  );
}

Future<void> showAssistant(BuildContext context) {
  HapticFeedback.selectionClick();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    clipBehavior: Clip.antiAlias,
    // The ground's own colour, so the strip with the drag handle matches it.
    backgroundColor: BackdropPalette.of(Theme.of(context).brightness, 1).bg,
    builder: (_) => const _AssistantSheet(),
  );
}

class _Message {
  const _Message(this.fromUser, this.text, {this.link});
  final bool fromUser;
  final String text;
  final String? link;
}

class _AssistantSheet extends StatefulWidget {
  const _AssistantSheet();

  @override
  State<_AssistantSheet> createState() => _AssistantSheetState();
}

class _AssistantSheetState extends State<_AssistantSheet> {
  final _messages = <_Message>[const _Message(false, _greeting)];
  final _input = TextEditingController();
  final _scroll = ScrollController();

  static final _starters = faqKnowledgeBase
      .where((e) => e.audience == 'everyone')
      .take(4)
      .toList();

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _ask(String text) {
    final query = text.trim();
    if (query.isEmpty) return;
    final match = findBestFaqMatch(query);
    setState(() {
      _messages
        ..add(_Message(true, query))
        ..add(
          match == null
              ? _Message(false, _fallback(query))
              : _Message(false, match.answer, link: _linkIn(match.answer)),
        );
    });
    _input.clear();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 280),
          curve: Curves.easeOutCubic,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return CustomPaint(
      painter: _GroundPainter(theme.brightness),
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.72,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                child: Row(
                  children: [
                    Icon(
                      LucideIcons.sparkles,
                      size: 18,
                      color: scheme.tertiary,
                    ),
                    const SizedBox(width: 8),
                    Text(
                      'GalleryZone help',
                      style: theme.textTheme.titleMedium,
                    ),
                  ],
                ),
              ),
              Expanded(
                child: ListView(
                  controller: _scroll,
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                  children: [
                    for (final m in _messages) _Bubble(message: m),
                    if (_messages.length == 1)
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final s in _starters)
                            ActionChip(
                              label: Text(s.question),
                              onPressed: () => _ask(s.question),
                            ),
                        ],
                      ),
                  ],
                ),
              ),
              SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 4, 8, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          key: const Key('assistant-input'),
                          controller: _input,
                          textInputAction: TextInputAction.send,
                          onSubmitted: _ask,
                          decoration: const InputDecoration(
                            hintText: 'Ask a question',
                          ),
                        ),
                      ),
                      IconButton(
                        tooltip: 'Send',
                        onPressed: () => _ask(_input.text),
                        icon: const Icon(LucideIcons.send),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message});

  final _Message message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final mine = message.fromUser;
    final link = message.link;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * 0.8,
        ),
        decoration: BoxDecoration(
          color: mine ? scheme.tertiary : scheme.surfaceContainerHigh,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              message.text,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: mine ? scheme.onTertiary : scheme.onSurface,
                height: 1.45,
              ),
            ),
            if (link != null)
              TextButton.icon(
                style: TextButton.styleFrom(
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                ),
                onPressed: () {
                  final router = GoRouter.of(context);
                  Navigator.of(context).pop();
                  router.push(link);
                },
                icon: const Icon(LucideIcons.arrowRight, size: 16),
                label: const Text('Open'),
              ),
          ],
        ),
      ),
    );
  }
}

/// The sheet's own quiet background (see [paintAssistantGround]).
class _GroundPainter extends CustomPainter {
  const _GroundPainter(this.brightness);

  final Brightness brightness;

  @override
  void paint(Canvas canvas, Size size) =>
      paintAssistantGround(canvas, size, BackdropPalette.of(brightness, 1));

  @override
  bool shouldRepaint(_GroundPainter old) => old.brightness != brightness;
}
