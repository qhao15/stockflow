import 'package:material_ui/material_ui.dart';

import 'api/api_client.dart';
import 'app.dart';
import 'config.dart';
import 'state/auth_state.dart';
import 'state/cart_state.dart';
import 'state/token_store.dart';

// The StockFlow customer app: customers browse products, send orders (which StockFlow staff
// confirm in the web app) and follow them. The server is set with --dart-define=API_URL=...
void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final api = ApiClient(baseUrl: apiBaseUrl);
  final auth = AuthState(api, SecureTokenStore())..restore();
  runApp(StockFlowApp(api: api, auth: auth, cart: CartState()));
}
