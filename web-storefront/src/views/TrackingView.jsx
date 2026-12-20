import { useCallback, useEffect, useState } from 'react';
import { ORDER_STEPS } from '../constants/data.js';
import { subscribeOrderEvents, zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { Modal } from '../components/Modal.jsx';
import { formatDateTime, humanizeStatus, money } from '../utils/format.js';

export function TrackingView({ orderId, onBack, onOpenPayment, onOpenCart }) {
  const { publicConfig, refreshCart, refreshOrders, toast } = useStore();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [liveMode, setLiveMode] = useState('Live Updates');
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showReview, setShowReview] = useState(false);
  const [restRating, setRestRating] = useState(5);
  const [delivRating, setDelivRating] = useState(5);
  const [comment, setComment] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await zabeatApi.getOrderDetail(orderId);
      setOrder(res.order);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    load();
    let pollTimer = null;
    const unsub = subscribeOrderEvents(orderId, {
      onEvent: () => load(),
      onError: () => {
        setLiveMode('Auto-refresh');
        if (!pollTimer) pollTimer = setInterval(load, 6000);
      },
    });
    return () => {
      unsub();
      clearInterval(pollTimer);
    };
  }, [orderId, load]);

  if (loading) return <div className="container page-pad"><div className="empty-state">Loading order tracking...</div></div>;
  if (error || !order) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Could not load order</h2>
          <p className="muted">{error || 'Order not found'}</p>
          <button className="btn-primary" type="button" onClick={load}>Retry</button>
        </div>
      </div>
    );
  }

  const addr = order.addressSnapshot || {};
  const items = order.items || [];
  const history = order.statusHistory || [];
  const rest = order.restaurant || {};
  const partner = order.deliveryPartner || null;
  const currency = order.currency || publicConfig.currency;

  const canCancel = ['pending', 'placed', 'confirmed'].includes(order.status);
  const canReview = order.status === 'delivered' && !order.review;
  const needsPay = order.payment_method !== 'cod' && order.payment_status !== 'paid' && !['cancelled', 'refunded'].includes(order.status);
  const stepIdx = order.status === 'pending' || order.status === 'confirmed'
    ? 0
    : order.status === 'partner_assigned'
      ? 3
      : ORDER_STEPS.findIndex((s) => s.key === order.status);

  const handleCancelSubmit = async (e) => {
    e.preventDefault();
    try {
      await zabeatApi.cancelOrder(order.id, cancelReason.trim());
      await refreshOrders().catch(() => {});
      toast('Order cancelled');
      setShowCancel(false);
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    try {
      await zabeatApi.submitReview(order.id, {
        restaurantRating: Number(restRating),
        deliveryRating: partner ? Number(delivRating) : undefined,
        comment: comment.trim(),
      });
      toast('Thank you for your review!');
      setShowReview(false);
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return (
    <div className="container page-pad" style={{ maxWidth: 900 }}>
      <div className="row-between" style={{ marginBottom: 14 }}>
        <button className="btn-ghost btn-sm" type="button" onClick={onBack}>← Back to Orders</button>
        <div className="action-row">
          <span className="badge-halal">● {liveMode}</span>
          <button className="btn-ghost btn-sm" type="button" onClick={load}>↻</button>
        </div>
      </div>

      <div className="panel-card" style={{ marginBottom: 16 }}>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: '0 0 4px' }}>{order.order_number}</h1>
            <div className="muted">{formatDateTime(order.created_at)} · {rest.name || ''}</div>
          </div>
          <span className={`status-pill status-${order.status}`} style={{ fontSize: '0.9rem' }}>{humanizeStatus(order.status)}</span>
        </div>

        {order.deliveryOtp && (
          <div className="otp-handoff-box">
            <div>
              <strong>Delivery Verification OTP</strong>
              <div className="muted" style={{ fontSize: '0.8rem' }}>Share this 6-digit code only when your order arrives.</div>
            </div>
            <span className="otp-code-pill">{order.deliveryOtp}</span>
          </div>
        )}

        {!['cancelled', 'rejected', 'refunded'].includes(order.status) ? (
          <div className="timeline-steps">
            {ORDER_STEPS.map((st, idx) => (
              <div key={st.key} className={`t-step ${idx <= stepIdx ? 'done' : ''} ${idx === stepIdx ? 'current' : ''}`}>
                <span className="t-dot">{idx < stepIdx ? '✓' : idx + 1}</span>
                <span>{st.label}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="inline-error" style={{ marginTop: 14 }}>
            Order {humanizeStatus(order.status)}{order.cancel_reason ? `: ${order.cancel_reason}` : ''}
          </div>
        )}

        <div className="action-row" style={{ marginTop: 16, flexWrap: 'wrap' }}>
          {needsPay && (
            <button className="btn-primary btn-sm" type="button" onClick={() => onOpenPayment?.(order, order.payments?.[0] ? { provider: order.payments[0].provider, providerOrderId: order.payments[0].provider_order_id } : null)}>
              Complete / Verify Payment
            </button>
          )}
          {canCancel && <button className="btn-danger btn-sm" type="button" onClick={() => setShowCancel(true)}>Cancel Order</button>}
          {canReview && <button className="btn-outline btn-sm" type="button" onClick={() => setShowReview(true)}>★ Rate & Review</button>}
          <button
            className="btn-ghost btn-sm"
            type="button"
            onClick={async () => {
              try {
                const r = await zabeatApi.reorder(order.id);
                await refreshCart();
                toast(`Added ${(r.added || []).length} items to cart`);
                onOpenCart?.();
              } catch (err) { toast(err.message, 'error'); }
            }}
          >
            Reorder Items
          </button>
        </div>
      </div>

      <div className="profile-grid">
        <section className="panel-card">
          <h2 style={{ margin: '0 0 12px' }}>Order Items</h2>
          {items.map((it) => (
            <div key={it.id} className="row-between" style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div>
                <strong>{it.quantity}× {it.item_name}</strong>
                {Array.isArray(it.selectedCustomizations) && it.selectedCustomizations.length > 0 && (
                  <div className="muted" style={{ fontSize: '0.76rem' }}>
                    {it.selectedCustomizations.map((c) => c.optionName || c.option_name).filter(Boolean).join(', ')}
                  </div>
                )}
              </div>
              <span>{money(it.line_total ?? Number(it.unit_price) * Number(it.quantity), currency)}</span>
            </div>
          ))}
          <div style={{ marginTop: 12 }}>
            <div className="row-between"><span className="muted">Subtotal</span><span>{money(order.subtotal, currency)}</span></div>
            {Number(order.discount_amount || 0) > 0 && <div className="row-between"><span className="muted">Discount</span><span className="accent-green">−{money(order.discount_amount, currency)}</span></div>}
            <div className="row-between"><span className="muted">Delivery</span><span>{money(order.delivery_fee || 0, currency)}</span></div>
            <div className="row-between"><span className="muted">Tax</span><span>{money(order.tax_amount || 0, currency)}</span></div>
            <div className="row-between total-row"><strong>Total</strong><strong className="price">{money(order.total_amount, currency)}</strong></div>
          </div>
          <div className="muted" style={{ marginTop: 10, fontSize: '0.82rem' }}>
            Payment: {(order.payment_method || '').toUpperCase()} · {humanizeStatus(order.payment_status)}
          </div>
        </section>

        <section className="panel-card">
          <h2 style={{ margin: '0 0 12px' }}>Delivery & History</h2>
          <div className="summary-box" style={{ marginBottom: 10 }}>
            <strong>{rest.name || 'Restaurant'}</strong>
            <div className="muted" style={{ fontSize: '0.82rem' }}>{[rest.address_line1, rest.city].filter(Boolean).join(', ')}</div>
            {rest.phone && <div className="muted" style={{ fontSize: '0.82rem' }}>Phone: {rest.phone}</div>}
          </div>
          <div className="summary-box" style={{ marginBottom: 10 }}>
            <strong>Delivering To</strong>
            <div className="muted" style={{ fontSize: '0.82rem' }}>{[addr.recipient_name, addr.line1, addr.city, addr.state, addr.postal_code].filter(Boolean).join(', ')}</div>
          </div>
          {partner && (
            <div className="summary-box" style={{ marginBottom: 10 }}>
              <strong>Delivery Partner</strong>
              <div className="muted" style={{ fontSize: '0.82rem' }}>{partner.full_name} · {partner.vehicle_type || ''} {partner.vehicle_number || ''}</div>
              {partner.phone && <div className="muted" style={{ fontSize: '0.82rem' }}>Phone: {partner.phone}</div>}
            </div>
          )}
          <h3 style={{ margin: '14px 0 8px' }}>Status Timeline</h3>
          {history.length ? history.map((h, i) => (
            <div key={i} className="row-between" style={{ padding: '5px 0', fontSize: '0.82rem' }}>
              <span><strong>{humanizeStatus(h.to_status)}</strong>{h.note ? ` · ${h.note}` : ''}</span>
              <span className="muted">{formatDateTime(h.created_at)}</span>
            </div>
          )) : <div className="muted">No transitions logged yet.</div>}
        </section>
      </div>

      {showCancel && (
        <Modal title="Cancel Order" onClose={() => setShowCancel(false)}>
          <form className="stack-form" onSubmit={handleCancelSubmit}>
            <div className="field">
              <label>Reason for cancellation *</label>
              <textarea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Changed my mind / ordered by mistake..." required />
            </div>
            <button className="btn-danger" type="submit">Confirm Cancellation</button>
          </form>
        </Modal>
      )}

      {showReview && (
        <Modal title="Rate & Review Your Order" onClose={() => setShowReview(false)}>
          <form className="stack-form" onSubmit={handleReviewSubmit}>
            <div className="field">
              <label>Restaurant Rating (1–5) *</label>
              <select value={restRating} onChange={(e) => setRestRating(e.target.value)}>
                <option value={5}>5 ★ — Excellent</option>
                <option value={4}>4 ★ — Great</option>
                <option value={3}>3 ★ — Good</option>
                <option value={2}>2 ★ — Fair</option>
                <option value={1}>1 ★ — Poor</option>
              </select>
            </div>
            {partner && (
              <div className="field">
                <label>Delivery Rating (1–5)</label>
                <select value={delivRating} onChange={(e) => setDelivRating(e.target.value)}>
                  {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}
                </select>
              </div>
            )}
            <div className="field">
              <label>Comment</label>
              <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Share your feedback..." />
            </div>
            <button className="btn-primary" type="submit">Submit Review</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
