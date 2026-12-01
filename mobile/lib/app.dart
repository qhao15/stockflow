import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'api/api_client.dart';
import 'screens/assistant_screen.dart';
import 'screens/auth_screens.dart';
import 'screens/cart_screen.dart';
import 'screens/home_screen.dart';
import 'screens/orders_screens.dart';
import 'screens/products_screens.dart';
import 'screens/profile_screen.dart';
import 'state/auth_state.dart';
import 'state/cart_state.dart';
import 'state/chat_state.dart';

const _public = {'/welcome', '/sign-in', '/invite'};

// Signed out: only the welcome and sign-in screens. Signed in: the five tabs. The router
// follows AuthState, so signing in or out (also automatically, on a 401) moves the screen.
GoRouter buildRouter(AuthState auth) => GoRouter(
      initialLocation: '/home',
      refreshListenable: auth,
      redirect: (context, state) {
        final location = state.matchedLocation;
        return switch (auth.status) {
          AuthStatus.loading || AuthStatus.offline => location == '/start' ? null : '/start',
          AuthStatus.signedOut => _public.contains(location) ? null : '/welcome',
          AuthStatus.signedIn => _public.contains(location) || location == '/start' ? '/home' : null,
        };
      },
      routes: [
        GoRoute(path: '/start', builder: (_, _) => const StartScreen()),
        GoRoute(path: '/welcome', builder: (_, _) => const WelcomeScreen()),
        GoRoute(path: '/sign-in', builder: (_, _) => const SignInScreen()),
        GoRoute(path: '/invite', builder: (_, _) => const AcceptInviteScreen()),
        // Full screen, over the tabs: opened with the robot button at the top of each tab.
        GoRoute(path: '/assistant', builder: (_, _) => const AssistantScreen()),
        StatefulShellRoute.indexedStack(
          builder: (context, state, shell) => HomeShell(shell: shell),
          branches: [
            StatefulShellBranch(routes: [GoRoute(path: '/home', builder: (_, _) => const HomeScreen())]),
            StatefulShellBranch(routes: [
              GoRoute(
                path: '/products',
                builder: (_, _) => const ProductsScreen(),
                routes: [GoRoute(path: ':id', builder: (_, state) => ProductScreen(id: _id(state)))],
              ),
            ]),
            StatefulShellBranch(routes: [GoRoute(path: '/cart', builder: (_, _) => const CartScreen())]),
            StatefulShellBranch(routes: [
              GoRoute(
                path: '/orders',
                // ?status=pending: from the Home screen's "Waiting".
                builder: (_, state) => OrdersScreen(status: state.uri.queryParameters['status']),
                routes: [GoRoute(path: ':id', builder: (_, state) => OrderScreen(id: _id(state)))],
              ),
            ]),
            StatefulShellBranch(routes: [GoRoute(path: '/profile', builder: (_, _) => const ProfileScreen())]),
          ],
        ),
      ],
    );

int _id(GoRouterState state) => int.tryParse(state.pathParameters['id'] ?? '') ?? 0;

class HomeShell extends StatelessWidget {
  const HomeShell({super.key, required this.shell});

  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context) {
    final inCart = context.watch<CartState>().unitCount;
    return Scaffold(
      body: shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: shell.currentIndex,
        // Tapping the open tab again goes back to its first screen. A message from the last tab
        // (e.g. "Added to cart") is closed, so it can't cover the new tab's buttons.
        onDestinationSelected: (index) {
          ScaffoldMessenger.of(context).hideCurrentSnackBar();
          shell.goBranch(index, initialLocation: index == shell.currentIndex);
        },
        destinations: [
          const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Home'),
          const NavigationDestination(icon: Icon(Icons.storefront_outlined), selectedIcon: Icon(Icons.storefront), label: 'Products'),
          NavigationDestination(
            icon: Badge(isLabelVisible: inCart > 0, label: Text('$inCart'), child: const Icon(Icons.shopping_cart_outlined)),
            selectedIcon: Badge(isLabelVisible: inCart > 0, label: Text('$inCart'), child: const Icon(Icons.shopping_cart)),
            label: 'Cart',
          ),
          const NavigationDestination(icon: Icon(Icons.receipt_long_outlined), selectedIcon: Icon(Icons.receipt_long), label: 'Orders'),
          const NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Profile'),
        ],
      ),
    );
  }
}

class StockFlowApp extends StatefulWidget {
  const StockFlowApp({super.key, required this.api, required this.auth, required this.cart, this.chatStore});

  final ApiClient api;
  final AuthState auth;
  final CartState cart;
  // Where the last chat is kept; the phone's secure storage unless a test gives another.
  final ChatStore? chatStore;

  @override
  State<StockFlowApp> createState() => _StockFlowAppState();
}

class _StockFlowAppState extends State<StockFlowApp> {
  late final GoRouter _router = buildRouter(widget.auth);
  final _orderEvents = OrderEvents();
  late final ChatState _chat = ChatState(widget.api, widget.chatStore ?? SecureChatStore());

  @override
  void initState() {
    super.initState();
    widget.auth.addListener(_followSignIn);
    _followSignIn();
  }

  @override
  void dispose() {
    widget.auth.removeListener(_followSignIn);
    _router.dispose();
    _orderEvents.dispose();
    _chat.dispose();
    super.dispose();
  }

  // Signed in: that customer's last chat. Signed out: a new person may sign in next, so
  // nothing of the last one's cart or chat stays on the screen.
  void _followSignIn() {
    final auth = widget.auth;
    if (auth.status == AuthStatus.signedIn && auth.account != null) {
      _chat.open(auth.account!.id);
    } else if (auth.status == AuthStatus.signedOut) {
      widget.cart.clear();
      _chat.close();
    }
  }

  @override
  Widget build(BuildContext context) => MultiProvider(
        providers: [
          Provider<ApiClient>.value(value: widget.api),
          ChangeNotifierProvider<AuthState>.value(value: widget.auth),
          ChangeNotifierProvider<CartState>.value(value: widget.cart),
          ChangeNotifierProvider<OrderEvents>.value(value: _orderEvents),
          ChangeNotifierProvider<ChatState>.value(value: _chat),
        ],
        child: MaterialApp.router(
          title: 'StockFlow',
          debugShowCheckedModeBanner: false,
          theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1E5EFF))),
          routerConfig: _router,
        ),
      );
}
