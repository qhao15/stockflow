import 'package:flutter_secure_storage/flutter_secure_storage.dart';

// Where the sign-in token is kept between app starts.
abstract class TokenStore {
  Future<String?> read();
  Future<void> write(String token);
  Future<void> clear();
}

// The phone's secure storage (Android Keystore; encrypted browser storage on the web).
class SecureTokenStore implements TokenStore {
  static const _key = 'stockflow.customer.token';
  final _storage = const FlutterSecureStorage();

  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: _key);
    } catch (_) {
      // Unreadable (e.g. after the phone's keys were reset): start signed out.
      return null;
    }
  }

  @override
  Future<void> write(String token) => _storage.write(key: _key, value: token);

  @override
  Future<void> clear() => _storage.delete(key: _key);
}

// For tests: nothing is kept after the app closes.
class MemoryTokenStore implements TokenStore {
  MemoryTokenStore([this._token]);

  String? _token;

  @override
  Future<String?> read() async => _token;

  @override
  Future<void> write(String token) async => _token = token;

  @override
  Future<void> clear() async => _token = null;
}
