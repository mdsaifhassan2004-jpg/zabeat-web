import { apiRequest } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, svgBarChart } from '../components/ui.js';

export async function renderAdminDashboard(container, navigate) {
  container.appendChild(loadingBox('Loading dashboard metrics...'));
  try {
    const data = await apiRequest('/api/admin/dashboard');
    container.textContent = '';
    const { kpis, revenueSeries, recentOrders, statusBreakdown } = data;

    const kpiCards = [
      { label: 'Total Customers', value: kpis.totalCustomers, cls: '' },
      { label: 'Total Restaurants', value: kpis.totalRestaurants, cls: '' },
      { label: 'Delivery Partners', value: kpis.totalDeliveryPartners, cls: '' },
      { label: 'Total Orders', value: kpis.totalOrders, cls: 'emerald' },
      { label: "Today's Orders", value: kpis.todaysOrders, cls: 'emerald' },
      { label: 'Total Revenue', value: formatMoney(kpis.totalRevenue), cls: 'emerald' },
      { label: 'Pending Orders', value: kpis.pendingOrders, cls: 'accent' },
      { label: 'Cancelled Orders', value: kpis.cancelledOrders, cls: '' },
      { label: 'Restaurant Approvals', value: kpis.restaurantApprovalRequests, cls: 'accent' },
      { label: 'Delivery Approvals', value: kpis.deliveryApprovalRequests, cls: 'accent' },
    ];

    container.appendChild(
      el('div', { className: 'kpi-grid' }, kpiCards.map((c) =>
        el('div', { className: `kpi-card ${c.cls}` }, [
          el('div', { className: 'kpi-label', text: c.label }),
          el('div', { className: 'kpi-value', text: String(c.value) }),
        ])
      ))
    );

    if (kpis.restaurantApprovalRequests > 0 || kpis.deliveryApprovalRequests > 0) {
      container.appendChild(el('div', { className: 'notice-banner' }, [
        `Action required: ${kpis.restaurantApprovalRequests} restaurant/halal verification request(s) and ${kpis.deliveryApprovalRequests} delivery partner approval request(s) pending review. `,
        el('button', { className: 'btn btn-secondary btn-sm', text: 'Review Restaurants', onClick: () => navigate('restaurants') }),
        ' ',
        el('button', { className: 'btn btn-secondary btn-sm', text: 'Review Riders', onClick: () => navigate('delivery') }),
      ]));
    }

    container.appendChild(el('div', { className: 'grid-2' }, [
      el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Revenue Trend (Last 14 Active Days)' })]),
        svgBarChart(revenueSeries, 'revenue', 'day'),
      ]),
      el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Order Status Breakdown' })]),
        dataTable(
          ['Status', 'Orders'],
          statusBreakdown.map((s) => [statusBadge(s.status), String(s.count)]),
          'No orders placed yet.'
        ),
      ]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [
        el('h3', { text: 'Recent Orders' }),
        el('button', { className: 'btn btn-secondary btn-sm', text: 'View All Orders', onClick: () => navigate('orders') }),
      ]),
      dataTable(
        ['Order #', 'Customer', 'Restaurant', 'Status', 'Payment', 'Total', 'Placed'],
        recentOrders.map((o) => [
          o.order_number,
          o.customer_name,
          o.restaurant_name,
          statusBadge(o.status),
          statusBadge(o.payment_status),
          formatMoney(o.total_amount, o.currency),
          formatDate(o.created_at),
        ]),
        'No orders yet. Orders placed via the Zabeat Web App (/order) or API appear here.'
      ),
    ]));
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
