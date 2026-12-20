// Zabeat Web API Client — Strict 1:1 contract match with existing /api/* backend endpoints.
const ACCESS_KEY = 'zabeat_sf_access';
const REFRESH_KEY = 'zabeat_sf_refresh';
const SESSION_EXP_KEY = 'zabeat_sf_session_exp';

let refreshInFlight = null;
let onAuthExpiredHandler = null;

export function setAuthExpiredHandler(fn) {
  onAuthExpiredHandler = fn;
}

export function getAccessToken() {
  return localStorage.getItem(ACCESS_KEY) || '';
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_KEY) || '';
}

export function getSessionExpiresAt() {
  const raw = Number(localStorage.getItem(SESSION_EXP_KEY) || 0);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function storeTokens(tokens) {
  if (!tokens) {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(SESSION_EXP_KEY);
    return;
  }
  if (tokens.accessToken) localStorage.setItem(ACCESS_KEY, tokens.accessToken);
  if (tokens.refreshToken) localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
  const expMs = tokens.sessionExpiresAt
    ? new Date(tokens.sessionExpiresAt).getTime()
    : Date.now() + Number(tokens.expiresIn || 600) * 1000;
  if (Number.isFinite(expMs) && expMs > 0) {
    localStorage.setItem(SESSION_EXP_KEY, String(expMs));
  }
}

async function tryRefresh() {
  // Single-flight refresh guard prevents concurrent 401 calls from invalidating rotated refresh tokens.
  if (refreshInFlight) return refreshInFlight;
  const rt = getRefreshToken();
  if (!rt) {
    storeTokens(null);
    onAuthExpiredHandler?.();
    return false;
  }
  refreshInFlight = fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ refreshToken: rt }),
  })
    .then(async (res) => {
      if (!res.ok) {
        storeTokens(null);
        onAuthExpiredHandler?.();
        return false;
      }
      const data = await res.json();
      storeTokens(data.tokens);
      return true;
    })
    .catch(() => {
      return false;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export async function apiRequest(path, { method = 'GET', body, headers = {}, retryOn401 = true } = {}) {
  const reqHeaders = { Accept: 'application/json', ...headers };
  const token = getAccessToken();
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders['Content-Type'] = 'application/json; charset=utf-8';

  let res;
  try {
    res = await fetch(path, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error('Unable to connect to the Zabeat server. Please check your connection.');
    err.status = 0;
    err.code = 'NETWORK_ERROR';
    throw err;
  }

  if (res.status === 401 && retryOn401 && !path.startsWith('/api/auth/')) {
    if (getRefreshToken()) {
      const ok = await tryRefresh();
      if (ok) return apiRequest(path, { method, body, headers, retryOn401: false });
    } else {
      storeTokens(null);
      onAuthExpiredHandler?.();
    }
  }

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code || 'HTTP_ERROR';
    err.details = data?.error?.details;
    throw err;
  }
  return data;
}

function buildQuery(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const q = sp.toString();
  return q ? `?${q}` : '';
}

export const zabeatApi = {
  // Public config & Home
  getPublicConfig: () => apiRequest('/api/config/public'),
  getHome: ({ lat, lng } = {}) => apiRequest(`/api/home${buildQuery({ lat, lng })}`),
  getServiceAreas: ({ state, city } = {}) => apiRequest(`/api/service-areas${buildQuery({ state, city })}`),

  // Auth & Profile
  register: ({ fullName, email, phone, password }) =>
    apiRequest('/api/auth/register', {
      method: 'POST',
      body: { fullName, ...(email ? { email } : {}), phone, password, role: 'customer' },
      retryOn401: false,
    }),
  login: ({ identifier, password }) =>
    apiRequest('/api/auth/login', {
      method: 'POST',
      body: { identifier, password },
      retryOn401: false,
    }),
  requestOtp: ({ destination, purpose }) =>
    apiRequest('/api/auth/otp/request', {
      method: 'POST',
      body: { destination, purpose },
      retryOn401: false,
    }),
  verifyOtp: ({ destination, purpose, code }) =>
    apiRequest('/api/auth/otp/verify', {
      method: 'POST',
      body: { destination, purpose, code },
      retryOn401: false,
    }),
  forgotPassword: (destination) =>
    apiRequest('/api/auth/password/forgot', {
      method: 'POST',
      body: { destination },
      retryOn401: false,
    }),
  resetPassword: ({ destination, code, newPassword }) =>
    apiRequest('/api/auth/password/reset', {
      method: 'POST',
      body: { destination, code, newPassword },
      retryOn401: false,
    }),
  changePassword: ({ currentPassword, newPassword, destination, otpCode }) =>
    apiRequest('/api/auth/password/change', {
      method: 'POST',
      body: { currentPassword, newPassword, destination, otpCode },
    }),
  logout: () =>
    apiRequest('/api/auth/logout', {
      method: 'POST',
      body: { refreshToken: getRefreshToken() },
      retryOn401: false,
    }),
  getMe: () => apiRequest('/api/auth/me'),
  updateProfile: (payload) => apiRequest('/api/auth/me', { method: 'PATCH', body: payload }),
  uploadAvatar: ({ fileName, mimeType, dataBase64 }) =>
    apiRequest('/api/uploads', {
      method: 'POST',
      body: { purpose: 'avatar', fileName, mimeType, dataBase64 },
    }),

  // Discovery & Restaurants
  searchRestaurants: (opts = {}) =>
    apiRequest(`/api/restaurants${buildQuery({
      q: opts.query,
      cuisine: opts.cuisine,
      priceTier: opts.priceTier,
      minRating: opts.minRating,
      halalVerified: opts.halalVerified ? 'true' : undefined,
      openNow: opts.openNow ? 'true' : undefined,
      sort: opts.sort || 'recommended',
      page: opts.page || 1,
      limit: opts.limit || 12,
      lat: opts.lat,
      lng: opts.lng,
    })}`),
  getRestaurantDetail: (id) => apiRequest(`/api/restaurants/${encodeURIComponent(id)}`),
  getRecentlyOrdered: () => apiRequest('/api/customers/recently-ordered'),

  // Addresses
  getAddresses: () => apiRequest('/api/addresses'),
  addAddress: (payload) => apiRequest('/api/addresses', { method: 'POST', body: payload }),
  updateAddress: (id, payload) =>
    apiRequest(`/api/addresses/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload }),
  deleteAddress: (id) => apiRequest(`/api/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Cart & Coupon
  getCart: (addressId) => apiRequest(`/api/cart${buildQuery({ addressId })}`),
  addToCart: ({ foodItemId, quantity = 1, customizationIds = [], specialInstructions = '', replaceCart = false }) =>
    apiRequest('/api/cart/items', {
      method: 'POST',
      body: { foodItemId, quantity, customizationIds, specialInstructions, replaceCart },
    }),
  updateCartItem: (itemId, quantity) =>
    apiRequest(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: 'PATCH', body: { quantity } }),
  removeCartItem: (itemId) =>
    apiRequest(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),
  applyCoupon: (code) => apiRequest('/api/cart/coupon', { method: 'POST', body: { code: code || null } }),
  clearCart: () => apiRequest('/api/cart', { method: 'DELETE' }),

  // Orders (sends Idempotency-Key HTTP header cleanly)
  placeOrder: ({ addressId, paymentMethod, specialInstructions = '', idempotencyKey }) =>
    apiRequest('/api/orders', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: { addressId, paymentMethod, specialInstructions },
    }),
  getOrders: (params = {}) => apiRequest(`/api/orders${buildQuery(params)}`),
  getOrderDetail: (orderId) => apiRequest(`/api/orders/${encodeURIComponent(orderId)}`),
  cancelOrder: (orderId, reason) =>
    apiRequest(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST', body: { reason } }),
  reorder: (orderId) =>
    apiRequest(`/api/orders/${encodeURIComponent(orderId)}/reorder`, { method: 'POST' }),
  submitReview: (orderId, { restaurantRating, deliveryRating, comment = '' }) =>
    apiRequest(`/api/orders/${encodeURIComponent(orderId)}/review`, {
      method: 'POST',
      body: {
        restaurantRating,
        ...(deliveryRating ? { deliveryRating } : {}),
        comment,
      },
    }),

  // Payments (server-verified only; never fakes success)
  getOrderPayments: (orderId) => apiRequest(`/api/payments/order/${encodeURIComponent(orderId)}`),
  verifyPayment: ({ orderId, providerOrderId, providerPaymentId, signature }) =>
    apiRequest('/api/payments/verify', {
      method: 'POST',
      body: {
        orderId,
        ...(providerOrderId ? { providerOrderId } : {}),
        ...(providerPaymentId ? { providerPaymentId } : {}),
        ...(signature ? { signature } : {}),
      },
    }),
  retryPayment: ({ orderId, paymentMethod }) =>
    apiRequest('/api/payments/retry', {
      method: 'POST',
      body: { orderId, ...(paymentMethod ? { paymentMethod } : {}) },
    }),
  cancelPayment: ({ orderId, reason }) =>
    apiRequest('/api/payments/cancel', {
      method: 'POST',
      body: { orderId, ...(reason ? { reason } : {}) },
    }),

  // Notifications
  getNotifications: () => apiRequest('/api/notifications'),
  markNotificationRead: (id) =>
    apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: () => apiRequest('/api/notifications/read-all', { method: 'POST' }),

  // Favorites, Support & Privacy
  getFavorites: () => apiRequest('/api/favorites'),
  addFavorite: ({ targetType, targetId }) =>
    apiRequest('/api/favorites', { method: 'POST', body: { targetType, targetId } }),
  removeFavorite: ({ targetType, targetId }) =>
    apiRequest(`/api/favorites/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`, { method: 'DELETE' }),
  getSupportTickets: () => apiRequest('/api/support/tickets'),
  createSupportTicket: ({ subject, message, orderId }) =>
    apiRequest('/api/support/tickets', {
      method: 'POST',
      body: { subject, message, ...(orderId ? { orderId } : {}) },
    }),
  getConsents: () => apiRequest('/api/me/consents'),
  recordConsent: ({ consentType, granted, policyVersion = '1.0' }) =>
    apiRequest('/api/me/consents', { method: 'POST', body: { consentType, granted, policyVersion } }),
  exportMyData: () => apiRequest('/api/me/export'),
  requestAccountDeletion: (reason = '') =>
    apiRequest('/api/me/delete-request', { method: 'POST', body: reason ? { reason } : {} }),
};

// Fetch-based SSE subscriber so Authorization Bearer header is sent securely.
export function subscribeOrderEvents(orderId, { onEvent, onError }) {
  const controller = new AbortController();
  const token = getAccessToken();
  (async () => {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/events`, {
        headers: {
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        onError?.(new Error(`SSE stream returned ${res.status}`));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const dataLine = chunk
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine.slice(5).trim());
            onEvent?.(payload);
          } catch {
            /* ignore keepalive or malformed frame */
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') onError?.(err);
    }
  })();
  return () => controller.abort();
}
