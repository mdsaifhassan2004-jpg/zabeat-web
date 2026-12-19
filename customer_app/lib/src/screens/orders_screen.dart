import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'order_tracking_screen.dart';

class OrdersScreen extends StatelessWidget {
  const OrdersScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('My Orders')),
      body: RefreshIndicator(
        onRefresh: appState.refreshOrders,
        child: appState.orders.isEmpty
            ? ListView(
                children: const <Widget>[
                  SizedBox(height: 120),
                  EmptyStateView(
                    icon: Icons.receipt_long_outlined,
                    title: 'No orders yet',
                    subtitle: 'Track live deliveries and reorder favorites here.',
                  ),
                ],
              )
            : ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: appState.orders.length,
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (_, int idx) {
                  final OrderModel o = appState.orders[idx];
                  return Card(
                    child: ListTile(
                      title: Text('${o.restaurantName ?? 'Restaurant'} · ${o.orderNumber}', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${humanizeStatus(o.status)} · ${formatShortDate(o.createdAt)}'),
                      trailing: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: <Widget>[
                          Text(formatCurrency(o.totalAmount, o.currency), style: const TextStyle(fontWeight: FontWeight.w800)),
                          TextButton(
                            style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 24)),
                            onPressed: () async {
                              try {
                                await appState.api.reorder(o.id);
                                await appState.refreshCart();
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Items copied to your cart.')));
                                }
                              } catch (e) {
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
                                }
                              }
                            },
                            child: const Text('Reorder', style: TextStyle(fontSize: 12)),
                          ),
                        ],
                      ),
                      onTap: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => OrderTrackingScreen(appState: appState, orderId: o.id),
                        ),
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}
