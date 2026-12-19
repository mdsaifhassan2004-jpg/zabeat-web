import { apiRequest } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, openModal, toast } from '../components/ui.js';

export async function renderAdminCustomers(container) {
  let search = '';
  const listWrap = el('div');

  const load = async () => {
    listWrap.textContent = '';
    listWrap.appendChild(loadingBox('Loading customers...'));
    try {
      const q = search ? `?q=${encodeURIComponent(search)}` : '';
      const { customers } = await apiRequest(`/api/admin/customers${q}`);
      listWrap.textContent = '';
      listWrap.appendChild(dataTable(
        ['Name', 'Email', 'Phone', 'Orders', 'Total Spent', 'Status', 'Joined', 'Actions'],
        customers.map((c) => [
          c.full_name,
          c.email || '—',
          c.phone || '—',
          String(c.orders_count),
          formatMoney(c.total_spent),
          statusBadge(c.is_active ? 'active' : 'suspended'),
          formatDate(c.created_at),
          el('div', { className: 'toolbar' }, [
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: 'Details',
              onClick: async () => {
                try {
                  const detail = await apiRequest(`/api/admin/customers/${c.id}`);
                  openModal(`Customer: ${detail.customer.full_name}`, el('div', {}, [
                    el('p', { text: `Email: ${detail.customer.email || '—'} | Phone: ${detail.customer.phone || '—'}` }),
                    el('h4', { text: 'Saved Delivery Addresses' }),
                    dataTable(
                      ['Label', 'Recipient', 'Address', 'City', 'State', 'Postal Code', 'Default'],
                      (detail.addresses || []).map((a) => [
                        a.label,
                        a.recipient_name || '—',
                        [a.line1, a.line2, a.landmark].filter(Boolean).join(', '),
                        a.city,
                        a.state,
                        a.postal_code,
                        a.is_default ? statusBadge('active') : '—',
                      ]),
                      'No delivery addresses saved by this customer.'
                    ),
                    el('h4', { text: 'Order History' }),
                    dataTable(
                      ['Order #', 'Restaurant', 'Status', 'Total', 'Date'],
                      detail.orders.map((o) => [o.order_number, o.restaurant_name, statusBadge(o.status), formatMoney(o.total_amount), formatDate(o.created_at)]),
                      'No orders for this customer.'
                    ),
                  ]));
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
            el('button', {
              className: `btn btn-sm ${c.is_active ? 'btn-danger' : 'btn-primary'}`,
              text: c.is_active ? 'Deactivate' : 'Activate',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/customers/${c.id}/status`, {
                    method: 'PATCH',
                    body: { isActive: !c.is_active },
                  });
                  toast(`Customer ${c.is_active ? 'deactivated' : 'activated'}.`);
                  load();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
        ]),
        'No customer accounts registered yet.'
      ));
    } catch (err) {
      listWrap.textContent = '';
      listWrap.appendChild(errorBox(err.message));
    }
  };

  const searchIn = el('input', { type: 'search', placeholder: 'Search name, email, phone...' });
  container.appendChild(el('div', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { text: 'Customer Directory' }),
      el('form', {
        className: 'toolbar',
        onSubmit: (e) => { e.preventDefault(); search = searchIn.value.trim(); load(); },
      }, [searchIn, el('button', { type: 'submit', className: 'btn btn-primary btn-sm', text: 'Search' })]),
    ]),
    listWrap,
  ]));

  await load();
}
