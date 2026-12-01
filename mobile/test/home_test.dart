import 'package:flutter_test/flutter_test.dart';
import 'package:stockflow_customer/screens/home_screen.dart';

void main() {
  test('the greeting follows the time of day, like the web app', () {
    String at(int hour) => greeting(DateTime(2026, 12, 1, hour));
    expect([at(5), at(11), at(12), at(16), at(17), at(20), at(21), at(4)],
        ['Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening', 'Good night', 'Good night']);
  });
}
