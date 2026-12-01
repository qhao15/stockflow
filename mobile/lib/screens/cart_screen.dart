import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/cart_state.dart';
import '../widgets/common.dart';

class CartScreen extends StatefulWidget {
  const CartScreen({super.key});

  @override
  State<CartScreen> createState() => _CartScreenState();
}

class _CartScreenState extends State<CartScreen> {
  final _note = TextEditingController();
  bool _sending = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  // Sent as pending: StockFlow confirms it (and then takes the goods from stock) or rejects it.
  Future<void> _send() async {
    final cart = context.read<CartState>();
    final events = context.read<OrderEvents>();
    setState(() => _sending = true);
    try {
      final data = await context.read<ApiClient>().post('/customer/orders', body: {
        'items': cart.toItems(),
        'note': _note.text.trim(),
      });
      final order = Order.fromJson(data['order'] as Map<String, dynamic>);
      cart.clear();
      _note.clear();
      events.changed();
      if (!mounted) return;
      showMessage(context, '${order.orderNumber} sent. We\'ll confirm it soon.');
      context.go('/orders/${order.id}');
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cart = context.watch<CartState>();
    return Scaffold(
      appBar: AppBar(title: const Text('Cart'), actions: const [AssistantButton()]),
      body: cart.isEmpty
          ? MessageView(
              icon: Icons.shopping_cart_outlined,
              title: 'Your cart is empty',
              message: 'Add products from the catalog, then send your order from here.',
              actionLabel: 'Browse products',
              onAction: () => context.go('/products'),
            )
          : Column(
              children: [
                Expanded(
                  child: ListView(
                    children: [
                      for (final line in cart.lines) _Line(line: line),
                      Padding(
                        padding: const EdgeInsets.all(16),
                        child: TextField(
                          controller: _note,
                          maxLength: 500,
                          maxLines: 3,
                          minLines: 1,
                          decoration: const InputDecoration(
                            labelText: 'Note for us (optional)',
                            hintText: 'e.g. deliver after 2pm',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                Material(
                  elevation: 8,
                  child: SafeArea(
                    top: false,
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Text('Total (${cart.unitCount} items)', style: Theme.of(context).textTheme.titleMedium),
                              const Spacer(),
                              Text(money.format(cart.total),
                                  style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text('We confirm your order and its final total before the goods ship.',
                              style: Theme.of(context).textTheme.bodySmall),
                          const SizedBox(height: 12),
                          FilledButton.icon(
                            onPressed: _sending ? null : _send,
                            icon: const Icon(Icons.send),
                            label: Text(_sending ? 'Sending...' : 'Send order'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.line});

  final CartLine line;

  @override
  Widget build(BuildContext context) {
    final cart = context.read<CartState>();
    final product = line.product;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(product.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                Text('${product.sku} · ${money.format(product.salePrice)} each', style: Theme.of(context).textTheme.bodySmall),
                QuantityStepper(
                  value: line.quantity,
                  min: 1,
                  max: CartState.maxQuantity,
                  onChanged: (v) => cart.setQuantity(product.id, v),
                ),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(money.format(line.totalCents / 100), style: const TextStyle(fontWeight: FontWeight.w700)),
              IconButton(
                tooltip: 'Remove ${product.name}',
                icon: const Icon(Icons.delete_outline),
                onPressed: () => cart.remove(product.id),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
