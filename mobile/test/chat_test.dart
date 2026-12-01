import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:stockflow_customer/api/api_client.dart';
import 'package:stockflow_customer/screens/assistant_screen.dart';
import 'package:stockflow_customer/state/chat_state.dart';

// A streamed answer as the server sends it: server-sent events.
String sse(List<Map<String, dynamic>> events) => events.map((e) => 'data: ${jsonEncode(e)}\n\n').join();

void main() {
  group('ChatState', () {
    late List<Map<String, dynamic>> sent;
    late String Function(int call) reply;
    late ChatState chat;
    late MemoryChatStore store;

    setUp(() {
      sent = [];
      store = MemoryChatStore();
      final api = ApiClient(
        baseUrl: 'http://server',
        client: MockClient((request) async {
          if (request.url.path == '/api/customer/chat/options') return http.Response('{"assistant":"ai"}', 200);
          if (reply(sent.length) == 'offline') throw http.ClientException('refused');
          sent.add(jsonDecode(request.body) as Map<String, dynamic>);
          return http.Response(reply(sent.length), 200, headers: {'content-type': 'text/event-stream'});
        }),
      )..token = 't';
      chat = ChatState(api, store);
    });

    test('the answer is put together from the streamed parts, and kept for next time', () async {
      reply = (_) => sse([
            {'type': 'text', 'text': 'Your order '},
            {'type': 'text', 'text': '[SO-000007](/orders/7) is pending.'},
            {'type': 'done', 'assistant': 'ai'},
          ]);
      await chat.open(5);
      expect(chat.kind, 'ai');
      await chat.ask('  Where is my order?  ');

      expect(chat.messages.map((m) => m.text), ['Where is my order?', 'Your order [SO-000007](/orders/7) is pending.']);
      expect(chat.messages.last.answeredBy, 'ai');
      expect(chat.busy, isFalse);
      expect(sent.single['messages'], [
        {'role': 'user', 'content': 'Where is my order?'},
      ]);

      // Opened again (the app restarted): the same conversation.
      final again = ChatState(chat.api, store);
      await again.open(5);
      expect(again.messages, hasLength(2));
      expect(again.messages.last.text, contains('SO-000007'));
    });

    test('the conversation is sent along, without failed answers, and within the server limit', () async {
      reply = (n) => n == 1 ? sse([{'type': 'error', 'message': 'Sorry, something went wrong'}]) : sse([{'type': 'text', 'text': 'ok'}, {'type': 'done', 'assistant': 'basic'}]);
      await chat.open(5);
      await chat.ask('first');
      expect(chat.messages.last.failed, isTrue);
      expect(chat.messages.last.text, 'Sorry, something went wrong');

      for (var i = 0; i < 12; i++) {
        await chat.ask('question $i');
      }
      final messages = (sent.last['messages'] as List).cast<Map<String, dynamic>>();
      expect(messages.length, lessThanOrEqualTo(ChatState.maxMessages));
      expect(messages.first['role'], 'user', reason: 'starts with a question');
      expect(messages.last, {'role': 'user', 'content': 'question 11'});
      expect(messages.where((m) => m['content'] == 'Sorry, something went wrong'), isEmpty);
    });

    test('no connection: the answer says so', () async {
      reply = (_) => 'offline';
      await chat.open(5);
      await chat.ask('hi');
      expect(chat.messages.last.failed, isTrue);
      expect(chat.messages.last.text, ApiClient.offlineMessage);
    });

    test('new chat starts over, and signing out forgets the screen', () async {
      reply = (_) => sse([{'type': 'text', 'text': 'hello'}, {'type': 'done', 'assistant': 'ai'}]);
      await chat.open(5);
      await chat.ask('hi');
      await chat.newChat();
      expect(chat.messages, isEmpty);
      await chat.ask('hi again');
      chat.close();
      expect(chat.messages, isEmpty);
      expect(chat.kind, isNull);
    });
  });

  testWidgets('links open app screens; any other address stays plain text', (tester) async {
    final opened = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: LinkedText('See [SO-000007](/orders/7) or [admin](/admin) or [cable](/products/3).', onLink: opened.add),
      ),
    ));
    expect(find.text('See SO-000007 or admin or cable.', findRichText: true), findsOneWidget);

    final text = tester.widget<Text>(find.byType(Text));
    final spans = (text.textSpan! as TextSpan).children!.cast<TextSpan>();
    for (final span in spans.where((s) => s.recognizer != null)) {
      (span.recognizer! as dynamic).onTap!();
    }
    expect(opened, ['/orders/7', '/products/3'], reason: '/admin is not a screen of the app');
  });
}
