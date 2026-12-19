import { apiRequest } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, openModal, field, toast } from '../components/ui.js';

const ALL_STATUSES = [
  'pending', 'confirmed', 'preparing', 'ready_for_pickup',
  'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery',
  'delivered', 'cancelled', 'refunded',
];

const NEXT_TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['assigned_to_delivery_partner', 'cancelled'],
  assigned_to_delivery_partner: ['picked_up', 'ready_for_pickup', 'cancelled'],
  picked_up: ['out_for_delivery', 'delivered', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'],
  delivered: ['refunded'],
  cancelled: ['refunded'],
  refunded: [],
};

export async function renderAdminOrders(container) {
  let statusFilter = '';
  let search = '';
  const listWrap = el('div');

  const openManageModal = async (orderSummary, reload) => {
    try {
      const { order } = await apiRequest(`/api/orders/${orderSummary.id}`);
      const validNext = NEXT_TRANSITIONS[order.status] || [];
      const statusSel = el(
        'select',
        { disabled: validNext.length === 0 },
        validNext.length > 0
          ? validNext.map((s) => el('option', { value: s, text: s.replace(/_/g, ' ') }))
          : [el('option', { value: '', text: 'No further transitions' })]
      );
      const noteIn = el('input', { type: 'text', placeholder: 'Admin status note' });
      const refAmt = el('input', { type: 'number', step: '0.01', max: String(order.total_amount), placeholder: `Full (${order.total_amount})` });
      const refReason = el('input', { type: 'text', placeholder: 'Refund reason' });

      const modal = openModal(`Order ${order.order_number}`, el('div', {}, [
        el('p', { text: `${order.restaurant?.name || ''} · Payment: ${order.payment_method.toUpperCase()} (${order.payment_status}) · Total: ${formatMoney(order.total_amount, order.currency)}` }),
        el('h4', { text: 'Items' }),
        dataTable(
          ['Item', 'Qty', 'Unit', 'Total'],
          order.items.map((i) => [i.item_name, String(i.quantity), formatMoney(i.unit_price), formatMoney(i.line_total)])
        ),
        el('h4', { text: 'Status History' }),
        dataTable(
          ['From', 'To', 'By Role', 'Note', 'When'],
          order.statusHistory.map((h) => [h.from_status || '—', statusBadge(h.to_status), h.changed_by_role, h.note, formatDate(h.created_at)])
        ),
        el('hr'),
        el('div', { className: 'form-grid' }, [field('Update Status', statusSel), field('Note', noteIn)]),
        el('button', {
          className: 'btn btn-primary btn-sm',
          text: 'Apply Status Transition',
          disabled: validNext.length === 0,
          onClick: async () => {
            try {
              await apiRequest(`/api/admin/orders/${order.id}/status`, {
                method: 'PATCH',
                body: { status: statusSel.value, note: noteIn.value.trim() },
              });
              toast('Order status updated.');
              modal.close();
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
        el('hr'),
        el('div', { className: 'form-grid' }, [field('Refund Amount (optional)', refAmt), field('Refund Reason', refReason)]),
        el('button', {
          className: 'btn btn-danger btn-sm',
          text: 'Initiate Refund',
          onClick: async () => {
            try {
              await apiRequest(`/api/admin/orders/${order.id}/refund`, {
                method: 'POST',
                body: {
                  amount: refAmt.value ? Number(refAmt.value) : undefined,
                  reason: refReason.value.trim() || 'Admin initiated refund',
                },
              });
              toast('Refund processed/queued.');
              modal.close();
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
      ]));
    } catch (err) { toast(err.message, 'error'); }
  };

  const load = async () => {
    listWrap.textContent = '';
    listWrap.appendChild(loadingBox('Loading orders...'));
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (search) qs.set('q', search);
      const { orders } = await apiRequest(`/api/admin/orders?${qs.toString()}`);
      listWrap.textContent = '';
      listWrap.appendChild(dataTable(
        ['Order #', 'Customer', 'Restaurant', 'Status', 'Payment', 'Total', 'Date', 'Action'],
        orders.map((o) => [
          o.order_number,
          o.customer_name,
          o.restaurant_name,
          statusBadge(o.status),
          statusBadge(o.payment_status),
          formatMoney(o.total_amount, o.currency),
          formatDate(o.created_at),
          el('button', { className: 'btn btn-secondary btn-sm', text: 'Manage', onClick: () => openManageModal(o, load) }),
        ]),
        'No orders matching filters.'
      ));
    } catch (err) {
      listWrap.textContent = '';
      listWrap.appendChild(errorBox(err.message));
    }
  };

  const stSel = el('select', { onChange: (e) => { statusFilter = e.target.value; load(); } }, [
    el('option', { value: '', text: 'All Statuses' }),
    ...ALL_STATUSES.map((s) => el('option', { value: s, text: s.replace(/_/g, ' ') })),
  ]);
  const sIn = el('input', { type: 'search', placeholder: 'Order #, customer, restaurant' });

  container.appendChild(el('div', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { text: 'Order Management' }),
      el('form', {
        className: 'toolbar',
        onSubmit: (e) => { e.preventDefault(); search = sIn.value.trim(); load(); },
      }, [stSel, sIn, el('button', { type: 'submit', className: 'btn btn-primary btn-sm', text: 'Filter' })]),
    ]),
    listWrap,
  ]));
  await load();
}
