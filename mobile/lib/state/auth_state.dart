import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import 'token_store.dart';

// loading: checking a saved sign-in; offline: there is one, but the server can't be reached.
enum AuthStatus { loading, offline, signedOut, signedIn }

// Who is signed in. The token is saved, so the app opens signed in next time; the server
// is asked again on start, so a deactivated login or a changed password signs out.
class AuthState extends ChangeNotifier {
  AuthState(this.api, this.store) {
    api.onUnauthorized = () => signOut(notice: 'Your session ended. Please sign in again.');
  }

  final ApiClient api;
  final TokenStore store;

  AuthStatus status = AuthStatus.loading;
  Account? account;
  // Shown on the welcome screen after an automatic sign-out.
  String? notice;

  Future<void> restore() async {
    status = AuthStatus.loading;
    notifyListeners();
    final token = await store.read();
    if (token == null) {
      status = AuthStatus.signedOut;
    } else {
      api.token = token;
      try {
        final data = await api.get('/customer/auth/me');
        account = Account.fromJson(data['account'] as Map<String, dynamic>);
        status = AuthStatus.signedIn;
      } on ApiException catch (e) {
        if (e.offline) {
          status = AuthStatus.offline;
        } else {
          await _forget();
          status = AuthStatus.signedOut;
        }
      }
    }
    notifyListeners();
  }

  Future<void> signIn(String email, String password) async =>
      useSession(await api.post('/customer/auth/login', body: {'email': email.trim(), 'password': password}));

  // First sign-in, or a new password after a forgotten one: with the code from StockFlow staff.
  Future<void> acceptInvite(String email, String code, String password) async => useSession(
      await api.post('/customer/auth/accept-invite', body: {'email': email.trim(), 'code': code.trim(), 'password': password}));

  // { token, account } from the server: sign-in, accepted invite or password change.
  Future<void> useSession(Map<String, dynamic> data) async {
    final token = data['token'] as String;
    api.token = token;
    await store.write(token);
    account = Account.fromJson(data['account'] as Map<String, dynamic>);
    status = AuthStatus.signedIn;
    notice = null;
    notifyListeners();
  }

  Future<void> signOut({String? notice}) async {
    if (status == AuthStatus.signedOut) return;
    await _forget();
    this.notice = notice;
    status = AuthStatus.signedOut;
    notifyListeners();
  }

  Future<void> _forget() async {
    api.token = null;
    account = null;
    await store.clear();
  }
}
