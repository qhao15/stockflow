import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/cart_state.dart';
import '../widgets/common.dart';

const _pageSize = 30;

// The catalog: search, a category, "in stock only", and more products as you scroll.
class ProductsScreen extends StatefulWidget {
  const ProductsScreen({super.key});

  @override
  State<ProductsScreen> createState() => _ProductsScreenState();
}

class _ProductsScreenState extends State<ProductsScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  List<Category> _categories = const [];
  int? _categoryId;
  bool _inStockOnly = false;

  List<Product> _products = [];
  int _total = 0;
  Object? _error;
  bool _loading = true;
  bool _loadingMore = false;
  // So an older, slower answer can't replace the products of a newer search.
  int _request = 0;

  @override
  void initState() {
    super.initState();
    _loadCategories();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  ApiClient get _api => context.read<ApiClient>();

  Future<void> _loadCategories() async {
    try {
      final data = await _api.get('/customer/categories');
      final list = (data['categories'] as List? ?? const []).cast<Map<String, dynamic>>().map(Category.fromJson).toList();
      if (mounted) setState(() => _categories = list);
    } catch (_) {
      // The filter is optional: the products still load.
    }
  }

  Map<String, Object?> get _query => {
        'search': _search.text.trim(),
        'categoryId': _categoryId,
        'inStock': _inStockOnly ? 'true' : null,
        'limit': _pageSize,
      };

  Future<void> _load() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = ResultPage.fromJson(await _api.get('/customer/products', query: _query), Product.fromJson);
      if (!mounted || request != _request) return;
      setState(() {
        _products = page.rows;
        _total = page.total;
      });
    } catch (e) {
      if (mounted && request == _request) setState(() => _error = e);
    } finally {
      if (mounted && request == _request) setState(() => _loading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_loadingMore || _loading || _products.length >= _total) return;
    final request = _request;
    setState(() => _loadingMore = true);
    try {
      final data = await _api.get('/customer/products', query: {..._query, 'offset': _products.length});
      final page = ResultPage.fromJson(data, Product.fromJson);
      if (mounted && request == _request) setState(() => _products = [..._products, ...page.rows]);
    } catch (e) {
      if (mounted) showMessage(context, '$e', error: true);
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _onSearch(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), _load);
    setState(() {}); // the clear button
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Products'),
        actions: const [AssistantButton()],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: TextField(
              controller: _search,
              onChanged: _onSearch,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: 'Search name, SKU or brand',
                prefixIcon: const Icon(Icons.search),
                border: const OutlineInputBorder(),
                isDense: true,
                suffixIcon: _search.text.isEmpty
                    ? null
                    : IconButton(
                        tooltip: 'Clear search',
                        icon: const Icon(Icons.close),
                        onPressed: () {
                          _search.clear();
                          _onSearch('');
                        },
                      ),
              ),
            ),
          ),
          SizedBox(
            height: 48,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              children: [
                _chip(FilterChip(
                  label: const Text('In stock'),
                  selected: _inStockOnly,
                  onSelected: (v) {
                    setState(() => _inStockOnly = v);
                    _load();
                  },
                )),
                _chip(ChoiceChip(
                  label: const Text('All'),
                  selected: _categoryId == null,
                  onSelected: (_) => _pickCategory(null),
                )),
                for (final c in _categories)
                  _chip(ChoiceChip(label: Text(c.name), selected: _categoryId == c.id, onSelected: (_) => _pickCategory(c.id))),
              ],
            ),
          ),
          Expanded(child: _body()),
        ],
      ),
    );
  }

  Widget _chip(Widget chip) => Padding(padding: const EdgeInsets.symmetric(horizontal: 4), child: chip);

  void _pickCategory(int? id) {
    setState(() => _categoryId = id);
    _load();
  }

  Widget _body() {
    if (_loading && _products.isEmpty) return const LoadingView();
    if (_error != null) return ErrorView(error: _error!, onRetry: _load);
    if (_products.isEmpty) {
      return const MessageView(icon: Icons.search_off, title: 'No products found', message: 'Try another search or category.');
    }
    final hasMore = _products.length < _total;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        itemCount: _products.length + (hasMore ? 1 : 0),
        separatorBuilder: (_, _) => const Divider(height: 1),
        itemBuilder: (context, index) {
          if (index >= _products.length) {
            WidgetsBinding.instance.addPostFrameCallback((_) => _loadMore());
            return const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()));
          }
          final p = _products[index];
          return ListTile(
            title: Text(p.name, maxLines: 2, overflow: TextOverflow.ellipsis),
            subtitle: Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Wrap(
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [Text(p.sku, style: const TextStyle(fontFamily: 'monospace', fontSize: 12)), AvailabilityTag(p.availability)],
              ),
            ),
            trailing: Text(money.format(p.salePrice), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
            onTap: () => context.push('/products/${p.id}'),
          );
        },
      ),
    );
  }
}

class ProductScreen extends StatefulWidget {
  const ProductScreen({super.key, required this.id});

  final int id;

  @override
  State<ProductScreen> createState() => _ProductScreenState();
}

class _ProductScreenState extends State<ProductScreen> {
  Product? _product;
  Object? _error;
  int _quantity = 1;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final data = await context.read<ApiClient>().get('/customer/products/${widget.id}');
      if (mounted) setState(() => _product = Product.fromJson(data['product'] as Map<String, dynamic>));
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  void _add() {
    final product = _product!;
    final problem = context.read<CartState>().add(product, _quantity);
    if (problem != null) {
      showMessage(context, problem, error: true);
      return;
    }
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('Added $_quantity × ${product.name}'),
        action: SnackBarAction(label: 'View cart', onPressed: () => context.go('/cart')),
      ));
  }

  @override
  Widget build(BuildContext context) {
    final product = _product;
    final inCart = product == null ? 0 : context.watch<CartState>().quantityOf(product.id);
    return Scaffold(
      appBar: AppBar(title: const Text('Product')),
      body: _error != null
          ? ErrorView(error: _error!, onRetry: _load)
          : product == null
              ? const LoadingView()
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Text(product.name, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text([product.sku, product.brand, product.categoryName].whereType<String>().join(' · '),
                        style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Text(money.format(product.salePrice),
                            style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700)),
                        Text(' / ${product.unit}'),
                        const Spacer(),
                        AvailabilityTag(product.availability),
                      ],
                    ),
                    if (product.description != null) ...[
                      const SizedBox(height: 16),
                      Text(product.description!),
                    ],
                    const SizedBox(height: 24),
                    if (product.availability == Availability.outOfStock)
                      const Text('Out of stock right now, so it can\'t be ordered. Please check again later.')
                    else ...[
                      Row(
                        children: [
                          const Text('Quantity'),
                          const Spacer(),
                          QuantityStepper(value: _quantity, max: CartState.maxQuantity, onChanged: (v) => setState(() => _quantity = v)),
                        ],
                      ),
                      const SizedBox(height: 12),
                      FilledButton.icon(
                        onPressed: _add,
                        icon: const Icon(Icons.add_shopping_cart),
                        label: Text('Add to cart · ${money.format(product.salePrice * _quantity)}'),
                      ),
                      if (product.availability == Availability.low)
                        const Padding(
                          padding: EdgeInsets.only(top: 8),
                          child: Text('Only a few left: we confirm the quantity when we confirm your order.'),
                        ),
                    ],
                    if (inCart > 0)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text('$inCart in your cart', textAlign: TextAlign.center),
                      ),
                  ],
                ),
    );
  }
}
