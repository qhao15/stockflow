import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../invoice/save_invoice.dart';
import '../state/cart_state.dart';
import '../widgets/common.dart';

const _pageSize = 20;

class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key, this.status});

  // Show only this status at first, e.g. pending from the Home screen.
  final String? status;

  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  late String? _status = orderStatuses.contains(widget.status) ? widget.status : null;
  List<OrderSummary> _orders = [];
  int _total = 0;
  Object? _error;
  bool _loading = true;
  bool _loadingMore = false;
  int _request = 0;
  late final OrderEvents _events;

  @override
  void initState() {
    super.initState();
    // An order sent or cancelled elsewhere in the app: show it here too.
    _events = context.read<OrderEvents>()..addListener(_load);
    _load();
  }

  @override
  void didUpdateWidget(OrdersScreen old) {
    super.didUpdateWidget(old);
    // The tab stays open in the background: opened again with another status, show that one.
    if (widget.status != old.status && widget.status != _status) {
      _status = orderStatuses.contains(widget.status) ? widget.status : null;
      _load();
    }
  }

  @override
  void dispose() {
    _events.removeListener(_load);
    super.dispose();
  }

  Future<void> _load() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await context.read<ApiClient>().get('/customer/orders', query: {'status': _status, 'limit': _pageSize});
      final page = ResultPage.fromJson(data, OrderSummary.fromJson);
      if (!mounted || request != _request) return;
      setState(() {
        _orders = page.rows;
        _total = page.total;
      });
    } catch (e) {
      if (mounted && request == _request) setState(() => _error = e);
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _orders.length >= _total) return;
    final request = _request;
    setState(() => _loadingMore = true);
    try {
      final data = await context.read<ApiClient>().get('/customer/orders',
          query: {'status': _status, 'limit': _pageSize, 'offset': _orders.length});
      final page = ResultPage.fromJson(data, OrderSummary.fromJson);
      if (mounted && request == _request) setState(() => _orders = [..._orders, ...page.rows]);
    } catch (e) {
      if (mounted) showMessage(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _filter(String? status) {
    setState(() => _status = status);
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('My orders'), actions: const [AssistantButton()]),
      body: Column(
        children: [
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              children: [
                for (final status in [null, ...orderStatuses])
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: ChoiceChip(
                      label: Text(status == null ? 'All' : statusLabel(status)),
                      selected: _status == status,
                      onSelected: (_) => _filter(status),
                    ),
                  ),
              ],
            ),
          ),
          Expanded(child: _body()),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading && _orders.isEmpty) return const LoadingView();
    if (_error != null) return ErrorView(error: _error!, onRetry: _load);
    if (_orders.isEmpty) {
      return MessageView(
        icon: Icons.receipt_long_outlined,
        title: _status == null ? 'No orders yet' : 'No ${statusLabel(_status!).toLowerCase()} orders',
        message: _status == null ? 'Orders you send, and orders we take for you, show here.' : null,
        actionLabel: _status == null ? 'Browse products' : 'Show all',
        onAction: _status == null ? () => context.go('/products') : () => _filter(null),
      );
    }
    final hasMore = _orders.length < _total;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        itemCount: _orders.length + (hasMore ? 1 : 0),
        separatorBuilder: (_, _) => const Divider(height: 1),
        itemBuilder: (context, index) {
          if (index >= _orders.length) {
            WidgetsBinding.instance.addPostFrameCallback((_) => _loadMore());
            return const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()));
          }
          final o = _orders[index];
          return ListTile(
            title: Text(o.orderNumber, style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
            subtitle: Text('${formatDateTime(o.placedAt)} · ${o.itemCount} product${o.itemCount == 1 ? '' : 's'}'),
            trailing: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(money.format(o.totalAmount), style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                StatusTag(o.status),
              ],
            ),
            onTap: () => context.push('/orders/${o.id}'),
          );
        },
      ),
    );
  }
}

class OrderScreen extends StatefulWidget {
  const OrderScreen({super.key, required this.id});

  final int id;

  @override
  State<OrderScreen> createState() => _OrderScreenState();
}

class _OrderScreenState extends State<OrderScreen> {
  Order? _order;
  Object? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final data = await context.read<ApiClient>().get('/customer/orders/${widget.id}');
      if (mounted) setState(() => _order = Order.fromJson(data['order'] as Map<String, dynamic>));
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _cancel() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Cancel this order?'),
        content: const Text("We haven't confirmed it yet, so nothing has been taken. You can send a new order any time."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep it')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Cancel order')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _busy = true);
    try {
      final data = await context.read<ApiClient>().post('/customer/orders/${widget.id}/cancel');
      if (!mounted) return;
      setState(() => _order = Order.fromJson(data['order'] as Map<String, dynamic>));
      context.read<OrderEvents>().changed();
      showMessage(context, 'Order cancelled');
    } on ApiException catch (e) {
      if (!mounted) return;
      showMessage(context, e.message, error: true);
      _load(); // e.g. we confirmed it in the meantime
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _invoice() async {
    final order = _order!;
    setState(() => _busy = true);
    try {
      final bytes = await context.read<ApiClient>().getBytes('/customer/orders/${order.id}/invoice.pdf');
      final result = await saveInvoice(bytes, 'invoice-${order.orderNumber}.pdf');
      if (mounted) showMessage(context, result);
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } catch (_) {
      if (mounted) showMessage(context, 'Could not save the invoice', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final order = _order;
    return Scaffold(
      appBar: AppBar(title: Text(order?.orderNumber ?? 'Order')),
      body: _error != null
          ? ErrorView(error: _error!, onRetry: _load)
          : order == null
              ? const LoadingView()
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      Row(
                        children: [
                          Text(order.orderNumber,
                              style: Theme.of(context).textTheme.titleLarge?.copyWith(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
                          const Spacer(),
                          StatusTag(order.status),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text('Sent ${formatDateTime(order.placedAt)}${order.sentBy != null ? ' by ${order.sentBy}' : ''}'),
                      const SizedBox(height: 12),
                      _StatusCard(order: order),
                      const SizedBox(height: 16),
                      for (final line in order.items) _OrderLineTile(line: line),
                      const Divider(),
                      _Total('Subtotal', order.subtotal),
                      if (order.discount > 0) _Total('Discount', -order.discount),
                      _Total('Total', order.totalAmount, bold: true),
                      if (order.note != null) ...[
                        const SizedBox(height: 12),
                        Text('Note: ${order.note}'),
                      ],
                      const SizedBox(height: 24),
                      if (order.status == 'completed')
                        FilledButton.icon(
                          onPressed: _busy ? null : _invoice,
                          icon: const Icon(Icons.picture_as_pdf_outlined),
                          label: Text(_busy ? 'Preparing...' : 'Download invoice'),
                        ),
                      if (order.status == 'pending')
                        OutlinedButton.icon(
                          onPressed: _busy ? null : _cancel,
                          icon: const Icon(Icons.close),
                          label: const Text('Cancel order'),
                        ),
                    ],
                  ),
                ),
    );
  }
}

// What the status means for the customer.
class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final (IconData icon, Color color, String text) = switch (order.status) {
      'pending' => (Icons.hourglass_top, Colors.orange.shade800,
          "Waiting for us to confirm it. We check the stock and confirm your order soon."),
      'completed' => (Icons.check_circle_outline, Colors.green.shade700,
          order.confirmedAt != null ? 'Confirmed ${formatDateTime(order.confirmedAt)}.' : 'Completed.'),
      'rejected' => (Icons.block, Colors.blueGrey.shade700,
          "We couldn't fill this order${order.cancelReason != null ? ': ${order.cancelReason}' : '.'}"),
      _ => (Icons.cancel_outlined, Colors.red.shade700,
          'Cancelled ${formatDateTime(order.cancelledAt)}${order.cancelReason != null ? ': ${order.cancelReason}' : '.'}'),
    };
    return Card(
      color: color.withValues(alpha: 0.08),
      elevation: 0,
      child: ListTile(leading: Icon(icon, color: color), title: Text(text)),
    );
  }
}

class _OrderLineTile extends StatelessWidget {
  const _OrderLineTile({required this.line});

  final OrderLine line;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(line.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text('${line.sku} · ${line.quantity} ${line.unit} × ${money.format(line.unitPrice)}',
                      style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
            Text(money.format(line.lineTotal)),
          ],
        ),
      );
}

class _Total extends StatelessWidget {
  const _Total(this.label, this.amount, {this.bold = false});

  final String label;
  final double amount;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    final style = bold ? Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700) : null;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(children: [Text(label, style: style), const Spacer(), Text(money.format(amount), style: style)]),
    );
  }
}
