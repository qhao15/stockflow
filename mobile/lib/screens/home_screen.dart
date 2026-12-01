import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/auth_state.dart';
import '../state/cart_state.dart';
import '../widgets/common.dart';

// The same greeting as the web app's Dashboard.
String greeting([DateTime? now]) {
  final hour = (now ?? DateTime.now()).hour;
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 21) return 'Good evening';
  return 'Good night';
}

// The modules of the app, like the web app's: where each tab leads and what it is for.
class _Module {
  const _Module(this.label, this.description, this.icon, this.path);

  final String label;
  final String description;
  final IconData icon;
  final String path;
}

const _modules = [
  _Module('Products', 'Browse the catalog, with prices and what is in stock', Icons.storefront_outlined, '/products'),
  _Module('Cart', 'Check the products you picked and send your order', Icons.shopping_cart_outlined, '/cart'),
  _Module('My orders', 'Follow your orders and download invoices', Icons.receipt_long_outlined, '/orders'),
  _Module('Profile', 'Your contact details and your password', Icons.person_outline, '/profile'),
  _Module('Assistant', 'Ask about our products and your orders', Icons.smart_toy_outlined, '/assistant'),
];

// Home: a greeting, the customer's orders at a glance, and the modules.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int? _pending;
  int? _completed;
  OrderSummary? _latest;
  bool _hasOrders = false;
  Object? _error;
  late final OrderEvents _events;

  @override
  void initState() {
    super.initState();
    _events = context.read<OrderEvents>()..addListener(_load);
    _load();
  }

  @override
  void dispose() {
    _events.removeListener(_load);
    super.dispose();
  }

  Future<void> _load() async {
    final api = context.read<ApiClient>();
    setState(() => _error = null);
    try {
      // Only the counts and the newest order: one row each.
      final results = await Future.wait([
        api.get('/customer/orders', query: {'limit': 1}),
        api.get('/customer/orders', query: {'status': 'pending', 'limit': 1}),
        api.get('/customer/orders', query: {'status': 'completed', 'limit': 1}),
      ]);
      final latest = ResultPage.fromJson(results[0], OrderSummary.fromJson);
      if (!mounted) return;
      setState(() {
        _latest = latest.rows.isEmpty ? null : latest.rows.first;
        _hasOrders = latest.total > 0;
        _pending = ResultPage.fromJson(results[1], OrderSummary.fromJson).total;
        _completed = ResultPage.fromJson(results[2], OrderSummary.fromJson).total;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final account = context.watch<AuthState>().account;
    final cart = context.watch<CartState>();
    final theme = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(
                children: [
                  Image.asset('assets/icon/icon.png', width: 52, height: 52, semanticLabel: 'StockFlow logo'),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${greeting()}${account != null ? ', ${account.name}' : ''}',
                            style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
                        if (account != null)
                          Text(account.customerName, style: TextStyle(color: theme.colorScheme.onSurfaceVariant)),
                      ],
                    ),
                  ),
                  IconButton.filledTonal(
                    tooltip: 'Assistant',
                    icon: const Icon(Icons.smart_toy_outlined),
                    onPressed: () => context.push('/assistant'),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              if (_error != null)
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.cloud_off),
                    title: Text('$_error'),
                    trailing: TextButton(onPressed: _load, child: const Text('Retry')),
                  ),
                )
              else
                Row(
                  children: [
                    Expanded(
                      child: _Stat(
                        label: 'Waiting',
                        value: _pending,
                        hint: 'for us to confirm',
                        icon: Icons.hourglass_top,
                        color: Colors.orange.shade800,
                        onTap: () => context.go('/orders?status=pending'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _Stat(
                        label: 'Completed',
                        value: _completed,
                        hint: 'orders',
                        icon: Icons.check_circle_outline,
                        color: Colors.green.shade700,
                        onTap: () => context.go('/orders?status=completed'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _Stat(
                        label: 'In your cart',
                        value: cart.unitCount,
                        hint: cart.isEmpty ? 'nothing yet' : money.format(cart.total),
                        icon: Icons.shopping_cart_outlined,
                        color: theme.colorScheme.primary,
                        onTap: () => context.go('/cart'),
                      ),
                    ),
                  ],
                ),
              if (_latest != null) ...[
                const SizedBox(height: 16),
                Text('Latest order', style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 8),
                Card(
                  child: ListTile(
                    title: Text(_latest!.orderNumber, style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
                    subtitle: Text('${formatDateTime(_latest!.placedAt)} · ${money.format(_latest!.totalAmount)}'),
                    trailing: StatusTag(_latest!.status),
                    onTap: () => context.go('/orders/${_latest!.id}'),
                  ),
                ),
              ] else if (_error == null && _pending != null && !_hasOrders) ...[
                const SizedBox(height: 16),
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.lightbulb_outline),
                    title: const Text('No orders yet'),
                    subtitle: const Text('Pick products, then send your order from the cart.'),
                    onTap: () => context.go('/products'),
                  ),
                ),
              ],
              const SizedBox(height: 20),
              Text('Modules', style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600)),
              const SizedBox(height: 8),
              for (final module in _modules)
                Card(
                  margin: const EdgeInsets.only(bottom: 10),
                  child: ListTile(
                    leading: Icon(module.icon, color: theme.colorScheme.primary),
                    title: Text(module.label, style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(module.description),
                    trailing: const Icon(Icons.chevron_right),
                    // The assistant opens over the tabs, so Back returns here.
                    onTap: () => module.path == '/assistant' ? context.push(module.path) : context.go(module.path),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, required this.hint, required this.icon, required this.color, required this.onTap});

  final String label;
  final int? value;
  final String hint;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, color: color, size: 22),
              const SizedBox(height: 8),
              Text(value == null ? '–' : '$value', style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
              Text(label, style: const TextStyle(fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
              Text(hint, style: theme.textTheme.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis),
            ],
          ),
        ),
      ),
    );
  }
}
