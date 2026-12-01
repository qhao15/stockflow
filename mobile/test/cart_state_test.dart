import 'package:flutter_test/flutter_test.dart';
import 'package:stockflow_customer/api/models.dart';
import 'package:stockflow_customer/state/cart_state.dart';

Product product(int id, double price) =>
    Product(id: id, sku: 'SKU-$id', name: 'Product $id', salePrice: price, availability: Availability.inStock);

void main() {
  test('adding the same product again adds to its line', () {
    final cart = CartState();
    expect(cart.add(product(1, 25)), isNull);
    expect(cart.add(product(1, 25), 3), isNull);
    expect(cart.lines, hasLength(1));
    expect(cart.quantityOf(1), 4);
    expect(cart.unitCount, 4);
  });

  test('the total is exact to the cent', () {
    final cart = CartState()
      ..add(product(1, 0.1), 3)
      ..add(product(2, 0.2))
      ..add(product(3, 19.99), 2);
    expect(cart.total, 40.48); // 0.30 + 0.20 + 39.98, no floating point leftovers
  });

  test('a quantity of 0 removes the line; quantities stay within the limit', () {
    final cart = CartState()..add(product(1, 5), 2);
    cart.setQuantity(1, 99999);
    expect(cart.quantityOf(1), CartState.maxQuantity);
    cart.setQuantity(1, 0);
    expect(cart.isEmpty, isTrue);
  });

  test('the same limits as the server', () {
    final cart = CartState();
    for (var i = 1; i <= CartState.maxLines; i++) {
      expect(cart.add(product(i, 1)), isNull);
    }
    expect(cart.add(product(999, 1)), contains('at most ${CartState.maxLines} products'));
    expect(cart.add(product(1, 1), CartState.maxQuantity), contains('At most'));
    expect(cart.quantityOf(1), 1, reason: 'unchanged when refused');
  });

  test('toItems is the body the server expects; listeners hear every change', () {
    final cart = CartState();
    var changes = 0;
    cart.addListener(() => changes++);
    cart
      ..add(product(7, 3), 2)
      ..add(product(8, 4))
      ..remove(8);
    expect(cart.toItems(), [
      {'productId': 7, 'quantity': 2},
    ]);
    cart.clear();
    expect(changes, 4);
  });
}
