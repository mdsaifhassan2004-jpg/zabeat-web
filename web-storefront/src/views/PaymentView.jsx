import { useState } from 'react';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { formatDateTime, humanizeStatus, money } from '../utils/format.js';

export function PaymentView({ paymentContext, onTrackOrder, onBackOrders }) {
  const { publicConfig, refreshOrders, toast } = useStore();
  const order = paymentContext?.order;
  const [intent, setIntent] = useState(paymentContext?.paymentIntent || null);
  const [viewState, setViewState] = useState(() => {
    const s = String(order?.payment_status || '').toLowerCase();
    if (s === 'paid' || s === 'succeeded') return 'succeeded';
    if (s === 'failed') return 'failed';
    return 'pending';
  });
  const [message, setMessage] = useState('');
  const [verifiedPaymentId, setVerifiedPaymentId] = useState('');
  const [busy, setBusy] = useState(false);

  if (!order) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>No payment selected</h2>
          <button className="btn-primary" type="button" onClick={onBackOrders}>View Orders</button>
        </div>
      </div>
    );
  }

  const providerName = (intent?.provider || (publicConfig.onlinePaymentsConfigured ? 'gateway' : 'unconfigured')).toUpperCase();
  const titles = {
    processing: 'Processing Payment...',
    pending: 'Payment Pending Verification',
    succeeded: 'Payment Successful',
    failed: 'Payment Failed or Cancelled',
  };
  const toneClass = viewState === 'succeeded' ? 'accent-green' : (viewState === 'failed' ? 'accent-danger' : 'accent-orange');

  const handleVerify = async () => {
    setBusy(true); setViewState('processing');
    try {
      const res = await zabeatApi.verifyPayment({ orderId: order.id, providerOrderId: intent?.providerOrderId });
      if (res.verified || String(res.status).toLowerCase() === 'succeeded') {
        setViewState('succeeded');
        setVerifiedPaymentId(res.payment?.provider_payment_id || '');
        setMessage('Payment verified by Zabeat server.');
      } else if (String(res.status).toLowerCase() === 'failed') {
        setViewState('failed');
        setMessage(res.reason || 'Payment failed.');
      } else {
        setViewState('pending');
        setMessage(res.reason || 'Awaiting gateway confirmation.');
      }
      await refreshOrders().catch(() => {});
    } catch (err) {
      setViewState('pending');
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async () => {
    setBusy(true); setViewState('processing');
    try {
      const res = await zabeatApi.retryPayment({
        orderId: order.id,
        paymentMethod: order.payment_method === 'cod' ? 'upi' : order.payment_method,
      });
      setIntent(res.payment || intent);
      setViewState('pending');
      setMessage('New payment attempt initialized. Complete checkout in your gateway and verify.');
      toast('Payment retry initialized');
    } catch (err) {
      setViewState('failed');
      setMessage(err.message);
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    try {
      await zabeatApi.cancelPayment({ orderId: order.id, reason: 'Cancelled by customer in web checkout' });
      setViewState('failed');
      setMessage('Payment attempt cancelled. You can retry anytime.');
      await refreshOrders().catch(() => {});
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container page-pad" style={{ maxWidth: 680 }}>
      <button className="btn-ghost btn-sm" type="button" style={{ marginBottom: 14 }} onClick={onBackOrders}>← Back to Orders</button>
      <div className="panel-card">
        <div style={{ textAlign: 'center', padding: '18px 0' }}>
          <div className={toneClass} style={{ fontSize: '2.4rem', marginBottom: 8 }}>
            {viewState === 'succeeded' ? '✓' : (viewState === 'failed' ? '✕' : '⧗')}
          </div>
          <h1 style={{ margin: '0 0 6px' }}>{titles[viewState]}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {message || 'Zabeat verifies every online payment strictly on the backend before marking it paid.'}
          </p>
        </div>

        <div className="summary-box">
          <h3 style={{ margin: '0 0 10px' }}>Payment Receipt & Order Details</h3>
          <div className="row-between"><span className="muted">Order Number</span><strong>{order.order_number || order.id}</strong></div>
          <div className="row-between"><span className="muted">Amount Payable</span><strong className="price">{money(order.total_amount, order.currency || publicConfig.currency)}</strong></div>
          <div className="row-between"><span className="muted">Payment Method</span><span>{(order.payment_method || '').toUpperCase()}</span></div>
          <div className="row-between"><span className="muted">Gateway</span><span>{providerName}</span></div>
          <div className="row-between"><span className="muted">Verification Status</span><span>{humanizeStatus(viewState)}</span></div>
          {intent?.providerOrderId && <div className="row-between"><span className="muted">Gateway Ref</span><span className="mono">{intent.providerOrderId}</span></div>}
          {verifiedPaymentId && <div className="row-between"><span className="muted">Payment ID</span><span className="mono">{verifiedPaymentId}</span></div>}
          {order.created_at && <div className="row-between"><span className="muted">Order Time</span><span>{formatDateTime(order.created_at)}</span></div>}
        </div>

        <div className="action-row" style={{ flexWrap: 'wrap', justifyContent: 'center', marginTop: 18 }}>
          {viewState !== 'succeeded' ? (
            <>
              <button className="btn-primary" type="button" disabled={busy} onClick={handleVerify}>Verify Payment Status</button>
              <button className="btn-outline" type="button" disabled={busy} onClick={handleRetry}>Retry Payment</button>
              <button className="btn-danger" type="button" disabled={busy} onClick={handleCancel}>Cancel Attempt</button>
            </>
          ) : (
            <button className="btn-primary" type="button" onClick={() => onTrackOrder?.(order.id)}>Track Your Order</button>
          )}
        </div>
      </div>
    </div>
  );
}
