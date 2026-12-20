import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import 'order_tracking_screen.dart';

enum _PayViewState { processing, pending, succeeded, failed }

class PaymentScreen extends StatefulWidget {
  const PaymentScreen({
    super.key,
    required this.appState,
    required this.order,
    this.paymentIntent,
  });

  final ZabeatAppState appState;
  final OrderModel order;
  final Map<String, dynamic>? paymentIntent;

  @override
  State<PaymentScreen> createState() => _PaymentScreenState();
}

class _PaymentScreenState extends State<PaymentScreen> {
  late _PayViewState _viewState;
  Map<String, dynamic>? _currentIntent;
  String? _statusMessage;
  bool _busy = false;
  String? _verifiedPaymentId;

  @override
  void initState() {
    super.initState();
    _currentIntent = widget.paymentIntent;
    final String initialStatus = widget.order.paymentStatus.toLowerCase();
    if (initialStatus == 'paid' || initialStatus == 'succeeded') {
      _viewState = _PayViewState.succeeded;
    } else if (initialStatus == 'failed') {
      _viewState = _PayViewState.failed;
    } else {
      _viewState = _PayViewState.pending;
    }
  }

  String get _providerName => (_currentIntent?['provider'] as String? ?? 'razorpay').toUpperCase();
  String? get _providerOrderId => _currentIntent?['providerOrderId'] as String?;

  Future<void> _checkVerification() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _viewState = _PayViewState.processing;
      _statusMessage = null;
    });
    try {
      final Map<String, dynamic> res = await widget.appState.api.verifyPayment(
        orderId: widget.order.id,
        providerOrderId: _providerOrderId,
      );
      if (!mounted) return;
      final bool verified = res['verified'] == true;
      final String status = (res['status'] as String? ?? 'pending').toLowerCase();
      setState(() {
        if (verified || status == 'succeeded') {
          _viewState = _PayViewState.succeeded;
          final Map<String, dynamic>? pay = res['payment'] as Map<String, dynamic>?;
          _verifiedPaymentId = pay?['provider_payment_id'] as String?;
          _statusMessage = 'Payment verified by Zabeat server.';
        } else if (status == 'failed') {
          _viewState = _PayViewState.failed;
          _statusMessage = res['reason'] as String? ?? 'Payment failed.';
        } else {
          _viewState = _PayViewState.pending;
          _statusMessage = res['reason'] as String? ?? 'Awaiting gateway confirmation.';
        }
      });
      await widget.appState.refreshOrders();
    } catch (e) {
      if (mounted) {
        setState(() {
          _viewState = _PayViewState.pending;
          _statusMessage = e.toString();
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelAttempt() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.appState.api.cancelPayment(
        orderId: widget.order.id,
        reason: 'Cancelled by customer in checkout',
      );
      if (!mounted) return;
      setState(() {
        _viewState = _PayViewState.failed;
        _statusMessage = 'Payment was cancelled. You can retry anytime.';
      });
      await widget.appState.refreshOrders();
    } catch (e) {
      if (mounted) {
        setState(() => _statusMessage = e.toString());
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _retryPayment() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _viewState = _PayViewState.processing;
      _statusMessage = null;
    });
    try {
      final Map<String, dynamic> res = await widget.appState.api.retryPayment(
        orderId: widget.order.id,
        paymentMethod: widget.order.paymentMethod == 'cod' ? 'upi' : widget.order.paymentMethod,
      );
      if (!mounted) return;
      setState(() {
        _currentIntent = res['payment'] as Map<String, dynamic>?;
        _viewState = _PayViewState.pending;
        _statusMessage = 'New payment session initialized. Complete payment and verify status.';
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _viewState = _PayViewState.failed;
          _statusMessage = e.toString();
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Payment')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: <Widget>[
          _buildStatusBanner(),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  const Text('Payment Receipt & Order Details', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                  const Divider(height: 20),
                  _ReceiptRow('Order ID', widget.order.orderNumber),
                  if (widget.order.restaurantName != null) _ReceiptRow('Restaurant', widget.order.restaurantName!),
                  _ReceiptRow('Method', widget.order.paymentMethod.toUpperCase()),
                  _ReceiptRow('Gateway', _providerName),
                  if (_providerOrderId != null) _ReceiptRow('Gateway Order Ref', _providerOrderId!),
                  if (_verifiedPaymentId != null) _ReceiptRow('Transaction Ref', _verifiedPaymentId!),
                  _ReceiptRow('Amount', formatCurrency(widget.order.totalAmount, widget.order.currency)),
                  _ReceiptRow('Status', _viewState.name.toUpperCase()),
                ],
              ),
            ),
          ),
          if (_statusMessage != null) ...<Widget>[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _viewState == _PayViewState.failed ? ZabeatColors.dangerSoft : ZabeatColors.orangeSoft,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                _statusMessage!,
                style: TextStyle(
                  fontSize: 13,
                  color: _viewState == _PayViewState.failed ? ZabeatColors.danger : ZabeatColors.textPrimary,
                ),
              ),
            ),
          ],
          const SizedBox(height: 20),
          if (_viewState == _PayViewState.processing)
            const Center(child: CircularProgressIndicator())
          else if (_viewState == _PayViewState.pending) ...<Widget>[
            FilledButton.icon(
              onPressed: _busy ? null : _checkVerification,
              icon: const Icon(Icons.verified_outlined),
              label: const Text('Verify Payment Status'),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              onPressed: _busy ? null : _cancelAttempt,
              child: const Text('Cancel Payment'),
            ),
          ] else if (_viewState == _PayViewState.failed) ...<Widget>[
            FilledButton.icon(
              onPressed: _busy ? null : _retryPayment,
              icon: const Icon(Icons.refresh_rounded),
              label: const Text('Retry Payment'),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Back to Cart'),
            ),
          ] else ...<Widget>[
            FilledButton.icon(
              onPressed: () => Navigator.of(context).pushReplacement(
                MaterialPageRoute<void>(
                  builder: (_) => OrderTrackingScreen(appState: widget.appState, orderId: widget.order.id),
                ),
              ),
              icon: const Icon(Icons.delivery_dining_outlined),
              label: const Text('Track Your Order'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildStatusBanner() {
    switch (_viewState) {
      case _PayViewState.processing:
        return const Card(
          child: Padding(
            padding: EdgeInsets.all(20),
            child: Column(
              children: <Widget>[
                CircularProgressIndicator(),
                SizedBox(height: 12),
                Text('Processing Payment...', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                SizedBox(height: 4),
                Text('Verifying transaction securely with Zabeat server.', style: TextStyle(color: ZabeatColors.textMuted)),
              ],
            ),
          ),
        );
      case _PayViewState.succeeded:
        return const Card(
          child: Padding(
            padding: EdgeInsets.all(20),
            child: Column(
              children: <Widget>[
                Icon(Icons.check_circle_rounded, size: 52, color: ZabeatColors.emerald),
                SizedBox(height: 10),
                Text('Payment Successful', style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
                SizedBox(height: 4),
                Text('Your payment is confirmed and your order is being prepared.', style: TextStyle(color: ZabeatColors.textMuted)),
              ],
            ),
          ),
        );
      case _PayViewState.failed:
        return const Card(
          child: Padding(
            padding: EdgeInsets.all(20),
            child: Column(
              children: <Widget>[
                Icon(Icons.error_outline_rounded, size: 52, color: ZabeatColors.danger),
                SizedBox(height: 10),
                Text('Payment Failed or Cancelled', style: TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
                SizedBox(height: 4),
                Text('No worries — you can retry payment safely without duplicate charges.', textAlign: TextAlign.center, style: TextStyle(color: ZabeatColors.textMuted)),
              ],
            ),
          ),
        );
      case _PayViewState.pending:
        return const Card(
          child: Padding(
            padding: EdgeInsets.all(20),
            child: Column(
              children: <Widget>[
                Icon(Icons.hourglass_top_rounded, size: 48, color: ZabeatColors.orangeDark),
                SizedBox(height: 10),
                Text('Payment Pending Verification', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                SizedBox(height: 4),
                Text(
                  'Complete payment in the gateway checkout and tap Verify Payment Status.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: ZabeatColors.textMuted),
                ),
              ],
            ),
          ),
        );
    }
  }
}

class _ReceiptRow extends StatelessWidget {
  const _ReceiptRow(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: <Widget>[
          Text(label, style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 13)),
          Flexible(
            child: Text(value, textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
          ),
        ],
      ),
    );
  }
}
