import 'package:flutter/material.dart';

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
      ),
      DiscoverScreen(key: ValueKey<String?>(_discoverCuisine), appState: widget.appState, initialCuisine: _discoverCuisine),
      CartCheckoutScreen(appState: widget.appState),
      OrdersScreen(appState: widget.appState),
      ProfileScreen(appState: widget.appState),
    ];

    return Scaffold(
      body: pages[_tab],
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (int idx) => setState(() => _tab = idx),
        destinations: <NavigationDestination>[
          const NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: 'Home'),
          const NavigationDestination(icon: Icon(Icons.explore_outlined), selectedIcon: Icon(Icons.explore), label: 'Discover'),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: widget.appState.cart.itemCount > 0,
              label: Text('${widget.appState.cart.itemCount}'),
              child: const Icon(Icons.shopping_bag_outlined),
            ),
            selectedIcon: const Icon(Icons.shopping_bag),
            label: 'Cart',
          ),
          const NavigationDestination(icon: Icon(Icons.receipt_long_outlined), selectedIcon: Icon(Icons.receipt_long), label: 'Orders'),
          const NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Profile'),
        ],
      ),
    );
  }
}
