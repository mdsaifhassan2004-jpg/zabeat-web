import { useCallback, useEffect, useState } from 'react';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { HalalBadge } from '../components/Cards.jsx';
import { CustomizeModal } from '../components/CustomizeModal.jsx';
import { formatDateTime, money, safeImg } from '../utils/format.js';

export function RestaurantView({ restaurantId, onBack, onNeedAuth, onOpenCart }) {
  const { publicConfig, user, favoriteRestaurantIds, toggleFavorite, addToCartSmart, toast } = useStore();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeCat, setActiveCat] = useState('all');
  const [customItem, setCustomItem] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await zabeatApi.getRestaurantDetail(restaurantId);
      setData(res);
      setActiveCat('all');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return <div className="container page-pad"><div className="empty-state">Loading restaurant menu...</div></div>;
  }
  if (error || !data?.restaurant) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Unable to load restaurant</h2>
          <p className="muted">{error || 'Restaurant not found'}</p>
          <button className="btn-primary" type="button" onClick={load}>Retry</button>
        </div>
      </div>
    );
  }

  const r = data.restaurant;
  const menu = data.menu || [];
  const reviews = data.reviews || [];
  const halal = r.halalVerification || {};
  const isVerified = halal.status === 'verified';
  const isFav = favoriteRestaurantIds.has(r.id);
  const visibleSections = activeCat === 'all' ? menu : menu.filter((sec) => sec.id === activeCat);

  const handleAdd = (item) => {
    if (!user) {
      onNeedAuth?.();
      toast('Sign in first to add items.');
      return;
    }
    if (Array.isArray(item.customizations) && item.customizations.length > 0) {
      setCustomItem(item);
    } else {
      addToCartSmart({ foodItemId: item.id, quantity: 1 }, onNeedAuth);
    }
  };

  return (
    <div className="container page-pad">
      <button className="btn-ghost btn-sm" type="button" style={{ marginBottom: 14 }} onClick={onBack}>← Back</button>

      <div className="rest-hero">
        <img className="rest-cover" src={safeImg(r.coverImageUrl || r.logoUrl, '/order/assets/thali.jpg')} alt={r.name} />
        <div className="rest-hero-overlay">
          <img className="rest-logo" src={safeImg(r.logoUrl || r.coverImageUrl, '/order/assets/biryani.jpg')} alt={r.name} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="badge-row">
              <HalalBadge status={halal.status} />
              <span className="badge-rating">★ {Number(r.ratingAvg || 0).toFixed(1)} ({Number(r.ratingCount || 0)})</span>
              <span className="badge-rating">{r.isAcceptingOrders === false ? 'Closed' : 'Open'}</span>
            </div>
            <h1 style={{ margin: '6px 0 4px' }}>{r.name}</h1>
            <p className="muted" style={{ margin: 0 }}>{r.description || ''}</p>
            <div className="muted" style={{ fontSize: '0.84rem', marginTop: 6 }}>
              {[r.addressLine1, r.city, r.state, r.postalCode].filter(Boolean).join(', ')} · ETA {r.estimatedDeliveryMin ?? r.avgPrepTimeMin ?? 35} min · Delivery {money(r.baseDeliveryFee ?? 0, publicConfig.currency)}
            </div>
            {isVerified && (halal.authority || halal.certificateNumber) && (
              <div className="halal-cert-note">
                Verified by {halal.authority || 'Zabeat Admin'}{halal.certificateNumber ? ` · Cert #${halal.certificateNumber}` : ''}
              </div>
            )}
          </div>
          <button
            className={`fav-btn static ${isFav ? 'active' : ''}`}
            type="button"
            aria-label="Favorite restaurant"
            onClick={() => toggleFavorite(r.id, onNeedAuth)}
          >
            {isFav ? '♥' : '♡'}
          </button>
        </div>
      </div>

      <div className="chip-row" style={{ margin: '20px 0 16px' }}>
        <button type="button" className={`filter-chip ${activeCat === 'all' ? 'active' : ''}`} onClick={() => setActiveCat('all')}>All</button>
        {menu.map((sec) => (
          <button key={sec.id} type="button" className={`filter-chip ${activeCat === sec.id ? 'active' : ''}`} onClick={() => setActiveCat(sec.id)}>
            {sec.name} ({(sec.items || []).length})
          </button>
        ))}
      </div>

      {menu.length ? visibleSections.map((sec) => (
        <section key={sec.id} style={{ marginBottom: 28 }}>
          <h2 style={{ margin: '0 0 12px' }}>{sec.name}</h2>
          <div className="menu-grid">
            {(sec.items || []).map((it) => {
              const avail = it.isAvailable ?? (it.is_available === 1 || it.is_available === true);
              const isVeg = Boolean(it.isVeg ?? it.is_veg);
              const hasCust = Array.isArray(it.customizations) && it.customizations.length > 0;
              return (
                <article key={it.id} className="menu-item-card">
                  <img src={safeImg(it.imageUrl || it.image_url, '/order/assets/biryani.jpg')} alt={it.name} loading="lazy" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="badge-row">
                      <span className={`badge-veg ${isVeg ? 'veg' : 'nonveg'}`}>{isVeg ? 'Veg' : 'Non-Veg'}</span>
                      <HalalBadge status={it.halalStatus || it.halal_status} />
                      {hasCust && <span className="muted" style={{ fontSize: '0.75rem' }}>Customizable</span>}
                    </div>
                    <h3 style={{ margin: '6px 0 2px' }}>{it.name}</h3>
                    <p className="muted" style={{ margin: '0 0 8px', fontSize: '0.84rem' }}>{it.description || ''}</p>
                    <div className="row-between">
                      <span className="price">{money(it.price, publicConfig.currency)}</span>
                      <button className="btn-add" type="button" disabled={!avail} onClick={() => handleAdd(it)}>
                        {avail ? (hasCust ? 'Customize + Add' : '+ Add') : 'Sold out'}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )) : <div className="empty-state">Menu coming soon. This kitchen has not added dishes yet.</div>}

      <section style={{ marginTop: 32 }}>
        <h2>Customer Reviews ({reviews.length})</h2>
        {reviews.length ? reviews.map((rv) => (
          <div key={rv.id} className="summary-box" style={{ marginBottom: 10 }}>
            <div className="row-between">
              <strong>{rv.customer_name || 'Verified Customer'}</strong>
              <span className="badge-rating">★ {rv.restaurant_rating}/5</span>
            </div>
            {rv.comment && <p style={{ margin: '6px 0 4px' }}>{rv.comment}</p>}
            <div className="muted" style={{ fontSize: '0.76rem' }}>{formatDateTime(rv.created_at)}</div>
          </div>
        )) : <div className="empty-state">No reviews yet. Be the first to review after delivery!</div>}
      </section>

      {customItem && (
        <CustomizeModal
          item={customItem}
          onClose={() => setCustomItem(null)}
          onNeedAuth={onNeedAuth}
          onAdded={onOpenCart}
        />
      )}
    </div>
  );
}
