import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'order_tracking_screen.dart';
import 'payment_screen.dart';
import 'profile_screen.dart';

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
  bool _applyingCoupon = false;
  String? _couponInlineError;
  String? _checkoutError;
  String _idempotencyKey = 'zbt_${DateTime.now().microsecondsSinceEpoch}';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
      }
    });
  }

  @override
  void dispose() {
    _couponCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  void _resetIdempotencyKey() {
    _idempotencyKey = 'zbt_${DateTime.now().microsecondsSinceEpoch}';
  }

  Future<void> _confirmClearCart() async {
    final bool? confirmed = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Clear Cart'),
        content: const Text('Remove all items from your cart?'),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Clear')),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.appState.clearCart();
      _resetIdempotencyKey();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _applyCoupon() async {
    final String code = _couponCtrl.text.trim();
    setState(() {
      _applyingCoupon = true;
      _couponInlineError = null;
    });
    try {
      await widget.appState.applyCouponCode(code.isEmpty ? null : code);
      _resetIdempotencyKey();
    } catch (e) {
      if (mounted) {
        setState(() => _couponInlineError = e.toString());
      }
    } finally {
      if (mounted) setState(() => _applyingCoupon = false);
    }
  }

  Future<void> _showAddressSelector() async {
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (BuildContext sheetCtx) {
        final List<AddressModel> addresses = widget.appState.addresses;
        final String? activeId = widget.appState.activeAddress?.id;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Select Delivery Address', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                const SizedBox(height: 10),
                if (addresses.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('No saved addresses yet. Add one below.'),
                  )
                else
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 260),
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: addresses.length,
                      itemBuilder: (_, int idx) {
                        final AddressModel a = addresses[idx];
                        final bool selected = a.id == activeId;
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            selected ? Icons.radio_button_checked : Icons.radio_button_off,
                            color: selected ? ZabeatColors.orange : ZabeatColors.textMuted,
                          ),
                          title: Text('${a.label} · ${a.recipientName}', style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text('${a.line1}, ${a.city}, ${a.state} ${a.postalCode}'),
                          onTap: () async {
                            Navigator.of(sheetCtx).pop();
                            await widget.appState.selectAddress(a.id);
                            _resetIdempotencyKey();
                          },
                        );
                      },
                    ),
                  ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      Navigator.of(sheetCtx).pop();
                      await showAddressFormDialog(context, widget.appState);
                      _resetIdempotencyKey();
                    },
                    icon: const Icon(Icons.add_location_alt_outlined),
                    label: const Text('Add New Address'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _placeOrder() async {
    final CartSummary cart = widget.appState.cart;
    if (cart.items.any((CartItemModel i) => !i.isAvailable)) {
      setState(() => _checkoutError = 'Remove unavailable items from your cart before placing the order.');
      return;
    }
    final AddressModel? addr = widget.appState.activeAddress;
    if (addr == null) {
      setState(() => _checkoutError = 'Please select or add a delivery address.');
      return;
    }

    setState(() {
      _placing = true;
      _checkoutError = null;
    });
    try {
      final ({OrderModel order, Map<String, dynamic>? payment}) placed =
          await widget.appState.api.placeOrderWithPayment(
        addressId: addr.id,
        paymentMethod: _paymentMethod,
        specialInstructions: _notesCtrl.text.trim(),
        idempotencyKey: _idempotencyKey,
      );
      final OrderModel order = placed.order;
      _resetIdempotencyKey();
      await widget.appState.refreshAll();
      if (!mounted) return;
      if (_paymentMethod != 'cod') {
        await Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => PaymentScreen(
              appState: widget.appState,
              order: order,
              paymentIntent: placed.payment,
            ),
          ),
        );
        return;
      }
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (BuildContext dlgCtx) => AlertDialog(
          title: const Row(
            children: <Widget>[
              Icon(Icons.check_circle, color: ZabeatColors.emerald),
              SizedBox(width: 8),
              Text('Order Placed!'),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Order ID: ${order.orderNumber}', style: const TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              if (order.restaurantName != null) Text('Restaurant: ${order.restaurantName}'),
              Text('Total Payable: ${formatCurrency(order.totalAmount, order.currency)}'),
              Text('Payment: ${order.paymentMethod.toUpperCase()}'),
            ],
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(dlgCtx).pop(),
              child: const Text('Done'),
            ),
            FilledButton(
              onPressed: () {
                Navigator.of(dlgCtx).pop();
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => OrderTrackingScreen(appState: widget.appState, orderId: order.id),
                  ),
                );
              },
              child: const Text('Track Order'),
            ),
          ],
        ),
      );
    } catch (e) {
      if (mounted) {
        setState(() => _checkoutError = e.toString());
      }
    } finally {
      if (mounted) setState(() => _placing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.appState,
      builder: (BuildContext context, _) {
        final CartSummary cart = widget.appState.cart;
        final AddressModel? addr = widget.appState.activeAddress;
        final double customizationTotal = cart.items.fold<double>(
          0,
          (double sum, CartItemModel i) => sum + (i.customizationTotal * i.quantity),
        );
        final double baseFoodSubtotal = (cart.subtotal - customizationTotal).clamp(0, cart.subtotal);
        final bool hasUnavailable = cart.items.any((CartItemModel i) => !i.isAvailable);

        return Scaffold(
          appBar: AppBar(
            title: Text(cart.itemCount > 0 ? 'Cart & Checkout (${cart.itemCount})' : 'Cart & Checkout'),
            actions: <Widget>[
              if (cart.items.isNotEmpty)
                IconButton(
                  tooltip: 'Clear cart',
                  onPressed: _placing ? null : _confirmClearCart,
                  icon: const Icon(Icons.delete_sweep_outlined),
                ),
            ],
          ),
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
                    ...cart.items.map(
                      (CartItemModel item) => Card(
                        margin: const EdgeInsets.only(bottom: 10),
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              ClipRRect(
                                borderRadius: BorderRadius.circular(10),
                                child: ZabeatNetworkImage(
                                  imageUrl: item.imageUrl,
                                  width: 60,
                                  height: 60,
                                  fallbackIcon: Icons.lunch_dining_outlined,
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: <Widget>[
                                    Row(
                                      children: <Widget>[
                                        VegIndicator(isVeg: item.isVeg),
                                        const SizedBox(width: 6),
                                        Expanded(
                                          child: Text(item.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                        ),
                                      ],
                                    ),
                                    if (item.customizations.isNotEmpty) ...<Widget>[
                                      const SizedBox(height: 3),
                                      Text(
                                        item.customizations
                                            .map((FoodCustomization c) => '${c.groupName}: ${c.optionName}')
                                            .join(' · '),
                                        style: const TextStyle(fontSize: 11, color: ZabeatColors.textMuted),
                                      ),
                                    ],
                                    if (item.specialInstructions.isNotEmpty) ...<Widget>[
                                      const SizedBox(height: 2),
                                      Text(
                                        'Note: ${item.specialInstructions}',
                                        style: const TextStyle(fontSize: 11, color: ZabeatColors.textMuted, fontStyle: FontStyle.italic),
                                      ),
                                    ],
                                    if (!item.isAvailable) ...<Widget>[
                                      const SizedBox(height: 4),
                                      const Text(
                                        'Unavailable — remove to checkout',
                                        style: TextStyle(fontSize: 11, color: ZabeatColors.danger, fontWeight: FontWeight.w700),
                                      ),
                                    ],
                                    const SizedBox(height: 6),
                                    Row(
                                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                      children: <Widget>[
                                        Text(
                                          formatCurrency(item.lineTotal, cart.currency),
                                          style: const TextStyle(fontWeight: FontWeight.w800),
                                        ),
                                        Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: <Widget>[
                                            IconButton(
                                              tooltip: 'Decrease quantity',
                                              icon: const Icon(Icons.remove_circle_outline, size: 20),
                                              onPressed: () {
                                                _resetIdempotencyKey();
                                                widget.appState.updateCartItemQuantity(item.id, item.quantity - 1);
                                              },
                                            ),
                                            Text('${item.quantity}', style: const TextStyle(fontWeight: FontWeight.w800)),
                                            IconButton(
                                              tooltip: 'Increase quantity',
                                              icon: const Icon(Icons.add_circle_outline, size: 20),
                                              onPressed: () {
                                                _resetIdempotencyKey();
                                                widget.appState.updateCartItemQuantity(item.id, item.quantity + 1);
                                              },
                                            ),
                                            IconButton(
                                              tooltip: 'Remove item',
                                              icon: const Icon(Icons.delete_outline, size: 20, color: ZabeatColors.danger),
                                              onPressed: () {
                                                _resetIdempotencyKey();
                                                widget.appState.updateCartItemQuantity(item.id, 0);
                                              },
                                            ),
                                          ],
                                        ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Card(
                      child: ListTile(
                        leading: const Icon(Icons.location_on_outlined, color: ZabeatColors.orangeDark),
                        title: Text(
                          addr != null ? 'Deliver to ${addr.label}' : 'No Delivery Address Selected',
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                        ),
                        subtitle: Text(
                          addr != null
                              ? <String>[
                                  addr.recipientName,
                                  addr.line1,
                                  if (addr.line2 != null && addr.line2!.isNotEmpty) addr.line2!,
                                  '${addr.city}, ${addr.state} ${addr.postalCode}',
                                  if (addr.landmark != null && addr.landmark!.isNotEmpty) 'Note: ${addr.landmark}',
                                ].join(' · ')
                              : 'Tap Change to select or add a delivery address.',
                          style: const TextStyle(fontSize: 12),
                        ),
                        trailing: TextButton(
                          onPressed: _showAddressSelector,
                          child: Text(addr != null ? 'Change' : 'Select'),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Row(
                              children: <Widget>[
                                Expanded(
                                  child: TextField(
                                    controller: _couponCtrl,
                                    decoration: const InputDecoration(hintText: 'Promo / coupon code'),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                FilledButton.tonal(
                                  onPressed: _applyingCoupon ? null : _applyCoupon,
                                  child: Text(_applyingCoupon ? '...' : 'Apply'),
                                ),
                              ],
                            ),
                            if (cart.couponCode != null && cart.couponError == null) ...<Widget>[
                              const SizedBox(height: 8),
                              Chip(
                                label: Text('Applied: ${cart.couponCode}'),
                                onDeleted: () {
                                  _resetIdempotencyKey();
                                  widget.appState.applyCouponCode(null);
                                },
                              ),
                            ],
                            if (_couponInlineError != null || cart.couponError != null) ...<Widget>[
                              const SizedBox(height: 8),
                              Text(
                                _couponInlineError ?? cart.couponError!,
                                style: const TextStyle(color: ZabeatColors.danger, fontSize: 12),
                              ),
                            ],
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
                              runSpacing: 8,
                              children: widget.appState.enabledPaymentMethods.map((String m) {
                                return ChoiceChip(
                                  showCheckmark: true,
                                  label: Text(m.toUpperCase()),
                                  selected: _paymentMethod == m,
                                  onSelected: (_) => setState(() => _paymentMethod = m),
                                );
                              }).toList(),
                            ),
                            if (!widget.appState.onlinePaymentsConfigured)
                              const Padding(
                                padding: EdgeInsets.only(top: 6),
                                child: Text(
                                  'Online payment gateway is not configured yet — Cash on Delivery (COD) is active.',
                                  style: TextStyle(fontSize: 11, color: ZabeatColors.textMuted),
                                ),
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
                            _SummaryRow('Food Subtotal', formatCurrency(baseFoodSubtotal, cart.currency)),
                            if (customizationTotal > 0)
                              _SummaryRow('Customizations & Add-ons', formatCurrency(customizationTotal, cart.currency)),
                            if (cart.discountAmount > 0)
                              _SummaryRow('Coupon Discount', '-${formatCurrency(cart.discountAmount, cart.currency)}', valueColor: ZabeatColors.emerald),
                            _SummaryRow('Taxes & Charges', formatCurrency(cart.taxAmount, cart.currency)),
                            _SummaryRow('Delivery Fee', formatCurrency(cart.deliveryFee, cart.currency)),
                            if (cart.estimatedDeliveryMin != null)
                              _SummaryRow('Estimated Delivery', '${cart.estimatedDeliveryMin} min'),
                            const Divider(height: 18),
                            _SummaryRow('Total Payable', formatCurrency(cart.totalAmount, cart.currency), bold: true),
                          ],
                        ),
                      ),
                    ),
                    if (_checkoutError != null) ...<Widget>[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: ZabeatColors.dangerSoft,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(_checkoutError!, style: const TextStyle(color: ZabeatColors.danger, fontSize: 12)),
                      ),
                    ],
                  ],
                ),
          bottomNavigationBar: cart.items.isEmpty
              ? null
              : SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                    child: FilledButton(
                      onPressed: (_placing || hasUnavailable) ? null : _placeOrder,
                      child: _placing
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : Text('Place Order · ${formatCurrency(cart.totalAmount, cart.currency)}'),
                    ),
                  ),
                ),
        );
      },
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
