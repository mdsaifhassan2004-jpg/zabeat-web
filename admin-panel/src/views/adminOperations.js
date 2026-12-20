import { apiRequest, downloadAuthenticatedFile } from '../api.js';
import { formatDate, state } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast } from '../components/ui.js';

export async function renderAdminOperations(container) {
  container.appendChild(loadingBox('Loading operations, security & settings...'));
  const reload = () => { container.textContent = ''; renderAdminOperations(container); };
  const canDashboard = state.user?.role === 'super_admin' || state.user?.permissions?.includes('dashboard.view');
  const canSupport = state.user?.role === 'super_admin' || state.user?.permissions?.includes('support.manage');
  const canAudit = state.user?.role === 'super_admin' || state.user?.permissions?.includes('audit.view');
  const canRoles = state.user?.role === 'super_admin' || state.user?.permissions?.includes('roles.manage');
  const canSettings = state.user?.role === 'super_admin' || state.user?.permissions?.includes('settings.manage');

  try {
    const [reviewsRes, ticketsRes, auditRes, rolesRes, settingsRes, metricsRes, flagsRes, areasRes, approvalsRes, usersRes] = await Promise.all([
      canSupport ? apiRequest('/api/admin/reviews') : Promise.resolve({ reviews: [] }),
      canSupport ? apiRequest('/api/admin/support/tickets') : Promise.resolve({ tickets: [] }),
      canAudit ? apiRequest('/api/admin/audit-logs') : Promise.resolve({ logs: [] }),
      canRoles ? apiRequest('/api/admin/roles') : Promise.resolve({ roles: [], permissions: [] }),
      canSettings ? apiRequest('/api/admin/settings') : Promise.resolve({ settings: [] }),
      canDashboard ? apiRequest('/api/admin/metrics') : Promise.resolve(null),
      canSettings ? apiRequest('/api/admin/feature-flags') : Promise.resolve({ flags: [] }),
      canSettings ? apiRequest('/api/admin/service-areas') : Promise.resolve({ serviceAreas: [] }),
      canAudit ? apiRequest('/api/admin/approvals') : Promise.resolve({ approvals: [] }),
      canRoles ? apiRequest('/api/admin/users?limit=50') : Promise.resolve({ users: [] }),
    ]);

    container.textContent = '';

    if (metricsRes?.metrics) {
      const m = metricsRes.metrics;
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: `Runtime Metrics (${metricsRes.dbDialect || 'db'})` })]),
        dataTable(
          ['Metric', 'Value'],
          [
            ['Uptime (s)', String(m.uptimeSeconds ?? '—')],
            ['Total Requests', String(m.totalRequests ?? 0)],
            ['Errors (4xx / 5xx)', `${m.status4xx ?? 0} / ${m.status5xx ?? 0}`],
            ['Error Rate', m.errorRate != null ? `${(m.errorRate * 100).toFixed(2)}%` : '—'],
            ['Latency p50 / p95 / p99 (ms)', `${m.latencyMs?.p50 ?? 0} / ${m.latencyMs?.p95 ?? 0} / ${m.latencyMs?.p99 ?? 0}`],
            ['Memory RSS (MB)', m.memoryMb?.rss != null ? String(m.memoryMb.rss) : '—'],
          ]
        ),
      ]));
    }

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

      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Feature Flags' })]),
        dataTable(
          ['Key', 'Scope', 'Allowed Cities', 'Status', 'Action'],
          flagsRes.flags.map((f) => [
            f.key,
            f.scope,
            f.allowedCities?.length ? f.allowedCities.join(', ') : 'All',
            statusBadge(f.isEnabled ? 'active' : 'suspended'),
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: f.isEnabled ? 'Disable' : 'Enable',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/feature-flags/${encodeURIComponent(f.key)}`, {
                    method: 'PATCH',
                    body: { isEnabled: !f.isEnabled },
                  });
                  toast(`Feature flag ${f.key} updated.`);
                  reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
          'No feature flags configured.'
        ),
      ]));

      const stateInp = el('input', { type: 'text', placeholder: 'Bihar' });
      const cityInp = el('input', { type: 'text', placeholder: 'Bhagalpur' });
      const pinInp = el('input', { type: 'text', placeholder: '812001 (optional)' });
      const stageSel = el('select', {}, ['planned', 'pilot', 'active', 'paused'].map((st) => el('option', { value: st, text: st })));
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Service Areas / Delivery Zones' })]),
        el('div', { className: 'form-grid' }, [
          field('State', stateInp),
          field('City', cityInp),
          field('Postal Code', pinInp),
          field('Launch Stage', stageSel),
        ]),
        el('button', {
          className: 'btn btn-primary btn-sm',
          text: 'Add Service Area',
          onClick: async () => {
            try {
              await apiRequest('/api/admin/service-areas', {
                method: 'POST',
                body: {
                  state: stateInp.value.trim(),
                  city: cityInp.value.trim(),
                  postalCode: pinInp.value.trim() || undefined,
                  launchStage: stageSel.value,
                  isActive: true,
                },
              });
              toast('Service area added.');
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
        dataTable(
          ['State', 'City', 'Postal', 'Stage', 'Status', 'Action'],
          areasRes.serviceAreas.map((a) => [
            a.state, a.city, a.postal_code || '—', a.launch_stage,
            statusBadge(a.is_active ? 'active' : 'suspended'),
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: a.is_active ? 'Pause' : 'Activate',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/service-areas/${a.id}`, { method: 'PATCH', body: { isActive: !a.is_active } });
                  reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
          'No service areas configured yet.'
        ),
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

      const roleNames = rolesRes.roles.map((r) => r.name);
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'User Role Assignment' })]),
        dataTable(
          ['Name', 'Email / Phone', 'Current Role', 'Change Role'],
          usersRes.users.map((u) => {
            const sel = el('select', {}, roleNames.map((rn) => {
              const opt = el('option', { value: rn, text: rn });
              if (rn === u.role) opt.selected = true;
              return opt;
            }));
            return [
              u.full_name,
              u.email || u.phone || '—',
              u.role,
              el('button', {
                className: 'btn btn-secondary btn-sm',
                text: 'Update',
                onClick: async () => {
                  try {
                    await apiRequest(`/api/admin/users/${u.id}/role`, { method: 'PATCH', body: { role: sel.value } });
                    toast(`Updated role for ${u.full_name}.`);
                    reload();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }),
            ].map((cell, idx) => (idx === 3 ? el('div', { className: 'row-inline' }, [sel, cell]) : cell));
          }),
          'No users found.'
        ),
      ]));
    }

    if (canAudit) {
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Maker-Checker Approval Requests' })]),
        dataTable(
          ['Type', 'Target', 'Reason', 'Requested By', 'Status', 'Action'],
          approvalsRes.approvals.map((a) => [
            a.request_type,
            `${a.target_type}:${a.target_id || ''}`,
            a.reason,
            a.requested_by_name || a.requested_by,
            statusBadge(a.status),
            canRoles && a.status === 'pending' && a.requested_by !== state.user?.id
              ? el('div', { className: 'row-inline' }, [
                el('button', {
                  className: 'btn btn-primary btn-sm',
                  text: 'Approve',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/approvals/${a.id}/review`, { method: 'POST', body: { decision: 'approved' } });
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
                el('button', {
                  className: 'btn btn-secondary btn-sm',
                  text: 'Reject',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/approvals/${a.id}/review`, { method: 'POST', body: { decision: 'rejected' } });
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
              ])
              : '—',
          ]),
          'No approval requests.'
        ),
      ]));

      const actionFilter = el('input', { type: 'text', placeholder: 'Filter action (e.g. auth.login_failed)' });
      const roleFilter = el('input', { type: 'text', placeholder: 'Filter role' });
      const auditBody = el('div', {}, [
        dataTable(
          ['Time', 'Actor', 'Role', 'Action', 'Target', 'IP', 'Req ID'],
          auditRes.logs.map((l) => [formatDate(l.created_at), l.actor_name || l.actor_email || 'system', l.actor_role, l.action, `${l.target_type}:${l.target_id || ''}`, l.ip_address || '—', l.request_id ? l.request_id.slice(0, 8) : '—']),
          'No audit entries yet.'
        ),
      ]);
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [
          el('h3', { text: 'Immutable Audit Logs' }),
          el('div', { className: 'row-inline' }, [
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: 'Verify Hash Chain',
              onClick: async () => {
                try {
                  const v = await apiRequest('/api/admin/audit-logs/verify');
                  toast(v.valid ? `Audit chain valid (${v.checked} entries).` : `Broken at ${v.brokenAtId}: ${v.reason}`, v.valid ? 'success' : 'error');
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: 'Export CSV',
              onClick: async () => {
                try {
                  await downloadAuthenticatedFile('/api/admin/audit-logs/export.csv', 'zabeat-audit-logs.csv');
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
        ]),
        el('div', { className: 'form-grid' }, [
          field('Action', actionFilter),
          field('Role', roleFilter),
          el('button', {
            className: 'btn btn-primary btn-sm',
            text: 'Filter Logs',
            onClick: async () => {
              try {
                const params = new URLSearchParams();
                if (actionFilter.value.trim()) params.set('action', actionFilter.value.trim());
                if (roleFilter.value.trim()) params.set('actorRole', roleFilter.value.trim());
                const filtered = await apiRequest(`/api/admin/audit-logs?${params.toString()}`);
                auditBody.textContent = '';
                auditBody.appendChild(dataTable(
                  ['Time', 'Actor', 'Role', 'Action', 'Target', 'IP', 'Req ID'],
                  filtered.logs.map((l) => [formatDate(l.created_at), l.actor_name || l.actor_email || 'system', l.actor_role, l.action, `${l.target_type}:${l.target_id || ''}`, l.ip_address || '—', l.request_id ? l.request_id.slice(0, 8) : '—']),
                  'No matching audit entries.'
                ));
              } catch (err) { toast(err.message, 'error'); }
            },
          }),
        ]),
        auditBody,
      ]));
    }
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
