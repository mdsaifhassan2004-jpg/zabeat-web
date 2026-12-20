import { useCallback, useEffect, useState } from 'react';
import { useStore } from './context/StoreContext.jsx';
import { AddressModal } from './components/AddressModal.jsx';
import { Modal } from './components/Modal.jsx';
import { AuthModal } from './views/AuthModal.jsx';
import { CartDrawer } from './views/CartDrawer.jsx';
import { HomeView } from './views/HomeView.jsx';
import { DiscoverView } from './views/DiscoverView.jsx';
import { RestaurantView } from './views/RestaurantView.jsx';
import { PaymentView } from './views/PaymentView.jsx';
import { OrdersView } from './views/OrdersView.jsx';
import { TrackingView } from './views/TrackingView.jsx';
import { NotificationsView } from './views/NotificationsView.jsx';
import { ProfileView } from './views/ProfileView.jsx';
import { money } from './utils/format.js';

function parseHashRoute() {
  const h = window.location.hash.replace(/^#/, '');
  if (!h || h === 'home') return { route: 'home', params: {} };
  if (h.startsWith('restaurant/')) return { route: 'restaurant', params: { id: decodeURIComponent(h.slice(11)) } };
  if (h.startsWith('tracking/')) return { route: 'tracking', params: { orderId: decodeURIComponent(h.slice(9)) } };
  if (['discover', 'orders', 'notifications', 'profile'].includes(h)) return { route: h, params: {} };
  return { route: 'home', params: {} };
}

export function App() {
  const {
    publicConfig,
    user,
    authModalSignal,
    addresses,
    selectedAddressId,
    activeAddress,
    cart,
    cartCount,
    unreadNotifications,
    restoreSession,
    selectActiveAddress,
    toast,
  } = useStore();

  const [nav, setNav] = useState(() => parseHashRoute());
  const [discoverFilters, setDiscoverFilters] = useState({
    query: '',
    cuisine: '',
    priceTier: '',
    minRating: '',
    halalVerified: false,
    openNow: false,
    sort: 'recommended',
    page: 1,
  });
  const [globalSearch, setGlobalSearch] = useState('');
  const [paymentContext, setPaymentContext] = useState(null);
  const [showAuth, setShowAuth] = useState(false);
  const [showCart, setShowCart] = useState(false);
  const [showLocPicker, setShowLocPicker] = useState(false);
  const [showAddAddr, setShowAddAddr] = useState(false);
  const [liteMotion, setLiteMotion] = useState(() => localStorage.getItem('zabeat_lite_motion') === '1');

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    if (authModalSignal > 0) setShowAuth(true);
  }, [authModalSignal]);

  useEffect(() => {
    document.body.classList.toggle('lite-motion', liteMotion);
    localStorage.setItem('zabeat_lite_motion', liteMotion ? '1' : '0');
  }, [liteMotion]);

  const navigate = useCallback((route, params = {}, updateHash = true) => {
    setNav({ route, params });
    if (updateHash) {
      let hash = `#${route}`;
      if (route === 'restaurant' && params.id) hash = `#restaurant/${encodeURIComponent(params.id)}`;
      if (route === 'tracking' && params.orderId) hash = `#tracking/${encodeURIComponent(params.orderId)}`;
      if (route === 'payment' && params.orderId) hash = `#payment/${encodeURIComponent(params.orderId)}`;
      if (window.location.hash !== hash) window.location.hash = hash;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onHash = () => setNav(parseHashRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const openDiscover = useCallback((overrides = {}) => {
    const next = { query: '', cuisine: '', page: 1, ...overrides };
    setDiscoverFilters((prev) => ({ ...prev, ...next }));
    setGlobalSearch(next.query || '');
    navigate('discover');
  }, [navigate]);

  const handleOpenPayment = useCallback((order, paymentIntent) => {
    setPaymentContext({ order, paymentIntent });
    navigate('payment', { orderId: order.id });
  }, [navigate]);

  const handleLocationClick = () => {
    if (!user) {
      setShowAuth(true);
      toast('Sign in to save and choose delivery addresses.');
      return;
    }
    if (!addresses.length) setShowAddAddr(true);
    else setShowLocPicker(true);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    openDiscover({ query: globalSearch.trim() });
  };

  const onNeedAuth = () => setShowAuth(true);
  const currency = cart.pricing?.currency || publicConfig.currency || 'INR';

  return (
    <>
      <div className="ambient-glow glow-a" aria-hidden="true" />
      <div className="ambient-glow glow-b" aria-hidden="true" />

      <header className="site-header">
        <div className="container nav-inner">
          <a href="#home" className="brand" aria-label="Zabeat Home" onClick={(e) => { e.preventDefault(); navigate('home'); }}>
            <span className="brand-mark">Z</span>
            <span className="brand-word">ZABEAT</span>
          </a>

          <button className="loc-btn hide-sm" type="button" title="Select delivery location" onClick={handleLocationClick}>
            <span className="accent-orange">📍</span>
            <span>{activeAddress ? `${activeAddress.label} · ${activeAddress.city}` : 'Select location'}</span>
            <span>▾</span>
          </button>

          <form className="nav-search-wrap" onSubmit={handleSearchSubmit}>
            <span className="search-icon" aria-hidden="true">⌕</span>
            <input
              type="text"
              inputMode="search"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search biryani, pizza, restaurants..."
              autoComplete="off"
              aria-label="Search restaurants and food items"
            />
            {globalSearch.trim() && (
              <button
                className="clear-search"
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setGlobalSearch('');
                  setDiscoverFilters((prev) => ({ ...prev, query: '', page: 1 }));
                }}
              >
                ✕
              </button>
            )}
          </form>

          <nav className="nav-actions" aria-label="Primary Navigation">
            <button className={`nav-chip hide-md ${nav.route === 'discover' ? 'active' : ''}`} type="button" onClick={() => navigate('discover')}>Explore</button>
            <button className={`nav-chip hide-md ${nav.route === 'orders' ? 'active' : ''}`} type="button" onClick={() => navigate('orders')}>Orders</button>
            <button className={`nav-chip icon-chip hide-sm ${nav.route === 'notifications' ? 'active' : ''}`} type="button" aria-label="Notifications" onClick={() => navigate('notifications')}>
              🔔 {unreadNotifications > 0 && <span className="mini-badge">{unreadNotifications}</span>}
            </button>
            <button className="nav-chip hide-sm" type="button" onClick={() => (user ? navigate('profile') : setShowAuth(true))}>
              {user ? (user.fullName || 'Account').split(' ')[0] : 'Sign In'}
            </button>
            <button className="cart-btn" type="button" aria-label="Open Cart" onClick={() => setShowCart(true)}>
              <span>Cart</span>
              <span className="cart-badge">{cartCount}</span>
            </button>
          </nav>
        </div>
      </header>

      <main className="app-main" aria-live="polite">
        {nav.route === 'home' && (
          <HomeView
            onOpenDiscover={openDiscover}
            onOpenRestaurant={(id) => navigate('restaurant', { id })}
            onNeedAuth={onNeedAuth}
          />
        )}
        {nav.route === 'discover' && (
          <DiscoverView
            filters={discoverFilters}
            setFilters={setDiscoverFilters}
            onOpenRestaurant={(id) => navigate('restaurant', { id })}
            onNeedAuth={onNeedAuth}
          />
        )}
        {nav.route === 'restaurant' && (
          <RestaurantView
            restaurantId={nav.params.id}
            onBack={() => navigate('home')}
            onNeedAuth={onNeedAuth}
            onOpenCart={() => setShowCart(true)}
          />
        )}
        {nav.route === 'orders' && (
          <OrdersView
            onNeedAuth={onNeedAuth}
            onTrackOrder={(orderId) => navigate('tracking', { orderId })}
            onOpenPayment={handleOpenPayment}
            onOpenCart={() => setShowCart(true)}
          />
        )}
        {nav.route === 'tracking' && (
          <TrackingView
            orderId={nav.params.orderId}
            onBack={() => navigate('orders')}
            onOpenPayment={handleOpenPayment}
            onOpenCart={() => setShowCart(true)}
          />
        )}
        {nav.route === 'payment' && (
          <PaymentView
            paymentContext={paymentContext}
            onTrackOrder={(orderId) => navigate('tracking', { orderId })}
            onBackOrders={() => navigate('orders')}
          />
        )}
        {nav.route === 'notifications' && (
          <NotificationsView
            onNeedAuth={onNeedAuth}
            onTrackOrder={(orderId) => navigate('tracking', { orderId })}
          />
        )}
        {nav.route === 'profile' && (
          <ProfileView
            onNeedAuth={onNeedAuth}
            onOpenRestaurant={(id) => navigate('restaurant', { id })}
            onNavigate={(r) => navigate(r)}
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div>
            <div className="brand" style={{ marginBottom: 6 }}>
              <span className="brand-mark">Z</span>
              <span className="brand-word">ZABEAT</span>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>Verified Halal food ordering web platform — live backend synced.</p>
          </div>
          <div className="footer-links">
            <label className="motion-toggle">
              <input type="checkbox" checked={liteMotion} onChange={(e) => setLiteMotion(e.target.checked)} />
              <span>Lite Motion</span>
            </label>
            <a href="#discover">Explore</a>
            <a href="#orders">Orders</a>
            <a href="#profile">Profile</a>
            <a href="/">Admin & Partner Portal →</a>
          </div>
        </div>
      </footer>

      {cartCount > 0 && nav.route !== 'payment' && (
        <button className="sticky-cart" type="button" onClick={() => setShowCart(true)}>
          <span>{cartCount} {cartCount === 1 ? 'item' : 'items'} · {money(cart.pricing?.totalAmount || 0, currency)}</span>
          <span>View Cart →</span>
        </button>
      )}

      <nav className="bottom-nav" aria-label="Mobile Navigation">
        <button type="button" className={`bnav-btn ${nav.route === 'home' ? 'active' : ''}`} onClick={() => navigate('home')}>
          <span>⌂</span><small>Home</small>
        </button>
        <button type="button" className={`bnav-btn ${nav.route === 'discover' ? 'active' : ''}`} onClick={() => navigate('discover')}>
          <span>⌕</span><small>Explore</small>
        </button>
        <button type="button" className="bnav-btn" onClick={() => setShowCart(true)}>
          <span>🛍</span><small>Cart {cartCount > 0 && <em>({cartCount})</em>}</small>
        </button>
        <button type="button" className={`bnav-btn ${nav.route === 'orders' ? 'active' : ''}`} onClick={() => navigate('orders')}>
          <span>▤</span><small>Orders</small>
        </button>
        <button type="button" className={`bnav-btn ${nav.route === 'profile' ? 'active' : ''}`} onClick={() => navigate('profile')}>
          <span>◉</span><small>Profile</small>
        </button>
      </nav>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
      {showCart && (
        <CartDrawer
          onClose={() => setShowCart(false)}
          onNeedAuth={onNeedAuth}
          onOpenPayment={handleOpenPayment}
          onTrackOrder={(orderId) => navigate('tracking', { orderId })}
        />
      )}
      {showLocPicker && (
        <Modal title="Select Delivery Location" onClose={() => setShowLocPicker(false)}>
          <div className="stack-form">
            {addresses.map((a) => (
              <button
                key={a.id}
                type="button"
                className={`addr-select-btn ${selectedAddressId === a.id ? 'active' : ''}`}
                onClick={async () => {
                  await selectActiveAddress(a.id);
                  setShowLocPicker(false);
                  toast('Delivery location updated');
                }}
              >
                <strong>{a.label} — {a.city}</strong>
                <span className="muted">{`${a.line1}, ${a.state} ${a.postal_code}`}</span>
              </button>
            ))}
            <button className="btn-outline" type="button" onClick={() => { setShowLocPicker(false); setShowAddAddr(true); }}>+ Add New Address</button>
          </div>
        </Modal>
      )}
      {showAddAddr && <AddressModal onClose={() => setShowAddAddr(false)} />}
    </>
  );
}
