import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/adaptive.dart';
import '../data/passport_topics.dart';

/// "What is a passport?": the four topics.
class PassportTopicsScreen extends StatelessWidget {
  const PassportTopicsScreen({super.key});

  static const path = '/passport';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('What is a passport?')),
      body: ContentWidth(
        maxWidth: 620,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
          children: [
            for (final topic in passportTopics)
              Card(
                child: ListTile(
                  leading: Icon(topic.icon),
                  title: Text(topic.title),
                  subtitle: Text(topic.summary),
                  trailing: const Icon(LucideIcons.chevronRight, size: 18),
                  onTap: () =>
                      context.push(PassportTopicScreen.routeFor(topic)),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// One explainer, the website's `/passport/<topic>` page.
class PassportTopicScreen extends StatelessWidget {
  const PassportTopicScreen({super.key, required this.topic});

  static String routeFor(PassportTopic topic) =>
      '${PassportTopicsScreen.path}/${topic.slug}';

  final PassportTopic topic;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final index = passportTopics.indexOf(topic);
    final next = index + 1 < passportTopics.length
        ? passportTopics[index + 1]
        : null;

    Widget heading(String text) => Padding(
      padding: const EdgeInsets.only(top: 28, bottom: 8),
      child: Semantics(
        header: true,
        child: Text(text, style: theme.textTheme.titleLarge),
      ),
    );

    return Scaffold(
      appBar: AppBar(title: Text(topic.title)),
      body: ContentWidth(
        maxWidth: 620,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
          children: [
            Text(topic.headline, style: theme.textTheme.headlineSmall),
            const SizedBox(height: 10),
            Text(topic.lede, style: theme.textTheme.bodyMedium),
            heading(topic.includesHeading),
            for (final item in topic.includes)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  LucideIcons.check,
                  size: 18,
                  color: theme.colorScheme.tertiary,
                ),
                title: Text(item.title),
                subtitle: Text(item.body),
              ),
            if (topic.note != null)
              Text(topic.note!, style: theme.textTheme.bodySmall),
            heading(topic.stepsHeading),
            for (final (i, step) in topic.steps.indexed)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: CircleAvatar(radius: 14, child: Text('${i + 1}')),
                title: Text(step.title),
                subtitle: Text(step.body),
              ),
            if (next != null) ...[
              const SizedBox(height: 20),
              OutlinedButton(
                // Replaces this page, so Back still returns to where the
                // person started reading.
                onPressed: () => context.pushReplacement(routeFor(next)),
                child: Text('Next: ${next.title}'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
