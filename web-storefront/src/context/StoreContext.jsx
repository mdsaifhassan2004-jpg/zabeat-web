import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getAccessToken, getSessionExpiresAt, setAuthExpiredHandler, storeTokens, zabeatApi } from '../api.js';
import { ConfirmDialog } from '../components/Modal.jsx';

const StoreContext = createContext(null);

const EMPTY_HOME = {
  featuredRestaurants: [],
  nearbyRestaurants: [],
  recommendedRestaurants: [],
  popularDishes: [],
  categories: [],
  banners: [],
  specialOffers: [],
};

const EMPTY_CART = { items: [], restaurant: null, pricing: { subtotal: 0, totalAmount: 0, currency: 'INR' } };

export function StoreProvider({ children }) {
  const [publicConfig, setPublicConfig] = useState({
    currency: 'INR',
    enabledPaymentMethods: ['cod', 'upi', 'online', 'card'],
    onlinePaymentsConfigured: false,
  });
  const [user, setUser] = useState(null);
  const [home, setHome] = useState(EMPTY_HOME);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeError, setHomeError] = useState(null);
  const [recentlyOrdered, setRecentlyOrdered] = useState([]);
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState(null);
  const [cart, setCart] = useState(EMPTY_CART);
  const [orders, setOrders] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [favoriteRestaurantIds, setFavoriteRestaurantIds] = useState(() => new Set());
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  const userRef = useRef(user);
  userRef.current = user;
  const selectedAddrRef = useRef(selectedAddressId);
  selectedAddrRef.current = selectedAddressId;

  const toast = useCallback((message, type = 'ok') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const confirm = useCallback(({ title, message, confirmLabel = 'Confirm', danger = false }) => {
    return new Promise((resolve) => {
      setConfirmState({
        title,
        message,
        confirmLabel,
        danger,
        onConfirm: () => { setConfirmState(null); resolve(true); },
        onCancel: () => { setConfirmState(null); resolve(false); },
      });
    });
  }, []);

  const activeAddress = useMemo(() => {
    if (!addresses.length) return null;
    if (selectedAddressId) {
      const found = addresses.find((a) => a.id === selectedAddressId);
      if (found) return found;
    }
    return addresses.find((a) => a.is_default) || addresses[0];
  }, [addresses, selectedAddressId]);

  const clearUserState = useCallback(() => {
    setUser(null);
    setAddresses([]);
    setSelectedAddressId(null);
    setCart(EMPTY_CART);
    setOrders([]);
    setNotifications([]);
    setUnreadNotifications(0);
    setRecentlyOrdered([]);
    setFavoriteRestaurantIds(new Set());
  }, []);

  const [authModalSignal, setAuthModalSignal] = useState(0);

  const expireAndForceLogin = useCallback(async (msg = 'Your session expired. Please sign in again.') => {
    try { await zabeatApi.logout(); } catch { /* ignore */ }
    storeTokens(null);
    clearUserState();
    toast(msg, 'error');
    setAuthModalSignal((n) => n + 1);
  }, [clearUserState, toast]);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      if (userRef.current) {
        toast('Your session expired. Please sign in again.', 'error');
        setAuthModalSignal((n) => n + 1);
      }
      clearUserState();
    });
  }, [clearUserState, toast]);

  // Enforce automatic 10-minute client logout + wake-from-sleep check.
  useEffect(() => {
    if (!user) return;
    let timer = null;
    const checkExpiry = () => {
      const exp = getSessionExpiresAt();
      if (!exp) return;
      const remaining = exp - Date.now();
      if (remaining <= 0) {
        expireAndForceLogin();
      } else {
        clearTimeout(timer);
        timer = setTimeout(() => expireAndForceLogin(), remaining);
      }
    };
    checkExpiry();
    const onVis = () => { if (!document.hidden) checkExpiry(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [user, expireAndForceLogin]);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const cfg = await zabeatApi.getPublicConfig();
      setPublicConfig({
        currency: cfg.currency || 'INR',
        enabledPaymentMethods: Array.isArray(cfg.enabledPaymentMethods) && cfg.enabledPaymentMethods.length
          ? cfg.enabledPaymentMethods
          : ['cod'],
        onlinePaymentsConfigured: cfg.onlinePaymentsConfigured === true,
      });
    } catch { /* keep defaults */ }
  }, []);

  const refreshHome = useCallback(async (addrOverride) => {
    setHomeLoading(true);
    setHomeError(null);
    try {
      const addr = addrOverride ?? null;
      const res = await zabeatApi.getHome({
        lat: addr?.latitude ?? undefined,
        lng: addr?.longitude ?? undefined,
      });
      setHome({
        featuredRestaurants: res.featuredRestaurants || [],
        nearbyRestaurants: res.nearbyRestaurants || [],
        recommendedRestaurants: res.recommendedRestaurants || [],
        popularDishes: res.popularDishes || [],
        categories: res.categories || [],
        banners: res.banners || [],
        specialOffers: res.specialOffers || [],
      });
    } catch (err) {
      setHomeError(err.message);
    } finally {
      setHomeLoading(false);
    }
  }, []);

  const refreshAddresses = useCallback(async () => {
    try {
      const res = await zabeatApi.getAddresses();
      const list = res.addresses || [];
      setAddresses(list);
      setSelectedAddressId((prev) => {
        if (prev && list.some((a) => a.id === prev)) return prev;
        return (list.find((a) => a.is_default) || list[0])?.id || null;
      });
      return list;
    } catch { return []; }
  }, []);

  const refreshCart = useCallback(async (addrIdOverride) => {
    try {
      const id = addrIdOverride !== undefined ? addrIdOverride : selectedAddrRef.current;
      const res = await zabeatApi.getCart(id || undefined);
      if (res.cart) setCart(res.cart);
    } catch { /* ignore */ }
  }, []);

  const refreshOrders = useCallback(async () => {
    const res = await zabeatApi.getOrders();
    setOrders(res.orders || []);
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await zabeatApi.getNotifications();
      setNotifications(res.notifications || []);
      setUnreadNotifications(Number(res.unreadCount || 0));
    } catch { /* ignore */ }
  }, []);

  const refreshRecentlyOrdered = useCallback(async () => {
    try {
      const res = await zabeatApi.getRecentlyOrdered();
      setRecentlyOrdered(res.items || []);
    } catch { /* ignore */ }
  }, []);

  const refreshFavorites = useCallback(async () => {
    try {
      const res = await zabeatApi.getFavorites();
      const list = res.favorites || res.items || [];
      const restIds = new Set();
      list.forEach((f) => {
        const t = f.target_type || f.targetType;
        const id = f.target_id || f.targetId || f.id;
        if (t === 'restaurant' && id) restIds.add(id);
      });
      setFavoriteRestaurantIds(restIds);
    } catch { /* ignore */ }
  }, []);

  const refreshAllUserData = useCallback(async () => {
    await Promise.all([
      refreshAddresses(),
      refreshCart(),
      refreshOrders().catch(() => {}),
      refreshNotifications(),
      refreshRecentlyOrdered(),
      refreshFavorites(),
    ]);
  }, [refreshAddresses, refreshCart, refreshOrders, refreshNotifications, refreshRecentlyOrdered, refreshFavorites]);

  const restoreSession = useCallback(async () => {
    await refreshPublicConfig();
    if (getAccessToken()) {
      try {
        const res = await zabeatApi.getMe();
        setUser(res.user);
        await Promise.all([refreshHome(), refreshAllUserData()]);
        return;
      } catch {
        storeTokens(null);
        clearUserState();
      }
    }
    await refreshHome();
  }, [refreshPublicConfig, refreshHome, refreshAllUserData, clearUserState]);

  const selectActiveAddress = useCallback(async (addressId) => {
    setSelectedAddressId(addressId);
    const chosen = addresses.find((a) => a.id === addressId) || null;
    await Promise.all([refreshCart(addressId), refreshHome(chosen)]);
  }, [addresses, refreshCart, refreshHome]);

  const signOutUser = useCallback(async () => {
    try { await zabeatApi.logout(); } catch { /* ignore */ }
    storeTokens(null);
    clearUserState();
  }, [clearUserState]);

  const addToCartSmart = useCallback(async ({ foodItemId, quantity = 1, customizationIds = [], specialInstructions = '' }, onNeedAuth) => {
    if (!userRef.current) {
      onNeedAuth?.();
      toast('Sign in first to add items to your cart.');
      return false;
    }
    try {
      const res = await zabeatApi.addToCart({ foodItemId, quantity, customizationIds, specialInstructions });
      if (res.cart) setCart(res.cart);
      toast('Added to cart');
      return true;
    } catch (err) {
      if (err.code === 'CART_DIFFERENT_RESTAURANT') {
        const ok = await confirm({
          title: 'Start a new cart?',
          message: 'Your cart currently contains items from another restaurant. Clear it and add this dish instead?',
          confirmLabel: 'Replace Cart',
          danger: true,
        });
        if (!ok) return false;
        const res = await zabeatApi.addToCart({ foodItemId, quantity, customizationIds, specialInstructions, replaceCart: true });
        if (res.cart) setCart(res.cart);
        toast('Cart replaced with new dish');
        return true;
      }
      toast(err.message, 'error');
      return false;
    }
  }, [confirm, toast]);

  const toggleFavorite = useCallback(async (restaurantId, onNeedAuth) => {
    if (!userRef.current) {
      onNeedAuth?.();
      toast('Sign in to save favorite kitchens.');
      return;
    }
    const isFav = favoriteRestaurantIds.has(restaurantId);
    try {
      if (isFav) {
        await zabeatApi.removeFavorite({ targetType: 'restaurant', targetId: restaurantId });
        setFavoriteRestaurantIds((prev) => {
          const next = new Set(prev);
          next.delete(restaurantId);
          return next;
        });
        toast('Removed from favorites');
      } else {
        await zabeatApi.addFavorite({ targetType: 'restaurant', targetId: restaurantId });
        setFavoriteRestaurantIds((prev) => {
          const next = new Set(prev);
          next.add(restaurantId);
          return next;
        });
        toast('Saved to favorites');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }, [favoriteRestaurantIds, toast]);

  const cartCount = useMemo(
    () => (cart.items || []).reduce((sum, it) => sum + Number(it.quantity || 0), 0),
    [cart.items]
  );

  const value = {
    publicConfig,
    user,
    setUser,
    authModalSignal,
    home,
    homeLoading,
    homeError,
    recentlyOrdered,
    addresses,
    selectedAddressId,
    activeAddress,
    cart,
    setCart,
    cartCount,
    orders,
    notifications,
    unreadNotifications,
    favoriteRestaurantIds,
    toast,
    confirm,
    refreshHome,
    refreshAddresses,
    refreshCart,
    refreshOrders,
    refreshNotifications,
    refreshFavorites,
    refreshAllUserData,
    restoreSession,
    selectActiveAddress,
    signOutUser,
    addToCartSmart,
    toggleFavorite,
  };

  return (
    <StoreContext.Provider value={value}>
      {children}
      <div className="toast-root" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type === 'error' ? 'error' : ''}`}>{t.message}</div>
        ))}
      </div>
      {confirmState && <ConfirmDialog {...confirmState} />}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
