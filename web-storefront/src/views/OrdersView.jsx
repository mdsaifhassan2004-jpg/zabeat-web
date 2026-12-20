import { useEffect, useState } from 'react';
import { ORDER_ACTIVE_STATUSES } from '../constants/data.js';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { OrderCard } from '../components/Cards.jsx';

export function OrdersView({ onNeedAuth, onTrackOrder, onOpenPayment, onOpenCart }) {
  const { user, orders, refreshOrders, refreshCart, toast } = useStore();
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(Boolean(user));
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    setError('');
    refreshOrders()
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [user, refreshOrders]);

  if (!user) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Sign in to view your orders</h2>
          <p className="muted">Track live orders, view receipts, cancel, review, or reorder past meals.</p>
          <button className="btn-primary" type="button" onClick={onNeedAuth}>Sign In / Register</button>
        </div>
      </div>
    );
  }

  const filtered = orders.filter((o) => {
    if (filter === 'active') return ORDER_ACTIVE_STATUSES.includes(o.status);
    if (filter === 'completed') return o.status === 'delivered';
    if (filter === 'cancelled') return ['cancelled', 'rejected', 'refunded'].includes(o.status);
    return true;
  });

  const handleOpenPay = async (orderId) => {
    try {
      const [d, pRes] = await Promise.all([
        zabeatApi.getOrderDetail(orderId),
        zabeatApi.getOrderPayments(orderId).catch(() => ({})),
      ]);
      const latestPay = (pRes.payments || [])[0];
      onOpenPayment?.(d.order, latestPay ? { provider: latestPay.provider, providerOrderId: latestPay.provider_order_id } : null);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleReorder = async (orderId) => {
    try {
      const res = await zabeatApi.reorder(orderId);
      await refreshCart();
      const addedCount = (res.added || []).length;
      const skippedCount = (res.skipped || []).length;
      toast(skippedCount ? `Added ${addedCount} available items (${skippedCount} unavailable skipped).` : `Added ${addedCount} items to cart!`);
      onOpenCart?.();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return (
    <div className="container page-pad">
      <div className="section-head">
        <div>
          <h1 style={{ margin: '0 0 4px' }}>My Orders</h1>
          <span className="sub">Real-time tracking, receipts, reorders & reviews</span>
        </div>
        <button className="btn-ghost btn-sm" type="button" onClick={async () => { await refreshOrders(); toast('Orders refreshed'); }}>↻ Refresh</button>
      </div>

      <div className="chip-row" style={{ marginBottom: 18 }}>
        {[['all', `All (${orders.length})`], ['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([k, lbl]) => (
          <button key={k} type="button" className={`filter-chip ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>{lbl}</button>
        ))}
      </div>

      {loading ? (
        <div className="empty-state">Loading orders...</div>
      ) : error ? (
        <div className="empty-state-lg"><h3>Could not load orders</h3><p className="muted">{error}</p></div>
      ) : filtered.length ? (
        <div className="orders-stack">
          {filtered.map((o) => (
            <OrderCard key={o.id} order={o} onTrack={onTrackOrder} onOpenPayment={handleOpenPay} onReorder={handleReorder} />
          ))}
        </div>
      ) : (
        <div className="empty-state-lg">
          <h3>No {filter === 'all' ? '' : `${filter} `}orders yet</h3>
          <p className="muted">When you place an order, you can track every step right here.</p>
        </div>
      )}
    </div>
  );
}
