import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class OrderTrackingScreen extends StatefulWidget {
  const OrderTrackingScreen({super.key, required this.appState, required this.orderId});
  final ZabeatAppState appState;
  final String orderId;

  @override
  State<OrderTrackingScreen> createState() => _OrderTrackingScreenState();
}

class _OrderTrackingScreenState extends State<OrderTrackingScreen> {
  OrderModel? _order;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final OrderModel order = await widget.appState.api.getOrderDetail(widget.orderId);
      if (mounted) setState(() => _order = order);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _cancelOrder() async {
    try {
      final OrderModel updated = await widget.appState.api.cancelOrder(widget.orderId, 'Cancelled by customer');
      setState(() => _order = updated);
      await widget.appState.refreshOrders();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  Future<void> _openReviewDialog() async {
    int restRating = 5;
    int delRating = 5;
    final TextEditingController commentCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => StatefulBuilder(
        builder: (BuildContext ctx, StateSetter setD) => AlertDialog(
          title: const Text('Rate your order'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              Text('Restaurant rating: $restRating / 5'),
              Slider(min: 1, max: 5, divisions: 4, value: restRating.toDouble(), onChanged: (double v) => setD(() => restRating = v.round())),
              Text('Delivery rating: $delRating / 5'),
              Slider(min: 1, max: 5, divisions: 4, value: delRating.toDouble(), onChanged: (double v) => setD(() => delRating = v.round())),
              TextField(controller: commentCtrl, decoration: const InputDecoration(labelText: 'Comment (optional)')),
            ],
          ),
          actions: <Widget>[
            TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                Navigator.of(ctx).pop();
                try {
                  await widget.appState.api.submitReview(
                    orderId: widget.orderId,
                    restaurantRating: restRating,
                    deliveryRating: delRating,
                    comment: commentCtrl.text.trim(),
                  );
                  _load();
                } catch (e) {
                  if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
                }
              },
              child: const Text('Submit'),
            ),
          ],
        ),
      ),
    );
    commentCtrl.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final OrderModel? order = _order;
    final int currentIndex = order == null ? -1 : kOrderLifecycle.indexOf(order.status);

    return Scaffold(
      appBar: AppBar(
        title: Text(order?.orderNumber ?? 'Order Tracking'),
        actions: <Widget>[
          IconButton(icon: const Icon(Icons.refresh), onPressed: _load),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || order == null
              ? Center(child: Text(_error ?? 'Order not found'))
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: <Widget>[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(humanizeStatus(order.status), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: ZabeatColors.emerald)),
                            const SizedBox(height: 4),
                            Text('Payment: ${order.paymentMethod.toUpperCase()} (${humanizeStatus(order.paymentStatus)})'),
                            Text('Total: ${formatCurrency(order.totalAmount, order.currency)}'),
                            if (order.estimatedDeliveryMin != null && order.status != 'delivered')
                              Text('Estimated arrival: ~${order.estimatedDeliveryMin} min'),
                          ],
                        ),
                      ),
                    ),
                    if (order.deliveryOtp != null) ...<Widget>[
                      const SizedBox(height: 12),
                      Card(
                        color: ZabeatColors.saffronSoft,
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            children: <Widget>[
                              const Text('Delivery Verification OTP', style: TextStyle(fontWeight: FontWeight.w700, color: Color(0xFF995C06))),
                              const SizedBox(height: 6),
                              Text(order.deliveryOtp!, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: 6)),
                              const SizedBox(height: 4),
                              const Text('Share only with your delivery partner at handoff.', style: TextStyle(fontSize: 12)),
                            ],
                          ),
                        ),
                      ),
                    ],
                    if (order.partnerName != null) ...<Widget>[
                      const SizedBox(height: 12),
                      Card(
                        child: ListTile(
                          leading: const CircleAvatar(child: Icon(Icons.delivery_dining)),
                          title: Text(order.partnerName!),
                          subtitle: Text(
                            order.latestLocations.isNotEmpty
                                ? 'Live GPS: ${order.latestLocations.first['latitude']}, ${order.latestLocations.first['longitude']}'
                                : 'Phone: ${order.partnerPhone ?? 'Available on dispatch'}',
                          ),
                        ),
                      ),
                    ],
                    const SizedBox(height: 16),
                    const Text('Order Timeline', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                    const SizedBox(height: 8),
                    ...kOrderLifecycle.asMap().entries.map((MapEntry<int, String> e) {
                      final bool done = currentIndex >= e.key;
                      return ListTile(
                        dense: true,
                        leading: Icon(
                          done ? Icons.check_circle : Icons.radio_button_unchecked,
                          color: done ? ZabeatColors.emerald : ZabeatColors.border,
                        ),
                        title: Text(
                          humanizeStatus(e.value),
                          style: TextStyle(fontWeight: done ? FontWeight.w700 : FontWeight.w400),
                        ),
                      );
                    }),
                    const SizedBox(height: 16),
                    if (order.status == 'pending' || order.status == 'confirmed')
                      OutlinedButton(
                        onPressed: _cancelOrder,
                        child: const Text('Cancel Order'),
                      ),
                    if (order.status == 'delivered' && !order.hasReview)
                      FilledButton(
                        onPressed: _openReviewDialog,
                        child: const Text('Rate Restaurant & Delivery'),
                      ),
                  ],
                ),
    );
  }
}
