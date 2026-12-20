import { apiRequest, getStoredTokens, clearStoredTokens } from './api.js';
import { state, setState } from './state.js';
import { el, clear, toast } from './components/ui.js';
import { renderAuthView } from './views/authView.js';
import { renderAdminDashboard } from './views/adminDashboard.js';
import { renderAdminCustomers } from './views/adminCustomers.js';
import { renderAdminRestaurants } from './views/adminRestaurants.js';
import { renderAdminDelivery } from './views/adminDelivery.js';
import { renderAdminOrders } from './views/adminOrders.js';
import { renderAdminCatalog } from './views/adminCatalog.js';
import { renderAdminFinance } from './views/adminFinance.js';
import { renderAdminMarketing } from './views/adminMarketing.js';
import { renderAdminOperations } from './views/adminOperations.js';
import { renderRestaurantPortal } from './views/restaurantPortal.js';
import { renderDeliveryPortal } from './views/deliveryPortal.js';

const ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', section: 'Overview', render: renderAdminDashboard },
  { id: 'orders', label: 'Orders', section: 'Operations', render: renderAdminOrders },
  { id: 'restaurants', label: 'Restaurants & Halal', section: 'Operations', render: renderAdminRestaurants },
  { id: 'delivery', label: 'Delivery Partners', section: 'Operations', render: renderAdminDelivery },
  { id: 'customers', label: 'Customers', section: 'Operations', render: renderAdminCustomers },
  { id: 'catalog', label: 'Food & Categories', section: 'Catalog', render: renderAdminCatalog },
  { id: 'finance', label: 'Finance & Reports', section: 'Business', render: renderAdminFinance },
  { id: 'marketing', label: 'Coupons & Campaigns', section: 'Business', render: renderAdminMarketing },
  { id: 'operations', label: 'Support, Roles & Audit', section: 'Platform', render: renderAdminOperations },
];

const PARTNER_NAV = {
  restaurant_owner: [{ id: 'restaurant_portal', label: 'Restaurant Console', section: 'Partner', render: renderRestaurantPortal }],
  delivery_partner: [{ id: 'delivery_portal', label: 'Delivery Console', section: 'Partner', render: renderDeliveryPortal }],
};

function getNavForRole(role) {
  if (role === 'super_admin' || role === 'admin') return ADMIN_NAV;
  return PARTNER_NAV[role] || [];
}

async function bootstrap() {
  const root = document.getElementById('app');
  try {
    const pub = await apiRequest('/api/config/public', { retryOn401: false });
    setState({ publicConfig: pub });
  } catch { /* ignore */ }

  const { accessToken } = getStoredTokens();
  if (!accessToken) {
    renderAuthView(root, bootstrap);
    return;
  }

  try {
    const me = await apiRequest('/api/auth/me');
    setState({
      user: me.user,
      restaurants: me.restaurants || [],
      deliveryPartner: me.deliveryPartner || null,
    });
    const navItems = getNavForRole(me.user.role);
    if (navItems.length === 0) {
      clear(root);
      root.appendChild(el('div', { className: 'auth-panel', style: { minHeight: '100vh' } }, [
        el('div', { className: 'auth-card' }, [
          el('h2', { text: 'Customer Account' }),
          el('p', { text: 'Customer ordering is available in the Zabeat Web App (/order). Use a Restaurant Owner, Delivery Partner, or Admin account to access this operations console.' }),
          el('a', { href: '/order', className: 'btn btn-secondary btn-block', text: 'Open Customer Web App (/order)', style: { textAlign: 'center', marginBottom: '10px', display: 'block', textDecoration: 'none' } }),
          el('button', {
            className: 'btn btn-primary btn-block',
            text: 'Sign out',
            onClick: () => { clearStoredTokens(); setState({ user: null }); bootstrap(); },
          }),
        ]),
      ]));
      return;
    }

    const active = navItems.some((n) => n.id === state.activeRoute) ? state.activeRoute : navItems[0].id;
    renderShell(root, navItems, active);
  } catch {
    clearStoredTokens();
    renderAuthView(root, bootstrap);
  }
}

function renderShell(root, navItems, routeId) {
  clear(root);
  setState({ activeRoute: routeId });
  const current = navItems.find((n) => n.id === routeId) || navItems[0];

  const grouped = [];
  let lastSection = '';
  for (const item of navItems) {
    if (item.section !== lastSection) {
      grouped.push(el('div', { className: 'nav-section-label', text: item.section }));
      lastSection = item.section;
    }
    grouped.push(el('button', {
      className: `nav-btn ${item.id === current.id ? 'active' : ''}`,
      text: item.label,
      onClick: () => renderShell(root, navItems, item.id),
    }));
  }

  const content = el('main', { className: 'content' });
  const shell = el('div', { className: 'app-shell' }, [
    el('aside', { className: 'sidebar' }, [
      el('div', { className: 'brand-mark' }, [
        el('div', { className: 'brand-dot', text: 'Z' }),
        el('span', { text: 'ZABEAT' }),
      ]),
      el('nav', { 'aria-label': 'Primary' }, grouped),
      el('div', { className: 'sidebar-footer' }, [
        el('div', { className: 'user-chip' }, [
          el('strong', { text: state.user.fullName }),
          el('span', { text: state.user.role.replace(/_/g, ' ') }),
        ]),
        el('button', {
          className: 'btn btn-secondary btn-block btn-sm',
          text: 'Sign out',
          onClick: async () => {
            try {
              const { refreshToken } = getStoredTokens();
              await apiRequest('/api/auth/logout', { method: 'POST', body: { refreshToken } });
            } catch { /* ignore */ }
            clearStoredTokens();
            setState({ user: null });
            toast('Signed out.');
            bootstrap();
          },
        }),
      ]),
    ]),
    el('div', { className: 'main-area' }, [
      el('header', { className: 'topbar' }, [
        el('div', {}, [
          el('h2', { text: current.label }),
          el('p', { className: 'topbar-sub', text: `${state.publicConfig.platformName || 'Zabeat'} Operations Console · ${new Date().toLocaleDateString('en-IN', { dateStyle: 'full' })}` }),
        ]),
        el('button', { className: 'btn btn-secondary btn-sm', text: 'Refresh', onClick: () => renderShell(root, navItems, current.id) }),
      ]),
      content,
    ]),
  ]);

  root.appendChild(shell);
  current.render(content, (nextId) => renderShell(root, navItems, nextId));
}

bootstrap();
