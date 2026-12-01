// The whole app with a fake server: sign in, find a product, add it to the cart, send the order.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:stockflow_customer/api/api_client.dart';
import 'package:stockflow_customer/app.dart';
import 'package:stockflow_customer/state/auth_state.dart';
import 'package:stockflow_customer/state/cart_state.dart';
import 'package:stockflow_customer/state/chat_state.dart';
import 'package:stockflow_customer/state/token_store.dart';

const account = {
  'id': 5,
  'name': 'Anna Tran',
  'email': 'anna@shop.vn',
  'customer': {'id': 9, 'code': 'CUS-00009', 'name': 'Anna Shop'},
};
const cable = {
  'id': 3,
  'sku': 'CBL-USBC-2M',
  'name': 'USB-C cable 2 m',
  'unit': 'pcs',
  'categoryName': 'Cables',
  'salePrice': 4.5,
  'availability': 'in_stock',
};

http.Response json(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

// A small fake of the customer API. sentOrders: the bodies of POST /customer/orders.
MockClient fakeServer({required List<Map<String, dynamic>> sentOrders}) => MockClient((request) async {
      final path = request.url.path;
      final signedIn = request.headers['Authorization'] == 'Bearer token-1';
      if (path == '/api/customer/auth/login') {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        return body['password'] == 'Right-pass-1'
            ? json({'token': 'token-1', 'account': account})
            : json({'message': 'Invalid email or password'}, 401);
      }
      if (!signedIn) return json({'message': 'Authentication required'}, 401);
      return switch ((request.method, path)) {
        ('GET', '/api/customer/auth/me') => json({'account': account}),
        ('GET', '/api/customer/chat/options') => json({'enabled': true, 'assistant': 'basic'}),
        ('POST', '/api/customer/chat') => http.Response(
            [
              {'type': 'text', 'text': 'Your latest order: '},
              {'type': 'text', 'text': '[SO-000077](/orders/77) is pending.'},
              {'type': 'done', 'assistant': 'basic'},
            ].map((e) => 'data: ${jsonEncode(e)}\n\n').join(),
            200,
            headers: {'content-type': 'text/event-stream'},
          ),
        ('GET', '/api/customer/categories') => json({
            'categories': [
              {'id': 1, 'name': 'Cables', 'productCount': 1},
            ],
          }),
        ('GET', '/api/customer/products') => json({
            'rows': [cable],
            'total': 1,
          }),
        ('GET', '/api/customer/products/3') => json({'product': cable}),
        ('POST', '/api/customer/orders') => () {
            sentOrders.add(jsonDecode(request.body) as Map<String, dynamic>);
            return json({
              'order': {'id': 77, 'orderNumber': 'SO-000077', 'status': 'pending', 'subtotal': 9, 'discount': 0, 'totalAmount': 9, 'items': []},
            }, 201);
          }(),
        ('GET', '/api/customer/orders') => json({'rows': [], 'total': 0}),
        ('GET', '/api/customer/orders/77') => json({
            'order': {
              'id': 77,
              'orderNumber': 'SO-000077',
              'status': 'pending',
              'subtotal': 9,
              'discount': 0,
              'totalAmount': 9,
              'items': [
                {'productId': 3, 'sku': 'CBL-USBC-2M', 'name': 'USB-C cable 2 m', 'unit': 'pcs', 'quantity': 2, 'unitPrice': 4.5, 'lineTotal': 9},
              ],
            },
          }),
        _ => json({'message': 'Not found'}, 404),
      };
    });

// A tab of the bottom bar (the same words are also on the Home screen's modules).
Future<void> tapTab(WidgetTester tester, String label) async {
  await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text(label)));
  await tester.pumpAndSettle();
}

Future<void> startApp(WidgetTester tester, {required List<Map<String, dynamic>> sentOrders, String? savedToken}) async {
  tester.view.physicalSize = const Size(1080, 2280);
  tester.view.devicePixelRatio = 2.5;
  addTearDown(tester.view.reset);
  final api = ApiClient(baseUrl: 'http://server', client: fakeServer(sentOrders: sentOrders));
  final auth = AuthState(api, MemoryTokenStore(savedToken));
  await tester.pumpWidget(StockFlowApp(api: api, auth: auth, cart: CartState(), chatStore: MemoryChatStore()));
  await auth.restore();
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('sign in: checks the fields, shows a wrong password, then opens Home and the products', (tester) async {
    await startApp(tester, sentOrders: []);
    expect(find.text('I have an invite code'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    expect(find.text('Enter your email'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextFormField, 'Email'), 'anna@shop.vn');
    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'wrong-pass');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();
    expect(find.text('Invalid email or password'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextFormField, 'Password'), 'Right-pass-1');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();

    // Home: the greeting with the name, the company, the counts and the modules.
    expect(find.textContaining(RegExp(r'^Good (morning|afternoon|evening|night), Anna Tran$')), findsOneWidget);
    expect(find.text('Anna Shop'), findsOneWidget);
    expect(find.text('No orders yet'), findsOneWidget);
    expect(find.text('Modules'), findsOneWidget);
    expect(find.text('Follow your orders and download invoices'), findsOneWidget);

    await tapTab(tester, 'Products');
    expect(find.text('USB-C cable 2 m'), findsOneWidget);
    expect(find.text(r'$4.50'), findsOneWidget);
    expect(find.text('In stock'), findsWidgets);
  });

  testWidgets('a product goes into the cart, and the order is sent with its lines and note', (tester) async {
    final sent = <Map<String, dynamic>>[];
    await startApp(tester, sentOrders: sent, savedToken: 'token-1');
    expect(find.textContaining(', Anna Tran'), findsOneWidget, reason: 'signed in from the saved token');
    await tapTab(tester, 'Products');

    await tester.tap(find.text('USB-C cable 2 m'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('More'));
    await tester.pump();
    await tester.tap(find.textContaining('Add to cart'));
    await tester.pumpAndSettle();
    expect(find.text('2 in your cart'), findsOneWidget);

    await tapTab(tester, 'Cart');
    expect(find.text(r'$9.00'), findsWidgets);
    await tester.enterText(find.widgetWithText(TextField, 'Note for us (optional)'), 'After 2pm');
    await tester.tap(find.text('Send order'));
    await tester.pumpAndSettle();

    expect(sent, [
      {
        'items': [
          {'productId': 3, 'quantity': 2},
        ],
        'note': 'After 2pm',
      },
    ]);
    // On to the order, waiting for confirmation; the cart is empty again.
    expect(find.textContaining('Waiting for us to confirm it'), findsOneWidget);
    await tapTab(tester, 'Cart');
    expect(find.text('Your cart is empty'), findsOneWidget);
  });

  testWidgets('the assistant opens from Home, answers, and its link opens the order', (tester) async {
    await startApp(tester, sentOrders: [], savedToken: 'token-1');
    await tester.tap(find.byTooltip('Assistant'));
    await tester.pumpAndSettle();
    expect(find.text('Basic'), findsOneWidget, reason: 'which assistant is on');

    await tester.tap(find.text('Where is my last order?'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Your latest order: SO-000077 is pending.', findRichText: true), findsOneWidget);

    await tester.tapOnText(find.textRange.ofSubstring('SO-000077'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Waiting for us to confirm it'), findsOneWidget);
  });
}
