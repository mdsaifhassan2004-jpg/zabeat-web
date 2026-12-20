import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';

class OrderTrackingScreen extends StatefulWidget {
  const OrderTrackingScreen({
    super.key,
    required this.appState,
    required this.orderId,
    this.enableLiveStream = true,
  });

  final ZabeatAppState appState;
  final String orderId;
  final bool enableLiveStream;

  @override
  State<OrderTrackingScreen> createState() => _OrderTrackingScreenState();
}

class _OrderTrackingScreenState extends State<OrderTrackingScreen> {
  OrderModel? _order;
  bool _loading = true;
  String? _error;
  bool _sseConnected = false;
  http.Client? _sseClient;
  StreamSubscription<String>? _sseSub;
  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _load();
    if (widget.enableLiveStream) {
      _connectLiveUpdates();
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _sseSub?.cancel();
    _sseClient?.close();
    super.dispose();
  }

  Future<void> _connectLiveUpdates() async {
    final String? token = widget.appState.api.client.tokens?.accessToken;
    if (token == null || token.isEmpty) {
      _startFallbackPolling();
      return;
    }
    try {
      final http.Client client = http.Client();
      _sseClient = client;
      final Uri uri = Uri.parse('${widget.appState.api.client.baseUrl}/api/orders/${widget.orderId}/events');
      final http.Request req = http.Request('GET', uri)
        ..headers['Authorization'] = 'Bearer $token'
        ..headers['Accept'] = 'text/event-stream';
      final http.StreamedResponse response = await client.send(req).timeout(const Duration(seconds: 6));
      if (response.statusCode != 200) {
        _startFallbackPolling();
        return;
      }
      if (mounted) setState(() => _sseConnected = true);
      _sseSub = response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .listen(
            (String line) {
              if (line.startsWith('data:')) {
                _load(silent: true);
              }
            },
            onError: (_) {
              if (mounted) setState(() => _sseConnected = false);
              _startFallbackPolling();
            },
            onDone: () {
              if (mounted) setState(() => _sseConnected = false);
              _startFallbackPolling();
            },
          );
    } catch (_) {
      if (mounted) setState(() => _sseConnected = false);
      _startFallbackPolling();
    }
  }

  void _startFallbackPolling() {
    if (_pollTimer != null) return;
    _pollTimer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted && (_order == null || _order!.isActive)) {
        _load(silent: true);
      }
    });
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final OrderModel order = await widget.appState.api.getOrderDetail(widget.orderId);
      final bool statusChanged = _order != null && _order!.status != order.status;
      if (mounted) setState(() => _order = order);
      if (statusChanged) {
        try {
          await widget.appState.refreshOrders();
        } catch (_) {}
      }
    } catch (e) {
      if (mounted && !silent) setState(() => _error = e.toString());
    } finally {
      if (mounted && !silent) setState(() => _loading = false);
    }
  }

  Future<void> _openCancelDialog() async {
    final String? reason = await showDialog<String>(
      context: context,
      builder: (_) => const _CancelReasonDialog(),
    );
    if (reason == null) return;
    try {
      final OrderModel updated = await widget.appState.api.cancelOrder(widget.orderId, reason);
      if (mounted) setState(() => _order = updated);
      await widget.appState.refreshOrders();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _openReviewDialog() async {
    await showDialog<void>(
      context: context,
      builder: (_) => _ReviewDialog(
        onSubmit: (int restRating, int delRating, String comment) async {
          try {
            await widget.appState.api.submitReview(
              orderId: widget.orderId,
              restaurantRating: restRating,
              deliveryRating: delRating,
              comment: comment,
            );
            _load();
          } catch (e) {
            if (mounted) {
              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
            }
          }
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final OrderModel? order = _order;
    final int currentIndex = order == null ? -1 : kOrderLifecycle.indexOf(order.status);

    return Scaffold(
      appBar: AppBar(
        title: Text(order?.orderNumber ?? 'Order Details'),
        actions: <Widget>[
          if (_sseConnected)
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 6),
              child: Chip(
                label: Text('Live', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: ZabeatColors.emerald)),
                backgroundColor: ZabeatColors.emeraldSoft,
                visualDensity: VisualDensity.compact,
              ),
            ),
          IconButton(tooltip: 'Refresh order', icon: const Icon(Icons.refresh), onPressed: _load),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || order == null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        Text(_error ?? 'Order not found', textAlign: TextAlign.center),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: _load, child: const Text('Retry')),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.all(16),
                    children: <Widget>[
                      _buildStatusCard(order),
                      if (order.deliveryOtp != null) ...<Widget>[
                        const SizedBox(height: 12),
                        _buildOtpCard(order.deliveryOtp!),
                      ],
                      if (order.partnerName != null) ...<Widget>[
                        const SizedBox(height: 12),
                        _buildPartnerCard(order),
                      ],
                      const SizedBox(height: 12),
                      _buildRestaurantAndAddressCard(order),
                      const SizedBox(height: 12),
                      _buildItemsAndBillingCard(order),
                      if (order.refunds.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 12),
                        _buildRefundsCard(order.refunds),
                      ],
                      const SizedBox(height: 16),
                      const Text('Order Timeline', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 8),
                      ...kOrderLifecycle.asMap().entries.map((MapEntry<int, String> entry) {
                        final bool reached = currentIndex >= entry.key;
                        return ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            reached ? Icons.check_circle : Icons.radio_button_unchecked,
                            color: reached ? ZabeatColors.emerald : ZabeatColors.textMuted,
                          ),
                          title: Text(
                            humanizeStatus(entry.value),
                            style: TextStyle(fontWeight: reached ? FontWeight.w700 : FontWeight.w400),
                          ),
                        );
                      }),
                      if (order.statusHistory.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 10),
                        const Text('Status Activity Log', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 6),
                        ...order.statusHistory.map(
                          (Map<String, dynamic> h) => Padding(
                            padding: const EdgeInsets.only(bottom: 6),
                            child: Text(
                              '${humanizeStatus(h['to_status'] as String? ?? '')} (${formatShortDate(h['created_at'] as String?)})'
                              '${(h['note'] as String? ?? '').isNotEmpty ? ' — ${h['note']}' : ''}',
                              style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                            ),
                          ),
                        ),
                      ],
                      const SizedBox(height: 14),
                      if (order.isCancellable)
                        OutlinedButton.icon(
                          onPressed: _openCancelDialog,
                          icon: const Icon(Icons.cancel_outlined, color: ZabeatColors.danger),
                          label: const Text('Cancel Order', style: TextStyle(color: ZabeatColors.danger)),
                        )
                      else if (order.isActive)
                        const Text(
                          'Cancellation is unavailable once the kitchen starts preparing your order.',
                          style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                        ),
                      if (order.status == 'delivered' && !order.hasReview)
                        FilledButton.icon(
                          onPressed: _openReviewDialog,
                          icon: const Icon(Icons.star_outline),
                          label: const Text('Rate & Review Order'),
                        ),
                    ],
                  ),
                ),
    );
  }

  Widget _buildStatusCard(OrderModel order) {
    final bool isBad = order.status == 'cancelled' || order.status == 'refunded';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              humanizeStatus(order.status),
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: isBad ? ZabeatColors.danger : ZabeatColors.emerald,
              ),
            ),
            const SizedBox(height: 4),
            Text('Order ID: ${order.orderNumber} · ${formatShortDate(order.createdAt)}'),
            Text('Payment: ${order.paymentMethod.toUpperCase()} (${humanizeStatus(order.paymentStatus)})'),
            if (order.estimatedDeliveryMin != null && order.isActive)
              Text('Estimated arrival: ~${order.estimatedDeliveryMin} min'),
          ],
        ),
      ),
    );
  }

  Widget _buildOtpCard(String otp) {
    return Card(
      color: ZabeatColors.saffronSoft,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: <Widget>[
            const Text('Delivery Verification OTP', style: TextStyle(fontWeight: FontWeight.w700, color: Color(0xFF995C06))),
            const SizedBox(height: 6),
            Text(otp, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: 6)),
            const SizedBox(height: 4),
            const Text('Share only with your delivery partner at handoff.', style: TextStyle(fontSize: 12)),
          ],
        ),
      ),
    );
  }

  Widget _buildPartnerCard(OrderModel order) {
    return Card(
      child: ListTile(
        leading: const CircleAvatar(child: Icon(Icons.delivery_dining)),
        title: Text(order.partnerName!),
        subtitle: Text(
          order.latestLocations.isNotEmpty
              ? 'Live GPS: ${order.latestLocations.first['latitude']}, ${order.latestLocations.first['longitude']}'
              : 'Phone: ${order.partnerPhone ?? 'Available on dispatch'}',
        ),
      ),
    );
  }

  Widget _buildRestaurantAndAddressCard(OrderModel order) {
    final Map<String, dynamic> addr = order.addressSnapshot;
    final String addrText = <String>[
      if ((addr['recipientName'] as String? ?? '').isNotEmpty) addr['recipientName'] as String,
      if ((addr['line1'] as String? ?? '').isNotEmpty) addr['line1'] as String,
      if ((addr['city'] as String? ?? '').isNotEmpty) addr['city'] as String,
      if ((addr['postalCode'] as String? ?? '').isNotEmpty) addr['postalCode'] as String,
    ].join(', ');

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('Restaurant & Delivery Details', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
            const SizedBox(height: 8),
            Text(order.restaurantName ?? 'Zabeat Partner', style: const TextStyle(fontWeight: FontWeight.w700)),
            if (order.restaurantAddress != null)
              Text(order.restaurantAddress!, style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
            if (order.restaurantPhone != null)
              Text('Phone: ${order.restaurantPhone}', style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
            if (addrText.isNotEmpty) ...<Widget>[
              const Divider(height: 16),
              const Text('Delivering to', style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
              Text(addrText, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildItemsAndBillingCard(OrderModel order) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('Ordered Items & Summary', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
            const SizedBox(height: 8),
            ...order.items.map(
              (Map<String, dynamic> i) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: <Widget>[
                    Expanded(child: Text('${i['quantity'] ?? 1}× ${i['item_name'] ?? ''}')),
                    Text(
                      formatCurrency(((i['line_total'] ?? i['unit_price'] ?? 0) as num).toDouble(), order.currency),
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
              ),
            ),
            const Divider(height: 16),
            _billRow('Subtotal', formatCurrency(order.subtotalAmount, order.currency)),
            if (order.discountAmount > 0)
              _billRow('Discount', '-${formatCurrency(order.discountAmount, order.currency)}'),
            _billRow('Taxes', formatCurrency(order.taxAmount, order.currency)),
            _billRow('Delivery Fee', formatCurrency(order.deliveryFee, order.currency)),
            const SizedBox(height: 4),
            _billRow('Total', formatCurrency(order.totalAmount, order.currency), bold: true),
          ],
        ),
      ),
    );
  }

  Widget _billRow(String label, String val, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: <Widget>[
          Text(label, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w500)),
          Text(val, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600)),
        ],
      ),
    );
  }

  Widget _buildRefundsCard(List<Map<String, dynamic>> refunds) {
    return Card(
      color: ZabeatColors.dangerSoft,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('Refund Status', style: TextStyle(fontWeight: FontWeight.w800, color: ZabeatColors.danger)),
            const SizedBox(height: 6),
            ...refunds.map(
              (Map<String, dynamic> r) => Text(
                '${humanizeStatus(r['status'] as String? ?? 'pending')} · ₹${r['amount']} — ${r['reason'] ?? ''}',
                style: const TextStyle(fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CancelReasonDialog extends StatefulWidget {
  const _CancelReasonDialog();

  @override
  State<_CancelReasonDialog> createState() => _CancelReasonDialogState();
}

class _CancelReasonDialogState extends State<_CancelReasonDialog> {
  final TextEditingController _customCtrl = TextEditingController();
  String _selected = 'Changed my mind';

  static const List<String> _presets = <String>[
    'Changed my mind',
    'Ordered by mistake',
    'Delivery time is too long',
    'Other',
  ];

  @override
  void dispose() {
    _customCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Cancel Order'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('Select a reason for cancellation:', style: TextStyle(fontSize: 13)),
            const SizedBox(height: 8),
            ..._presets.map(
              (String reason) => ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  _selected == reason ? Icons.radio_button_checked : Icons.radio_button_off,
                  color: _selected == reason ? ZabeatColors.orange : ZabeatColors.textMuted,
                ),
                title: Text(reason),
                onTap: () => setState(() => _selected = reason),
              ),
            ),
            if (_selected == 'Other')
              TextField(
                controller: _customCtrl,
                decoration: const InputDecoration(labelText: 'Reason'),
              ),
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Keep Order')),
        FilledButton(
          onPressed: () {
            final String finalReason = _selected == 'Other' && _customCtrl.text.trim().isNotEmpty
                ? _customCtrl.text.trim()
                : _selected;
            Navigator.of(context).pop(finalReason);
          },
          child: const Text('Confirm Cancel'),
        ),
      ],
    );
  }
}

class _ReviewDialog extends StatefulWidget {
  const _ReviewDialog({required this.onSubmit});
  final Future<void> Function(int restRating, int delRating, String comment) onSubmit;

  @override
  State<_ReviewDialog> createState() => _ReviewDialogState();
}

class _ReviewDialogState extends State<_ReviewDialog> {
  int _rest = 5;
  int _del = 5;
  final TextEditingController _commentCtrl = TextEditingController();

  @override
  void dispose() {
    _commentCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Rate your order'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          DropdownButtonFormField<int>(
            initialValue: _rest,
            decoration: const InputDecoration(labelText: 'Restaurant rating (1–5)'),
            items: <int>[5, 4, 3, 2, 1].map((int r) => DropdownMenuItem<int>(value: r, child: Text('$r ★'))).toList(),
            onChanged: (int? v) => setState(() => _rest = v ?? 5),
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<int>(
            initialValue: _del,
            decoration: const InputDecoration(labelText: 'Delivery rating (1–5)'),
            items: <int>[5, 4, 3, 2, 1].map((int r) => DropdownMenuItem<int>(value: r, child: Text('$r ★'))).toList(),
            onChanged: (int? v) => setState(() => _del = v ?? 5),
          ),
          const SizedBox(height: 10),
          TextField(controller: _commentCtrl, decoration: const InputDecoration(labelText: 'Comments (optional)')),
        ],
      ),
      actions: <Widget>[
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(
          onPressed: () {
            Navigator.of(context).pop();
            widget.onSubmit(_rest, _del, _commentCtrl.text.trim());
          },
          child: const Text('Submit'),
        ),
      ],
    );
  }
}
