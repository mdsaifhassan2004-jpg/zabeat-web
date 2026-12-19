import { apiRequest } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast } from '../components/ui.js';

export async function renderAdminFinance(container) {
  container.appendChild(loadingBox('Loading financial overview...'));
  const reload = () => { container.textContent = ''; renderAdminFinance(container); };

  try {
    const data = await apiRequest('/api/admin/finance/overview');
    container.textContent = '';
    const { summary, transactions, restaurantEarnings, deliveryEarnings, refunds } = data;

    container.appendChild(el('div', { className: 'kpi-grid' }, [
      ['Gross Merchandise Value', formatMoney(summary.gmv), 'emerald'],
      ['Platform Commissions', formatMoney(summary.platformCommissions), 'emerald'],
      ['Restaurant Payables', formatMoney(summary.restaurantPayables), 'accent'],
      ['Delivery Payables', formatMoney(summary.deliveryPayables), 'accent'],
      ['Total Refunds', formatMoney(summary.totalRefunds), ''],
    ].map(([label, val, cls]) => el('div', { className: `kpi-card ${cls}` }, [
      el('div', { className: 'kpi-label', text: label }),
      el('div', { className: 'kpi-value', text: val }),
    ]))));

    const pctIn = el('input', { type: 'number', step: '0.5', min: '0', max: '60', placeholder: 'e.g. 15' });
    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [
        el('h3', { text: 'Global Commission & Report Export' }),
        el('button', {
          className: 'btn btn-secondary btn-sm',
          text: 'Export CSV Report',
          onClick: async () => {
            try {
              const csv = await apiRequest('/api/admin/finance/export.csv');
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'zabeat-financial-report.csv';
              a.click();
              URL.revokeObjectURL(url);
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
      ]),
      el('form', {
        className: 'toolbar',
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/api/admin/finance/commissions', {
              method: 'POST',
              body: { scope: 'global', commissionPercent: Number(pctIn.value) },
            });
            toast('Global commission updated.');
            reload();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [field('Global Commission (%)', pctIn), el('button', { type: 'submit', className: 'btn btn-primary btn-sm', text: 'Update Commission' })]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Transactions' })]),
      dataTable(
        ['Order #', 'Customer', 'Provider', 'Method', 'Amount', 'Status', 'Verified', 'Date'],
        transactions.map((t) => [
          t.order_number, t.customer_name, t.provider, t.method.toUpperCase(),
          formatMoney(t.amount, t.currency), statusBadge(t.status), t.verified_server_side ? 'Yes' : 'No', formatDate(t.created_at),
        ]),
        'No payment transactions yet.'
      ),
    ]));

    container.appendChild(el('div', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Restaurant Earnings' })]),
        dataTable(
          ['Order #', 'Restaurant', 'Gross', 'Comm.', 'Net', 'Status'],
          restaurantEarnings.map((re) => [re.order_number, re.restaurant_name, formatMoney(re.gross_amount), formatMoney(re.commission_amount), formatMoney(re.net_amount), statusBadge(re.payout_status)]),
          'No delivered restaurant earnings yet.'
        ),
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Delivery Earnings' })]),
        dataTable(
          ['Order #', 'Partner', 'Base', 'Bonus', 'Total', 'Status'],
          deliveryEarnings.map((de) => [de.order_number, de.partner_name, formatMoney(de.base_payout), formatMoney(de.distance_bonus), formatMoney(de.total_payout), statusBadge(de.payout_status)]),
          'No delivered partner earnings yet.'
        ),
      ]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Refunds' })]),
      dataTable(
        ['Order #', 'Amount', 'Reason', 'Status', 'Date'],
        refunds.map((r) => [r.order_number, formatMoney(r.amount), r.reason, statusBadge(r.status), formatDate(r.created_at)]),
        'No refunds issued.'
      ),
    ]));
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
