import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'cart_checkout_screen.dart';
import 'order_tracking_screen.dart';

enum _OrderFilter { all, active, completed, cancelled }

class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  _OrderFilter _filter = _OrderFilter.all;
  String? _reorderingId;
  Timer? _autoRefreshTimer;

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_safeRefresh);
    _autoRefreshTimer = Timer.periodic(const Duration(seconds: 8), (_) {
      if (mounted && widget.appState.orders.any((OrderModel o) => o.isActive)) {
        _safeRefresh();
      }
    });
  }

  @override
  void dispose() {
    _autoRefreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _safeRefresh() async {
    try {
      await widget.appState.refreshOrders();
    } catch (_) {}
  }

  List<OrderModel> get _filteredOrders {
    final List<OrderModel> all = widget.appState.orders;
    switch (_filter) {
      case _OrderFilter.all:
        return all;
      case _OrderFilter.active:
        return all.where((OrderModel o) => o.isActive).toList();
      case _OrderFilter.completed:
        return all.where((OrderModel o) => o.status == 'delivered').toList();
      case _OrderFilter.cancelled:
        return all.where((OrderModel o) => o.status == 'cancelled' || o.status == 'refunded').toList();
    }
  }

  Future<void> _reorder(OrderModel order) async {
    setState(() => _reorderingId = order.id);
    try {
      final ({CartSummary cart, List<String> added, List<String> skipped}) res =
          await widget.appState.api.reorderWithSummary(order.id);
      await widget.appState.refreshCart();
      if (!mounted) return;
      if (res.skipped.isNotEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Unavailable items skipped: ${res.skipped.join(', ')}')),
        );
      }
      if (res.added.isNotEmpty) {
        Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => CartCheckoutScreen(appState: widget.appState)),
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No items from this order are currently available.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _reorderingId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.appState,
      builder: (BuildContext context, _) {
        final List<OrderModel> orders = _filteredOrders;

        return Scaffold(
          appBar: AppBar(
            title: const Text('My Orders'),
            actions: <Widget>[
              IconButton(
                tooltip: 'Refresh orders',
                icon: const Icon(Icons.refresh),
                onPressed: _safeRefresh,
              ),
            ],
          ),
          body: Column(
        children: <Widget>[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
            child: Row(
              children: <Widget>[
                _filterChip('All', _OrderFilter.all),
                const SizedBox(width: 8),
                _filterChip('Active', _OrderFilter.active),
                const SizedBox(width: 8),
                _filterChip('Completed', _OrderFilter.completed),
                const SizedBox(width: 8),
                _filterChip('Cancelled', _OrderFilter.cancelled),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: widget.appState.refreshOrders,
              child: orders.isEmpty
                  ? ListView(
                      children: <Widget>[
                        const SizedBox(height: 100),
                        EmptyStateView(
                          icon: Icons.receipt_long_outlined,
                          title: _filter == _OrderFilter.all ? 'No orders yet' : 'No ${_filter.name} orders',
                          subtitle: 'Track live deliveries and reorder favorites here.',
                        ),
                      ],
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.all(16),
                      itemCount: orders.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 10),
                      itemBuilder: (_, int idx) {
                        final OrderModel o = orders[idx];
                        final String itemsSummary = o.items
                            .map((Map<String, dynamic> i) => '${i['quantity'] ?? 1}× ${i['item_name'] ?? ''}')
                            .join(', ');
                        final bool isCancelled = o.status == 'cancelled' || o.status == 'refunded';
                        final Color badgeColor = isCancelled
                            ? ZabeatColors.danger
                            : (o.status == 'delivered' ? ZabeatColors.emerald : ZabeatColors.orangeDark);

                        return Card(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(16),
                            onTap: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => OrderTrackingScreen(appState: widget.appState, orderId: o.id),
                              ),
                            ),
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  Row(
                                    children: <Widget>[
                                      Expanded(
                                        child: Text(
                                          '${o.restaurantName ?? 'Restaurant'} · ${o.orderNumber}',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Text(
                                        formatCurrency(o.totalAmount, o.currency),
                                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                                      ),
                                    ],
                                  ),
                                  if (itemsSummary.isNotEmpty) ...<Widget>[
                                    const SizedBox(height: 4),
                                    Text(
                                      itemsSummary,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                                    ),
                                  ],
                                  const SizedBox(height: 8),
                                  Row(
                                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                    children: <Widget>[
                                      Text(
                                        '${humanizeStatus(o.status)} · ${formatShortDate(o.createdAt)}',
                                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: badgeColor),
                                      ),
                                      TextButton(
                                        style: TextButton.styleFrom(
                                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
                                          minimumSize: Size.zero,
                                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                        ),
                                        onPressed: _reorderingId == o.id ? null : () => _reorder(o),
                                        child: Text(_reorderingId == o.id ? 'Adding...' : 'Reorder'),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ),
        ],
      ),
        );
      },
    );
  }

  Widget _filterChip(String label, _OrderFilter value) {
    return ChoiceChip(
      label: Text(label),
      selected: _filter == value,
      onSelected: (_) => setState(() => _filter = value),
    );
  }
}
