import { apiRequest } from '../api.js';
import { formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, toast } from '../components/ui.js';

export async function renderAdminDelivery(container) {
  container.appendChild(loadingBox('Loading delivery partners and active dispatch...'));
  const reload = () => { container.textContent = ''; renderAdminDelivery(container); };

  try {
    const { partners, activeDeliveries } = await apiRequest('/api/admin/delivery-partners');
    container.textContent = '';

    const approvedPartners = partners.filter((p) => p.approval_status === 'approved');

    if (approvedPartners.length === 0) {
      container.appendChild(el('div', {
        className: 'notice-banner',
        text: 'No approved delivery partners yet. Register a Delivery Partner account, submit onboarding, and click Approve below before assigning deliveries.',
      }));
    }

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Delivery Partners' })]),
      dataTable(
        ['Partner', 'Vehicle', 'License', 'Approval', 'Availability', 'Deliveries / Rating', 'Actions'],
        partners.map((p) => [
          el('div', {}, [el('strong', { text: p.full_name }), el('div', { style: { fontSize: '11px', color: '#5a6c66' }, text: p.phone || p.email || '' })]),
          `${p.vehicle_type} (${p.vehicle_number})`,
          p.license_number,
          statusBadge(p.approval_status),
          statusBadge(p.is_online ? 'online' : 'offline'),
          `${p.total_deliveries} / ${Number(p.rating_avg || 0).toFixed(1)}`,
          el('div', { className: 'toolbar' }, [
            p.approval_status !== 'approved'
              ? el('button', {
                  className: 'btn btn-primary btn-sm',
                  text: 'Approve',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/delivery-partners/${p.id}/approval`, { method: 'POST', body: { decision: 'approved' } });
                      toast(`${p.full_name} approved.`);
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                })
              : el('button', {
                  className: 'btn btn-danger btn-sm',
                  text: 'Suspend',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/delivery-partners/${p.id}/approval`, { method: 'POST', body: { decision: 'suspended' } });
                      toast(`${p.full_name} suspended.`);
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
            p.approval_status === 'pending'
              ? el('button', {
                  className: 'btn btn-secondary btn-sm',
                  text: 'Reject',
                  onClick: async () => {
                    const reason = window.prompt('Rejection reason:', 'Incomplete verification documents');
                    if (reason === null) return;
                    try {
                      await apiRequest(`/api/admin/delivery-partners/${p.id}/approval`, { method: 'POST', body: { decision: 'rejected', reason } });
                      toast(`${p.full_name} rejected.`);
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                })
              : null,
          ]),
        ]),
        'No delivery partners registered yet.'
      ),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Active Deliveries & Manual Assignment' })]),
      dataTable(
        ['Order #', 'Restaurant', 'Status', 'Partner', 'Last Ping', 'Assign Partner'],
        activeDeliveries.map((d) => {
          const sel = el('select', {}, [
            el('option', { value: '', text: 'Select partner...' }),
            ...approvedPartners.map((p) => el('option', { value: p.id, text: `${p.full_name} (${p.is_online ? 'Online' : 'Offline'})` })),
          ]);
          return [
            d.order_number,
            d.restaurant_name,
            statusBadge(d.status),
            d.partner_name || 'Unassigned',
            d.last_location_at ? `${Number(d.current_latitude).toFixed(4)}, ${Number(d.current_longitude).toFixed(4)} (${formatDate(d.last_location_at)})` : '—',
            el('div', { className: 'toolbar' }, [
              sel,
              el('button', {
                className: 'btn btn-primary btn-sm',
                text: 'Assign',
                onClick: async () => {
                  if (!sel.value) return toast('Pick a delivery partner first.', 'error');
                  try {
                    await apiRequest(`/api/admin/orders/${d.id}/assign-delivery`, { method: 'POST', body: { deliveryPartnerId: sel.value } });
                    toast(`Assigned partner to ${d.order_number}.`);
                    reload();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }),
            ]),
          ];
        }),
        'No active deliveries right now.'
      ),
    ]));
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
