import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'order_tracking_screen.dart';

class CartCheckoutScreen extends StatefulWidget {
  const CartCheckoutScreen({super.key, required this.appState});
  final ZabeatAppState appState;

  @override
  State<CartCheckoutScreen> createState() => _CartCheckoutScreenState();
}

class _CartCheckoutScreenState extends State<CartCheckoutScreen> {
  final TextEditingController _couponCtrl = TextEditingController();
  final TextEditingController _notesCtrl = TextEditingController();
  String _paymentMethod = 'cod';
  bool _placing = false;

  @override
  void dispose() {
    _couponCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _placeOrder() async {
    final AddressModel? addr = widget.appState.activeAddress;
    if (addr == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Add and select a delivery address in Profile first.')),
      );
      return;
    }
    setState(() => _placing = true);
    try {
      final OrderModel order = await widget.appState.api.placeOrder(
        addressId: addr.id,
        paymentMethod: _paymentMethod,
        specialInstructions: _notesCtrl.text.trim(),
        idempotencyKey: 'zbt_${DateTime.now().microsecondsSinceEpoch}',
      );
      await widget.appState.refreshAll();
      if (!mounted) return;
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => OrderTrackingScreen(appState: widget.appState, orderId: order.id),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _placing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final CartSummary cart = widget.appState.cart;

    return Scaffold(
      appBar: AppBar(title: const Text('Cart & Checkout')),
      body: cart.items.isEmpty
          ? const EmptyStateView(
              icon: Icons.shopping_bag_outlined,
              title: 'Your cart is empty',
              subtitle: 'Browse restaurants and add dishes to place your order.',
            )
          : ListView(
              padding: const EdgeInsets.all(16),
              children: <Widget>[
                if (cart.restaurantName != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Text(cart.restaurantName!, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  ),
                ...cart.items.map((CartItemModel item) => Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      child: ListTile(
                        leading: VegIndicator(isVeg: item.isVeg),
                        title: Text(item.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Text(formatCurrency(item.lineTotal, cart.currency)),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: <Widget>[
                            IconButton(
                              icon: const Icon(Icons.remove_circle_outline),
                              onPressed: () => widget.appState.updateCartItemQuantity(item.id, item.quantity - 1),
                            ),
                            Text('${item.quantity}', style: const TextStyle(fontWeight: FontWeight.w700)),
                            IconButton(
                              icon: const Icon(Icons.add_circle_outline),
                              onPressed: () => widget.appState.updateCartItemQuantity(item.id, item.quantity + 1),
                            ),
                          ],
                        ),
                      ),
                    )),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      children: <Widget>[
                        Expanded(
                          child: TextField(
                            controller: _couponCtrl,
                            decoration: const InputDecoration(hintText: 'Promo / coupon code'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        FilledButton.tonal(
                          onPressed: () async {
                            try {
                              await widget.appState.applyCouponCode(_couponCtrl.text.trim().isEmpty ? null : _couponCtrl.text.trim());
                            } catch (e) {
                              if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
                            }
                          },
                          child: const Text('Apply'),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _notesCtrl,
                  decoration: const InputDecoration(labelText: 'Cooking / delivery instructions'),
                ),
                const SizedBox(height: 14),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Payment Method', style: TextStyle(fontWeight: FontWeight.w700)),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          children: const <String>['cod', 'upi', 'online', 'card'].map((String m) {
                            return ChoiceChip(
                              label: Text(m.toUpperCase()),
                              selected: _paymentMethod == m,
                              onSelected: (_) => setState(() => _paymentMethod = m),
                            );
                          }).toList(),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      children: <Widget>[
                        _SummaryRow('Subtotal', formatCurrency(cart.subtotal, cart.currency)),
                        if (cart.discountAmount > 0)
                          _SummaryRow('Discount', '-${formatCurrency(cart.discountAmount, cart.currency)}', valueColor: ZabeatColors.emerald),
                        _SummaryRow('Taxes', formatCurrency(cart.taxAmount, cart.currency)),
                        _SummaryRow('Delivery Fee', formatCurrency(cart.deliveryFee, cart.currency)),
                        const Divider(height: 18),
                        _SummaryRow('Total', formatCurrency(cart.totalAmount, cart.currency), bold: true),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _placing ? null : _placeOrder,
                  child: _placing
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                      : Text('Place Order · ${formatCurrency(cart.totalAmount, cart.currency)}'),
                ),
              ],
            ),
    );
  }
}

class _SummaryRow extends StatelessWidget {
  const _SummaryRow(this.label, this.value, {this.bold = false, this.valueColor});
  final String label;
  final String value;
  final bool bold;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    final TextStyle style = TextStyle(
      fontWeight: bold ? FontWeight.w800 : FontWeight.w500,
      fontSize: bold ? 16 : 14,
      color: valueColor,
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: <Widget>[Text(label, style: style), Text(value, style: style)],
      ),
    );
  }
}
