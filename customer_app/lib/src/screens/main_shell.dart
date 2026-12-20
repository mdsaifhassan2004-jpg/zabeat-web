import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import 'cart_checkout_screen.dart';
import 'discover_screen.dart';
import 'home_screen.dart';
import 'orders_screen.dart';
import 'profile_screen.dart';

class MainShell extends StatefulWidget {
  const MainShell({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _tab = 0;
  String? _discoverCuisine;

  @override
  Widget build(BuildContext context) {
    final List<Widget> pages = <Widget>[
      HomeScreen(
        appState: widget.appState,
        onOpenDiscover: (String? cuisine) => setState(() {
          _discoverCuisine = cuisine;
          _tab = 1;
        }),
        onOpenProfile: () => setState(() => _tab = 3),
      ),
      DiscoverScreen(key: ValueKey<String?>(_discoverCuisine), appState: widget.appState, initialCuisine: _discoverCuisine),
      OrdersScreen(appState: widget.appState),
      ProfileScreen(appState: widget.appState),
    ];

    final CartSummary cart = widget.appState.cart;

    return Scaffold(
      body: Column(
        children: <Widget>[
          Expanded(child: pages[_tab]),
          if (cart.itemCount > 0)
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
                child: Material(
                  color: ZabeatColors.orange,
                  borderRadius: BorderRadius.circular(14),
                  elevation: 3,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(14),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => CartCheckoutScreen(appState: widget.appState),
                      ),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      child: Row(
                        children: <Widget>[
                          const Icon(Icons.shopping_bag_outlined, color: Colors.white),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              '${cart.itemCount} ${cart.itemCount == 1 ? 'item' : 'items'} · ${formatCurrency(cart.totalAmount, cart.currency)}',
                              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14),
                            ),
                          ),
                          const Text(
                            'View Cart',
                            style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14),
                          ),
                          const SizedBox(width: 4),
                          const Icon(Icons.arrow_forward_rounded, color: Colors.white, size: 18),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (int idx) => setState(() => _tab = idx),
        destinations: const <NavigationDestination>[
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Home'),
          NavigationDestination(icon: Icon(Icons.explore_outlined), selectedIcon: Icon(Icons.explore), label: 'Explore'),
          NavigationDestination(icon: Icon(Icons.receipt_long_outlined), selectedIcon: Icon(Icons.receipt_long), label: 'Orders'),
          NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Profile'),
        ],
      ),
    );
  }
}
