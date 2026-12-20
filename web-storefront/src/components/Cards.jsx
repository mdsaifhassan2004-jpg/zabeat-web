import { useStore } from '../context/StoreContext.jsx';
import { formatDateTime, humanizeStatus, money, safeImg } from '../utils/format.js';

export function HalalBadge({ status }) {
  if (status !== 'verified') return null;
  return <span className="badge-halal">✓ Halal Verified</span>;
}

export function RestaurantCard({ restaurant: r, fallbackImg = '/order/assets/thali.jpg', onOpen, onNeedAuth }) {
  const { publicConfig, favoriteRestaurantIds, toggleFavorite } = useStore();
  const halalStatus = r.halalVerification?.status || r.halal_status || 'unverified';
  const img = safeImg(r.coverImageUrl || r.logoUrl || r.cover_image_url || r.logo_url, fallbackImg);
  const rating = Number(r.ratingAvg ?? r.rating_avg ?? 0).toFixed(1);
  const count = Number(r.ratingCount ?? r.rating_count ?? 0);
  const eta = r.estimatedDeliveryMin ?? r.avgPrepTimeMin ?? 35;
  const fee = r.estimatedDeliveryFee ?? r.baseDeliveryFee ?? r.base_delivery_fee ?? 0;
  const cuisines = Array.isArray(r.cuisineTypes) ? r.cuisineTypes.slice(0, 2).join(' · ') : '';
  const isOpen = r.isAcceptingOrders ?? (r.is_accepting_orders !== 0);
  const isFav = favoriteRestaurantIds.has(r.id);

  return (
    <article
      className={`rest-card ${isOpen ? '' : 'card-closed'}`}
      onClick={() => onOpen?.(r.id)}
    >
      <div className="card-media">
        <img src={img} alt={r.name} loading="lazy" />
        <button
          className={`fav-btn ${isFav ? 'active' : ''}`}
          type="button"
          aria-label={isFav ? 'Remove favorite' : 'Save favorite'}
          onClick={(e) => { e.stopPropagation(); toggleFavorite(r.id, onNeedAuth); }}
        >
          {isFav ? '♥' : '♡'}
        </button>
        {!isOpen && <span className="closed-pill">Closed</span>}
      </div>
      <div className="card-body">
        <div className="badge-row">
          <HalalBadge status={halalStatus} />
          <span className="badge-rating">★ {rating}{count ? ` (${count})` : ''}</span>
        </div>
        <h3>{r.name}</h3>
        <p className="muted">{cuisines || r.city || 'Freshly prepared'}</p>
        <div className="card-foot">
          <span className="muted">{eta} min · {money(fee, publicConfig.currency)} delivery</span>
          <button className="btn-add" type="button" onClick={(e) => { e.stopPropagation(); onOpen?.(r.id); }}>Menu</button>
        </div>
      </div>
    </article>
  );
}

export function DishCard({ dish: d, idx = 0, onNeedAuth }) {
  const { publicConfig, addToCartSmart } = useStore();
  const fallbacks = ['/order/assets/biryani.jpg', '/order/assets/kebab.jpg', '/order/assets/pizza.jpg', '/order/assets/momos.jpg'];
  const img = safeImg(d.imageUrl || d.image_url, fallbacks[idx % fallbacks.length]);
  const halalStatus = d.halalStatus || d.halal_status || d.halal_status_snapshot || d.restaurant_halal_status || 'unverified';
  const isVeg = d.isVeg ?? (d.is_veg === 1 || d.is_veg === true);
  const avail = d.isAvailable ?? (d.is_available === undefined ? true : (d.is_available === 1 || d.is_available === true));
  const name = d.name || d.item_name || 'Dish';
  const itemId = d.id || d.food_item_id || '';
  const price = d.price ?? d.unit_price ?? 0;

  return (
    <article className="dish-card">
      <div className="card-media"><img src={img} alt={name} loading="lazy" /></div>
      <div className="card-body">
        <div className="badge-row">
          <HalalBadge status={halalStatus} />
          <span className={`badge-veg ${isVeg ? 'veg' : 'nonveg'}`}>{isVeg ? 'Veg' : 'Non-Veg'}</span>
        </div>
        <h3>{name}</h3>
        <p className="muted">{d.restaurant_name || d.restaurantName || ''}</p>
        <div className="card-foot">
          <span className="price">{money(price, publicConfig.currency)}</span>
          <button
            className="btn-add"
            type="button"
            disabled={!avail || !itemId}
            onClick={(e) => {
              e.stopPropagation();
              addToCartSmart({ foodItemId: itemId, quantity: 1 }, onNeedAuth);
            }}
          >
            {avail ? '+ Add' : 'Sold out'}
          </button>
        </div>
      </div>
    </article>
  );
}

export function OrderCard({ order: o, onTrack, onOpenPayment, onReorder }) {
  const { publicConfig } = useStore();
  const status = String(o.status || '');
  const payStatus = String(o.payment_status || '');
  const itemCount = Array.isArray(o.items) ? o.items.reduce((s, i) => s + Number(i.quantity || 1), 0) : 0;
  const img = safeImg(o.restaurant_logo_url, '/order/assets/biryani.jpg');
  const needsPayment = o.payment_method !== 'cod' && payStatus !== 'paid' && status !== 'cancelled' && status !== 'refunded';

  return (
    <article className="order-card">
      <div className="order-card-head">
        <img className="order-thumb" src={img} alt={o.restaurant_name || 'Restaurant'} loading="lazy" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row-between">
            <strong>{o.order_number || o.id}</strong>
            <span className={`status-pill status-${status}`}>{humanizeStatus(status)}</span>
          </div>
          <div className="muted">{o.restaurant_name || 'Kitchen'} · {itemCount} {itemCount === 1 ? 'item' : 'items'}</div>
          <div className="muted" style={{ fontSize: '0.78rem' }}>{formatDateTime(o.created_at)}</div>
        </div>
      </div>
      <div className="order-card-foot">
        <div>
          <strong className="price">{money(o.total_amount, o.currency || publicConfig.currency)}</strong>
          <span className="muted" style={{ marginLeft: 8, fontSize: '0.78rem' }}>
            {(o.payment_method || '').toUpperCase()} · {humanizeStatus(payStatus)}
          </span>
        </div>
        <div className="action-row">
          {needsPayment && (
            <button className="btn-outline btn-sm" type="button" onClick={() => onOpenPayment?.(o.id)}>Payment</button>
          )}
          <button className="btn-ghost btn-sm" type="button" onClick={() => onReorder?.(o.id)}>Reorder</button>
          <button className="btn-primary btn-sm" type="button" onClick={() => onTrack?.(o.id)}>Details & Track</button>
        </div>
      </div>
    </article>
  );
}
