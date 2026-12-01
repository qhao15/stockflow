import 'package:flutter/foundation.dart';

import '../api/models.dart';

class CartLine {
  CartLine(this.product, this.quantity);

  final Product product;
  int quantity;

  int get totalCents => _cents(product.salePrice) * quantity;
}

int _cents(double amount) => (amount * 100).round();

// The products the customer is about to order. The server checks everything again and uses
// its own prices; the total here is what the customer sees before sending.
class CartState extends ChangeNotifier {
  // The same limits as the server.
  static const maxLines = 50;
  static const maxQuantity = 10000;

  final Map<int, CartLine> _lines = {};

  List<CartLine> get lines => _lines.values.toList(growable: false);
  bool get isEmpty => _lines.isEmpty;
  int get unitCount => _lines.values.fold(0, (sum, line) => sum + line.quantity);
  // Added up in cents, so 0.1 + 0.2 is exactly 0.30.
  double get total => _lines.values.fold(0, (sum, line) => sum + line.totalCents) / 100;
  int quantityOf(int productId) => _lines[productId]?.quantity ?? 0;

  // Returns why it couldn't be added, or null.
  String? add(Product product, [int quantity = 1]) {
    final line = _lines[product.id];
    if (line == null && _lines.length >= maxLines) return 'An order can have at most $maxLines products';
    final next = (line?.quantity ?? 0) + quantity;
    if (next > maxQuantity) return 'At most $maxQuantity of one product per order';
    if (line == null) {
      _lines[product.id] = CartLine(product, next);
    } else {
      line.quantity = next;
    }
    notifyListeners();
    return null;
  }

  // 0 or less removes the line.
  void setQuantity(int productId, int quantity) {
    final line = _lines[productId];
    if (line == null) return;
    if (quantity <= 0) {
      _lines.remove(productId);
    } else {
      line.quantity = quantity.clamp(1, maxQuantity);
    }
    notifyListeners();
  }

  void remove(int productId) => setQuantity(productId, 0);

  void clear() {
    if (_lines.isEmpty) return;
    _lines.clear();
    notifyListeners();
  }

  // The body of POST /customer/orders.
  List<Map<String, int>> toItems() =>
      _lines.values.map((line) => {'productId': line.product.id, 'quantity': line.quantity}).toList();
}

// Tells the order screens to load again after an order was sent or cancelled.
class OrderEvents extends ChangeNotifier {
  void changed() => notifyListeners();
}
