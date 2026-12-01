import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:stockflow_customer/api/api_client.dart';

void main() {
  test('sends the token and JSON, and builds the query from what is set', () async {
    late http.Request seen;
    final api = ApiClient(
      baseUrl: 'http://server',
      client: MockClient((request) async {
        seen = request;
        return http.Response(jsonEncode({'ok': true}), 200, headers: {'content-type': 'application/json'});
      }),
    )..token = 'abc';

    await api.get('/customer/products', query: {'search': 'cable', 'categoryId': null, 'inStock': ''});
    expect(seen.url.toString(), 'http://server/api/customer/products?search=cable');
    expect(seen.headers['Authorization'], 'Bearer abc');

    await api.post('/customer/orders', body: {'items': []});
    expect(seen.method, 'POST');
    expect(jsonDecode(seen.body), {'items': []});
    expect(seen.headers['Content-Type'], startsWith('application/json'));
  });

  test("an error answer becomes the server's message", () async {
    final api = ApiClient(
      baseUrl: 'http://server',
      client: MockClient((_) async => http.Response(jsonEncode({'message': 'Line 1: this product is not available any more'}), 400)),
    );
    expect(
      () => api.post('/customer/orders'),
      throwsA(isA<ApiException>()
          .having((e) => e.message, 'message', 'Line 1: this product is not available any more')
          .having((e) => e.status, 'status', 400)
          .having((e) => e.offline, 'offline', false)),
    );
  });

  test('no answer at all is "can\'t reach the server"', () async {
    final api = ApiClient(baseUrl: 'http://server', client: MockClient((_) => throw http.ClientException('refused')));
    expect(() => api.get('/customer/orders'), throwsA(isA<ApiException>().having((e) => e.offline, 'offline', true)));
  });

  test('a 401 on a signed-in request signs out; a wrong password does not', () async {
    var signedOut = 0;
    final api = ApiClient(baseUrl: 'http://server', client: MockClient((_) async => http.Response('{"message":"x"}', 401)))
      ..onUnauthorized = () => signedOut++;

    await expectLater(api.post('/customer/auth/login'), throwsA(isA<ApiException>()));
    expect(signedOut, 0, reason: 'no session yet');

    api.token = 'old';
    await expectLater(api.get('/customer/orders'), throwsA(isA<ApiException>()));
    expect(signedOut, 1);
  });

  test('a page that is not JSON still gives a readable message', () async {
    final api = ApiClient(baseUrl: 'http://server', client: MockClient((_) async => http.Response('<html>Bad gateway</html>', 502)));
    expect(() => api.get('/customer/orders'), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('502'))));
  });
}
