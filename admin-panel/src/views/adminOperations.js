import { apiRequest } from '../api.js';
import { formatDate, state } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast } from '../components/ui.js';

export async function renderAdminOperations(container) {
  container.appendChild(loadingBox('Loading operations, security & settings...'));
  const reload = () => { container.textContent = ''; renderAdminOperations(container); };
  const canSupport = state.user?.role === 'super_admin' || state.user?.permissions?.includes('support.manage');
  const canAudit = state.user?.role === 'super_admin' || state.user?.permissions?.includes('audit.view');
  const canRoles = state.user?.role === 'super_admin' || state.user?.permissions?.includes('roles.manage');
  const canSettings = state.user?.role === 'super_admin' || state.user?.permissions?.includes('settings.manage');

  try {
    const [reviewsRes, ticketsRes, auditRes, rolesRes, settingsRes] = await Promise.all([
      canSupport ? apiRequest('/api/admin/reviews') : Promise.resolve({ reviews: [] }),
      canSupport ? apiRequest('/api/admin/support/tickets') : Promise.resolve({ tickets: [] }),
      canAudit ? apiRequest('/api/admin/audit-logs') : Promise.resolve({ logs: [] }),
      canRoles ? apiRequest('/api/admin/roles') : Promise.resolve({ roles: [], permissions: [] }),
      canSettings ? apiRequest('/api/admin/settings') : Promise.resolve({ settings: [] }),
    ]);

    container.textContent = '';

    if (canSupport) {
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Customer Support Tickets' })]),
        dataTable(
          ['Subject', 'User', 'Priority', 'Status', 'Message', 'Action'],
          ticketsRes.tickets.map((t) => [
            t.subject,
            t.user_name,
            statusBadge(t.priority),
            statusBadge(t.status),
            t.message,
            el('button', {
              className: 'btn btn-primary btn-sm',
              text: t.status === 'resolved' ? 'Reopen' : 'Resolve',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/support/tickets/${t.id}`, {
                    method: 'PATCH',
                    body: { status: t.status === 'resolved' ? 'open' : 'resolved', adminResponse: 'Reviewed by support team.' },
                  });
                  reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
          'No support tickets submitted.'
        ),
      ]));

      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Reviews & Ratings Moderation' })]),
        dataTable(
          ['Order #', 'Customer', 'Restaurant', 'Food ★', 'Delivery ★', 'Comment', 'Visible', 'Action'],
          reviewsRes.reviews.map((rv) => [
            rv.order_number, rv.customer_name, rv.restaurant_name,
            String(rv.restaurant_rating), rv.delivery_rating ? String(rv.delivery_rating) : '—',
            rv.comment || '—',
            statusBadge(rv.is_visible ? 'active' : 'suspended'),
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: rv.is_visible ? 'Hide' : 'Show',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/reviews/${rv.id}`, { method: 'PATCH', body: { isVisible: !rv.is_visible } });
                  reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
          'No customer reviews yet.'
        ),
      ]));
    }

    if (canSettings) {
      const inputs = {};
      const formGrid = el('div', { className: 'form-grid' }, settingsRes.settings.map((s) => {
        const inp = el('input', { type: 'text', value: typeof s.value === 'string' ? s.value : JSON.stringify(s.value) });
        inputs[s.key] = { inp, orig: s.value };
        return field(s.key, inp);
      }));
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Platform Configuration' })]),
        formGrid,
        el('button', {
          className: 'btn btn-primary',
          text: 'Save Settings',
          onClick: async () => {
            const payload = {};
            for (const [k, { inp, orig }] of Object.entries(inputs)) {
              const raw = inp.value.trim();
              if (typeof orig === 'number') payload[k] = Number(raw);
              else if (typeof orig === 'boolean') payload[k] = raw === 'true';
              else if (Array.isArray(orig)) {
                try { payload[k] = JSON.parse(raw); } catch { payload[k] = raw.split(',').map((x) => x.trim()); }
              } else payload[k] = raw;
            }
            try {
              await apiRequest('/api/admin/settings', { method: 'PUT', body: { settings: payload } });
              toast('Platform settings saved.');
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
      ]));
    }

    if (canRoles) {
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'RBAC Roles & Permissions' })]),
        dataTable(
          ['Role', 'Description', 'Permissions'],
          rolesRes.roles.map((r) => [r.name, r.description, r.permissions.length ? r.permissions.join(', ') : 'Self-service scope only'])
        ),
      ]));
    }

    if (canAudit) {
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Immutable Audit Logs' })]),
        dataTable(
          ['Time', 'Actor', 'Role', 'Action', 'Target', 'IP'],
          auditRes.logs.map((l) => [formatDate(l.created_at), l.actor_name || l.actor_email || 'system', l.actor_role, l.action, `${l.target_type}:${l.target_id || ''}`, l.ip_address || '—']),
          'No audit entries yet.'
        ),
      ]));
    }
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
