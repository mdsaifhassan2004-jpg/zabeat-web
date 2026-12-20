import { useEffect, useRef, useState } from 'react';
import { PAYMENT_METHOD_LABELS } from '../constants/data.js';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { AddressModal } from '../components/AddressModal.jsx';
import { Modal } from '../components/Modal.jsx';
import { makeIdempotencyKey, money, safeImg } from '../utils/format.js';

export function CartDrawer({ onClose, onNeedAuth, onOpenPayment, onTrackOrder }) {
  const {
    user,
    publicConfig,
    cart,
    setCart,
    addresses,
    selectedAddressId,
    activeAddress,
    refreshCart,
    refreshAddresses,
    refreshOrders,
    selectActiveAddress,
    confirm,
    toast,
  } = useStore();

  const [loading, setLoading] = useState(Boolean(user));
  const [couponInput, setCouponInput] = useState(cart.couponCode || '');
  const [notes, setNotes] = useState('');
  const [method, setMethod] = useState('cod');
  const [showAddrPicker, setShowAddrPicker] = useState(false);
  const [showNewAddr, setShowNewAddr] = useState(false);
  const [placedOrder, setPlacedOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const idemKeyRef = useRef(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    Promise.all([refreshCart(), refreshAddresses()]).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [user, refreshCart, refreshAddresses]);

  useEffect(() => {
    setCouponInput(cart.couponCode || '');
  }, [cart.couponCode]);

  const enabled = publicConfig.enabledPaymentMethods || ['cod'];
  const effectiveMethod = enabled.includes(method) ? method : (enabled[0] || 'cod');
  const items = cart.items || [];
  const p = cart.pricing || {};
  const currency = p.currency || publicConfig.currency;

  const handleClear = async () => {
    const ok = await confirm({ title: 'Clear Cart', message: 'Remove all items from your cart?', confirmLabel: 'Clear Cart', danger: true });
    if (!ok) return;
    await zabeatApi.clearCart();
    await refreshCart();
  };

  const handleQty = async (itemId, nextQty) => {
    try {
      if (nextQty <= 0) await zabeatApi.removeCartItem(itemId);
      else await zabeatApi.updateCartItem(itemId, nextQty);
      await refreshCart();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleCoupon = async (code) => {
    try {
      const res = await zabeatApi.applyCoupon(code);
      if (res.cart) setCart(res.cart);
      toast(code ? `Coupon "${code}" applied` : 'Coupon removed');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handlePlaceOrder = async () => {
    if (!activeAddress) { toast('Please add a delivery address first.', 'error'); return; }
    setBusy(true);
    if (!idemKeyRef.current) idemKeyRef.current = makeIdempotencyKey('web-ord');
    try {
      const res = await zabeatApi.placeOrder({
        addressId: activeAddress.id,
        paymentMethod: effectiveMethod,
        specialInstructions: notes.trim(),
        idempotencyKey: idemKeyRef.current,
      });
      idemKeyRef.current = null;
      await Promise.all([refreshCart(), refreshOrders().catch(() => {})]);
      if (effectiveMethod !== 'cod' && res.order.payment_status !== 'paid') {
        onClose?.();
        onOpenPayment?.(res.order, res.payment || null);
        return;
      }
      setPlacedOrder(res.order);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Cart and Checkout"
        onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
      >
        <div className="drawer-panel">
          <div className="modal-head">
            <h2>Cart & Checkout</h2>
            <button className="icon-btn" type="button" aria-label="Close Cart" onClick={onClose}>✕</button>
          </div>
          <div className="modal-body">
            {!user ? (
              <>
                <div className="empty-state">Please sign in to view your cart and place orders.</div>
                <button className="btn-primary" type="button" onClick={() => { onClose?.(); onNeedAuth?.(); }}>
                  Sign In / Register
                </button>
              </>
            ) : loading ? (
              <div className="empty-state">Loading cart...</div>
            ) : !items.length ? (
              <div className="empty-state-lg" style={{ padding: '36px 12px' }}>
                <h3>Your cart is empty</h3>
                <p className="muted">Explore halal kitchens and add dishes to place your order.</p>
              </div>
            ) : (
              <>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <strong className="accent-orange">{cart.restaurant?.name || 'Your Order'}</strong>
                  <button className="btn-ghost btn-sm" type="button" onClick={handleClear}>Clear Cart</button>
                </div>

                <div className="cart-items-box">
                  {items.map((it) => {
                    const custs = Array.isArray(it.customizations) ? it.customizations : [];
                    return (
                      <div key={it.id} className="cart-item-row">
                        <img className="cart-thumb" src={safeImg(it.imageUrl || it.image_url, '/order/assets/biryani.jpg')} alt={it.name} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="row-between">
                            <strong>{it.name}</strong>
                            <button className="icon-btn-sm" type="button" title="Remove item" onClick={() => handleQty(it.id, 0)}>✕</button>
                          </div>
                          {custs.length > 0 && (
                            <div className="muted" style={{ fontSize: '0.76rem' }}>
                              {custs.map((x) => x.optionName || x.option_name).filter(Boolean).join(', ')}
                            </div>
                          )}
                          {it.specialInstructions && (
                            <div className="muted" style={{ fontSize: '0.76rem', fontStyle: 'italic' }}>"{it.specialInstructions}"</div>
                          )}
                          <div className="row-between" style={{ marginTop: 6 }}>
                            <span className="price">{money(it.lineTotal ?? Number(it.unitPrice || 0) * Number(it.quantity || 1), currency)}</span>
                            <div className="qty-box">
                              <button type="button" onClick={() => handleQty(it.id, Number(it.quantity) - 1)}>−</button>
                              <span>{Number(it.quantity)}</span>
                              <button type="button" onClick={() => handleQty(it.id, Number(it.quantity) + 1)}>+</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="summary-box">
                  <div className="row-between">
                    <div>
                      <strong style={{ fontSize: '0.9rem' }}>{activeAddress ? `Deliver to ${activeAddress.label}` : 'No delivery address'}</strong>
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        {activeAddress ? `${activeAddress.line1}, ${activeAddress.city}, ${activeAddress.state} ${activeAddress.postal_code}` : 'Add an address to complete checkout'}
                      </div>
                    </div>
                    <button className="link-btn" type="button" onClick={() => (addresses.length ? setShowAddrPicker(true) : setShowNewAddr(true))}>
                      {activeAddress ? 'Change' : 'Add'}
                    </button>
                  </div>
                </div>

                <div className="coupon-row">
                  <input type="text" placeholder="Coupon / promo code" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} />
                  {cart.couponCode && (
                    <button className="btn-ghost btn-sm" type="button" onClick={() => handleCoupon('')}>Remove</button>
                  )}
                  <button className="btn-outline btn-sm" type="button" onClick={() => handleCoupon(couponInput.trim())}>Apply</button>
                </div>

                <div className="field">
                  <label>Cooking / delivery instructions</label>
                  <input type="text" maxLength={400} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Gate code, call on arrival, less spicy..." />
                </div>

                <div className="summary-box">
                  <strong style={{ display: 'block', marginBottom: 8 }}>Payment Method</strong>
                  <div className="pay-method-grid">
                    {enabled.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`pay-chip ${effectiveMethod === m ? 'active' : ''}`}
                        onClick={() => setMethod(m)}
                      >
                        {effectiveMethod === m ? '✓ ' : ''}{PAYMENT_METHOD_LABELS[m] || m.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {!publicConfig.onlinePaymentsConfigured && (
                    <p className="muted" style={{ margin: '8px 0 0', fontSize: '0.76rem' }}>
                      Note: Online gateway (UPI / Card) is currently unconfigured on the server — Cash on Delivery (COD) is active. Online options stay honest and return server setup status rather than faking payment.
                    </p>
                  )}
                </div>

                <div className="summary-box">
                  <div className="row-between"><span className="muted">Item Subtotal</span><span>{money(p.subtotal, currency)}</span></div>
                  {Number(p.discountAmount || 0) > 0 && (
                    <div className="row-between"><span className="muted">Coupon Discount</span><span className="accent-green">−{money(p.discountAmount, currency)}</span></div>
                  )}
                  <div className="row-between"><span className="muted">Delivery Fee</span><span>{money(p.deliveryFee || 0, currency)}</span></div>
                  <div className="row-between"><span className="muted">Taxes & Charges</span><span>{money(p.taxAmount || 0, currency)}</span></div>
                  {p.estimatedDeliveryMin && (
                    <div className="row-between"><span className="muted">Estimated Delivery</span><span>{p.estimatedDeliveryMin} min</span></div>
                  )}
                  <div className="row-between total-row"><strong>Total Payable</strong><strong className="price">{money(p.totalAmount, currency)}</strong></div>
                </div>

                <button className="btn-primary" type="button" disabled={!activeAddress || busy} onClick={handlePlaceOrder}>
                  Place Order · {money(p.totalAmount, currency)}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {showAddrPicker && (
        <Modal title="Select Delivery Address" onClose={() => setShowAddrPicker(false)}>
          <div className="stack-form">
            {addresses.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`addr-select-btn ${selectedAddressId === a.id ? 'active' : ''}`}
                onClick={async () => {
                  await selectActiveAddress(a.id);
                  setShowAddrPicker(false);
                }}
              >
                <strong>{a.label} · {a.recipient_name}</strong>
                <span className="muted">{`${a.line1}, ${a.city}, ${a.state} ${a.postal_code}`}</span>
              </button>
            ))}
            <button className="btn-outline" type="button" onClick={() => { setShowAddrPicker(false); setShowNewAddr(true); }}>+ Add New Address</button>
          </div>
        </Modal>
      )}

      {showNewAddr && <AddressModal onClose={() => setShowNewAddr(false)} />}

      {placedOrder && (
        <Modal title="Order Placed!" onClose={() => { setPlacedOrder(null); onClose?.(); }}>
          <div className="stack-form">
            <div className="accent-green" style={{ fontSize: '1.1rem', fontWeight: 800 }}>✓ Order Confirmed</div>
            <div className="summary-box">
              <div className="row-between"><span className="muted">Order ID</span><strong>{placedOrder.order_number}</strong></div>
              <div className="row-between"><span className="muted">Restaurant</span><span>{placedOrder.restaurant?.name || ''}</span></div>
              <div className="row-between"><span className="muted">Payment</span><span>{(placedOrder.payment_method || '').toUpperCase()}</span></div>
              <div className="row-between"><span className="muted">Total</span><strong className="price">{money(placedOrder.total_amount, placedOrder.currency || currency)}</strong></div>
            </div>
            <div className="action-row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn-ghost" type="button" onClick={() => { setPlacedOrder(null); onClose?.(); }}>Done</button>
              <button className="btn-primary" type="button" onClick={() => { const id = placedOrder.id; setPlacedOrder(null); onClose?.(); onTrackOrder?.(id); }}>
                Track Order
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
