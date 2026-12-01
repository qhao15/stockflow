import 'package:flutter/foundation.dart';

// The StockFlow server. Set it when running or building:
//   flutter run --dart-define=API_URL=https://stockflow-ap0c.onrender.com
// Without it: the server on this PC. The Android emulator reaches the PC at 10.0.2.2.
const _apiUrl = String.fromEnvironment('API_URL');

String get apiBaseUrl {
  if (_apiUrl.isNotEmpty) return _apiUrl.endsWith('/') ? _apiUrl.substring(0, _apiUrl.length - 1) : _apiUrl;
  return kIsWeb ? 'http://localhost:5000' : 'http://10.0.2.2:5000';
}
