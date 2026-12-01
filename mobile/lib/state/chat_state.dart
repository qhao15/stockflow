import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../api/api_client.dart';

class ChatMessage {
  ChatMessage({required this.fromUser, required this.text, this.answeredBy, this.failed = false});

  factory ChatMessage.fromJson(Map<String, dynamic> json) => ChatMessage(
        fromUser: json['fromUser'] == true,
        text: '${json['text'] ?? ''}',
        answeredBy: json['answeredBy'] as String?,
      );

  final bool fromUser;
  String text;
  // 'ai' or 'basic': which assistant answered.
  String? answeredBy;
  // An error instead of an answer: shown, but never sent back as part of the conversation.
  bool failed;

  Map<String, dynamic> toJson() => {'fromUser': fromUser, 'text': text, if (answeredBy != null) 'answeredBy': answeredBy};
}

// Where the last conversation is kept between app starts, one per customer login.
abstract class ChatStore {
  Future<String?> read(int accountId);
  Future<void> write(int accountId, String json);
}

class SecureChatStore implements ChatStore {
  final _storage = const FlutterSecureStorage();
  String _key(int accountId) => 'stockflow.customer.chat.$accountId';

  @override
  Future<String?> read(int accountId) async {
    try {
      return await _storage.read(key: _key(accountId));
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(int accountId, String json) async {
    try {
      await _storage.write(key: _key(accountId), value: json);
    } catch (_) {
      // Not kept: the chat still works.
    }
  }
}

class MemoryChatStore implements ChatStore {
  final _chats = <int, String>{};

  @override
  Future<String?> read(int accountId) async => _chats[accountId];

  @override
  Future<void> write(int accountId, String json) async => _chats[accountId] = json;
}

// The conversation with the assistant (POST /customer/chat). The server takes at most 20
// messages, ending with the question, and questions of at most 500 characters.
class ChatState extends ChangeNotifier {
  ChatState(this.api, this.store);

  static const maxMessages = 20;
  static const maxQuestion = 500;
  static const _kept = 40;

  final ApiClient api;
  final ChatStore store;

  List<ChatMessage> messages = [];
  bool busy = false;
  // 'ai' or 'basic', from /customer/chat/options.
  String? kind;
  int? _accountId;

  // A customer signed in: their last conversation, and which assistant is on.
  Future<void> open(int accountId) async {
    if (_accountId == accountId) return;
    _accountId = accountId;
    messages = [];
    final saved = await store.read(accountId);
    if (saved != null && _accountId == accountId) {
      try {
        messages = (jsonDecode(saved) as List).whereType<Map<String, dynamic>>().map(ChatMessage.fromJson).toList();
      } catch (_) {
        messages = [];
      }
    }
    notifyListeners();
    try {
      kind = (await api.get('/customer/chat/options'))['assistant'] as String?;
      notifyListeners();
    } catch (_) {
      // The label is optional.
    }
  }

  // Signed out: nothing of this customer's chat stays on the screen.
  void close() {
    _accountId = null;
    messages = [];
    kind = null;
    busy = false;
    notifyListeners();
  }

  Future<void> newChat() async {
    messages = [];
    notifyListeners();
    await _save();
  }

  Future<void> ask(String question) async {
    final text = question.trim();
    if (text.isEmpty || busy) return;
    // What was said before (answers that failed are left out), then the new question.
    final history = messages
        .where((m) => !m.failed && m.text.isNotEmpty)
        .map((m) => {'role': m.fromUser ? 'user' : 'assistant', 'content': m.text})
        .toList();
    final recent = history.length > maxMessages - 1 ? history.sublist(history.length - (maxMessages - 1)) : history;
    // The conversation sent must start with a question.
    while (recent.isNotEmpty && recent.first['role'] != 'user') {
      recent.removeAt(0);
    }

    final answer = ChatMessage(fromUser: false, text: '');
    messages = [...messages, ChatMessage(fromUser: true, text: text), answer];
    busy = true;
    notifyListeners();
    try {
      await for (final event in api.postStream('/customer/chat', body: {
        'messages': [...recent, {'role': 'user', 'content': text}],
      })) {
        switch (event['type']) {
          case 'text':
            answer.text += '${event['text'] ?? ''}';
            notifyListeners();
          case 'done':
            answer.answeredBy = event['assistant'] as String?;
            if (answer.answeredBy != null) kind ??= answer.answeredBy;
          case 'error':
            answer
              ..text = '${event['message'] ?? 'Something went wrong. Please try again.'}'
              ..failed = true;
        }
      }
      if (answer.text.isEmpty) {
        answer
          ..text = 'No answer came back. Please try again.'
          ..failed = true;
      }
    } on ApiException catch (e) {
      answer
        ..text = e.message
        ..failed = true;
    } finally {
      busy = false;
      notifyListeners();
      await _save();
    }
  }

  Future<void> _save() async {
    final id = _accountId;
    if (id == null) return;
    final kept = messages.where((m) => !m.failed).toList();
    final last = kept.length > _kept ? kept.sublist(kept.length - _kept) : kept;
    await store.write(id, jsonEncode(last.map((m) => m.toJson()).toList()));
  }
}
