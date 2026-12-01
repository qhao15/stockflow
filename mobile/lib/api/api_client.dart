import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

// What went wrong with a request, in words the user can read: the server's message, or
// "can't reach the server" (offline: true) when there was no answer at all.
class ApiException implements Exception {
  ApiException(this.message, {this.status, this.offline = false});

  final String message;
  final int? status;
  final bool offline;

  @override
  String toString() => message;
}

// Talks to the StockFlow API (/api/...) with the customer's token. A 401 on a signed-in
// request means the session ended (deactivated, password changed, expired): onUnauthorized
// signs the app out.
class ApiClient {
  ApiClient({required this.baseUrl, http.Client? client, this.timeout = const Duration(seconds: 30)})
      : _client = client ?? http.Client();

  final String baseUrl;
  final Duration timeout;
  final http.Client _client;
  String? token;
  void Function()? onUnauthorized;

  static const offlineMessage = "Can't reach the server. Check your connection and try again.";

  Future<Map<String, dynamic>> get(String path, {Map<String, Object?>? query}) => _json('GET', path, query: query);

  Future<Map<String, dynamic>> post(String path, {Object? body}) => _json('POST', path, body: body ?? const {});

  Future<Map<String, dynamic>> patch(String path, {Object? body}) => _json('PATCH', path, body: body ?? const {});

  // A file, e.g. an invoice PDF.
  Future<Uint8List> getBytes(String path) async => (await _send('GET', path)).bodyBytes;

  // A streamed answer (server-sent events): each `data: {...}` event as it arrives. In the
  // browser the http package delivers the whole answer at the end; on a phone it streams.
  Stream<Map<String, dynamic>> postStream(String path, {Object? body}) async* {
    final request = _request('POST', path, body: body ?? const {});
    final sentToken = token;
    final http.StreamedResponse res;
    try {
      res = await _client.send(request).timeout(timeout);
    } catch (_) {
      throw ApiException(offlineMessage, offline: true);
    }
    if (res.statusCode < 200 || res.statusCode >= 300) _fail(await http.Response.fromStream(res), sentToken);

    var buffer = '';
    try {
      await for (final chunk in res.stream.transform(utf8.decoder)) {
        buffer += chunk.replaceAll('\r\n', '\n');
        var end = buffer.indexOf('\n\n');
        while (end >= 0) {
          final event = buffer.substring(0, end);
          buffer = buffer.substring(end + 2);
          for (final line in event.split('\n')) {
            if (!line.startsWith('data:')) continue;
            final data = jsonDecode(line.substring(5).trim());
            if (data is Map<String, dynamic>) yield data;
          }
          end = buffer.indexOf('\n\n');
        }
      }
    } on ApiException {
      rethrow;
    } on FormatException {
      throw ApiException('The answer could not be read. Please try again.');
    } catch (_) {
      throw ApiException(offlineMessage, offline: true);
    }
  }

  Uri uri(String path, [Map<String, Object?>? query]) {
    final params = <String, String>{
      for (final entry in (query ?? const <String, Object?>{}).entries)
        if (entry.value != null && '${entry.value}'.isNotEmpty) entry.key: '${entry.value}',
    };
    final url = Uri.parse('$baseUrl/api$path');
    return params.isEmpty ? url : url.replace(queryParameters: params);
  }

  Future<Map<String, dynamic>> _json(String method, String path, {Map<String, Object?>? query, Object? body}) async {
    final res = await _send(method, path, query: query, body: body);
    if (res.bodyBytes.isEmpty) return {};
    final data = jsonDecode(utf8.decode(res.bodyBytes));
    return data is Map<String, dynamic> ? data : {'data': data};
  }

  http.Request _request(String method, String path, {Map<String, Object?>? query, Object? body}) {
    final request = http.Request(method, uri(path, query))..headers['Accept'] = 'application/json';
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    return request;
  }

  Future<http.Response> _send(String method, String path, {Map<String, Object?>? query, Object? body}) async {
    final request = _request(method, path, query: query, body: body);
    final sentToken = token;
    final http.Response res;
    try {
      res = await http.Response.fromStream(await _client.send(request).timeout(timeout));
    } catch (_) {
      throw ApiException(offlineMessage, offline: true);
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return res;
    _fail(res, sentToken);
  }

  Never _fail(http.Response res, String? sentToken) {
    // Only for the session that was used: a sign-out in between must not sign out again.
    if (res.statusCode == 401 && sentToken != null && sentToken == token) onUnauthorized?.call();
    throw ApiException(_message(res) ?? 'Something went wrong (${res.statusCode}). Please try again.', status: res.statusCode);
  }

  String? _message(http.Response res) {
    try {
      final data = jsonDecode(utf8.decode(res.bodyBytes));
      if (data is Map && data['message'] is String) return data['message'] as String;
    } catch (_) {
      // Not JSON, e.g. a proxy's error page.
    }
    return null;
  }
}
