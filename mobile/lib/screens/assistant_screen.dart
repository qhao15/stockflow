import 'package:flutter/gestures.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../state/chat_state.dart';

// The screens an answer may link to: [label](/products/12), [label](/orders/34), or a tab.
final _appPath = RegExp(r'^/(products|orders)(/\d+)?$|^/(cart|profile)$');
final _link = RegExp(r'\[([^\]]+)\]\((/[^)\s]*)\)');

// Text with [label](/path) links; a tap on one calls onLink with the path. Other paths stay
// plain text, so an answer can't send the app anywhere else.
class LinkedText extends StatefulWidget {
  const LinkedText(this.text, {super.key, required this.onLink, this.style});

  final String text;
  final ValueChanged<String> onLink;
  final TextStyle? style;

  @override
  State<LinkedText> createState() => _LinkedTextState();
}

class _LinkedTextState extends State<LinkedText> {
  final _recognizers = <TapGestureRecognizer>[];

  void _clear() {
    for (final r in _recognizers) {
      r.dispose();
    }
    _recognizers.clear();
  }

  @override
  void dispose() {
    _clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _clear();
    final linkStyle = TextStyle(color: Theme.of(context).colorScheme.primary, fontWeight: FontWeight.w600, decoration: TextDecoration.underline);
    final spans = <InlineSpan>[];
    var start = 0;
    for (final match in _link.allMatches(widget.text)) {
      spans.add(TextSpan(text: widget.text.substring(start, match.start)));
      final label = match.group(1)!;
      final path = match.group(2)!;
      if (_appPath.hasMatch(path)) {
        final recognizer = TapGestureRecognizer()..onTap = () => widget.onLink(path);
        _recognizers.add(recognizer);
        spans.add(TextSpan(text: label, style: linkStyle, recognizer: recognizer));
      } else {
        spans.add(TextSpan(text: label));
      }
      start = match.end;
    }
    spans.add(TextSpan(text: widget.text.substring(start)));
    return Text.rich(TextSpan(style: widget.style, children: spans));
  }
}

const _examples = [
  'Do you have USB-C cables in stock?',
  'Where is my last order?',
  'What did I buy last time?',
  'How do I get an invoice?',
];

class AssistantScreen extends StatefulWidget {
  const AssistantScreen({super.key});

  @override
  State<AssistantScreen> createState() => _AssistantScreenState();
}

class _AssistantScreenState extends State<AssistantScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _send([String? text]) async {
    final question = (text ?? _input.text).trim();
    if (question.isEmpty) return;
    _input.clear();
    final chat = context.read<ChatState>();
    final asking = chat.ask(question);
    _toBottom();
    await asking;
    _toBottom();
  }

  void _toBottom() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) _scroll.animateTo(_scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
      });

  // A product or an order opens in its tab; the chat stays as it is, for when they come back.
  void _open(String path) => context.go(path);

  @override
  Widget build(BuildContext context) {
    final chat = context.watch<ChatState>();
    final theme = Theme.of(context);
    if (chat.busy) _toBottom();
    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const Flexible(child: Text('Assistant', overflow: TextOverflow.ellipsis)),
            if (chat.kind != null) ...[
              const SizedBox(width: 8),
              Tooltip(
                message: chat.kind == 'ai' ? 'Answers are written by an AI model' : 'The basic assistant: answers a few kinds of question',
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    border: Border.all(color: Theme.of(context).colorScheme.outline),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(chat.kind == 'ai' ? 'AI' : 'Basic', style: Theme.of(context).textTheme.labelMedium),
                ),
              ),
            ],
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'New chat',
            icon: const Icon(Icons.add_comment_outlined),
            onPressed: chat.messages.isEmpty || chat.busy ? null : chat.newChat,
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: chat.messages.isEmpty
                ? ListView(
                    padding: const EdgeInsets.all(24),
                    children: [
                      Icon(Icons.smart_toy_outlined, size: 56, color: theme.colorScheme.primary),
                      const SizedBox(height: 12),
                      Text('Ask about our products and your orders', textAlign: TextAlign.center, style: theme.textTheme.titleMedium),
                      const SizedBox(height: 4),
                      Text('For example:', textAlign: TextAlign.center, style: theme.textTheme.bodySmall),
                      const SizedBox(height: 12),
                      for (final example in _examples)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: ActionChip(label: Text(example), onPressed: chat.busy ? null : () => _send(example)),
                        ),
                    ],
                  )
                : ListView.builder(
                    controller: _scroll,
                    padding: const EdgeInsets.all(12),
                    itemCount: chat.messages.length,
                    itemBuilder: (context, index) => _Bubble(message: chat.messages[index], onLink: _open),
                  ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 8, 8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _input,
                      maxLength: ChatState.maxQuestion,
                      minLines: 1,
                      maxLines: 4,
                      textInputAction: TextInputAction.send,
                      onSubmitted: chat.busy ? null : (_) => _send(),
                      decoration: const InputDecoration(hintText: 'Ask a question', border: OutlineInputBorder(), counterText: '', isDense: true),
                    ),
                  ),
                  IconButton.filled(
                    tooltip: 'Send',
                    onPressed: chat.busy ? null : _send,
                    icon: chat.busy
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.send),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message, required this.onLink});

  final ChatMessage message;
  final ValueChanged<String> onLink;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final mine = message.fromUser;
    final color = mine ? scheme.primary : (message.failed ? scheme.errorContainer : scheme.surfaceContainerHighest);
    final textColor = mine ? scheme.onPrimary : (message.failed ? scheme.onErrorContainer : scheme.onSurface);
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.82),
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(16)),
        child: message.text.isEmpty
            ? const SizedBox(width: 24, height: 16, child: LinearProgressIndicator())
            : mine
                ? Text(message.text, style: TextStyle(color: textColor))
                : LinkedText(message.text, onLink: onLink, style: TextStyle(color: textColor, height: 1.35)),
      ),
    );
  }
}
