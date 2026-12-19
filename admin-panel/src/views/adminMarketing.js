import { apiRequest } from '../api.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast } from '../components/ui.js';

export async function renderAdminMarketing(container) {
  container.appendChild(loadingBox('Loading marketing tools...'));
  const reload = () => { container.textContent = ''; renderAdminMarketing(container); };

  try {
    const [{ coupons }, { banners }] = await Promise.all([
      apiRequest('/api/admin/coupons'),
      apiRequest('/api/admin/banners'),
    ]);
    container.textContent = '';

    const codeIn = el('input', { type: 'text', required: true, placeholder: 'EID20' });
    const titleIn = el('input', { type: 'text', required: true, placeholder: '20% off first order' });
    const typeSel = el('select', {}, [el('option', { value: 'percent', text: 'Percent (%)' }), el('option', { value: 'fixed', text: 'Fixed Amount' })]);
    const valIn = el('input', { type: 'number', required: true, min: '1', placeholder: '20' });
    const minIn = el('input', { type: 'number', value: '0', min: '0' });

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Coupon Management' })]),
      el('form', {
        className: 'form-grid',
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/api/admin/coupons', {
              method: 'POST',
              body: {
                code: codeIn.value.trim(),
                title: titleIn.value.trim(),
                discountType: typeSel.value,
                discountValue: Number(valIn.value),
                minOrderAmount: Number(minIn.value || 0),
              },
            });
            toast('Coupon created.');
            reload();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [
        field('Code', codeIn), field('Title', titleIn), field('Discount Type', typeSel), field('Value', valIn), field('Min Order', minIn),
        el('div', { className: 'field', style: { display: 'flex', alignItems: 'flex-end' } }, [el('button', { type: 'submit', className: 'btn btn-primary', text: 'Create Coupon' })]),
      ]),
      dataTable(
        ['Code', 'Title', 'Discount', 'Min Order', 'Used', 'Status', 'Action'],
        coupons.map((c) => [
          c.code, c.title,
          c.discount_type === 'percent' ? `${c.discount_value}%` : String(c.discount_value),
          String(c.min_order_amount),
          String(c.used_count),
          statusBadge(c.is_active ? 'active' : 'inactive'),
          el('button', {
            className: 'btn btn-secondary btn-sm',
            text: c.is_active ? 'Disable' : 'Enable',
            onClick: async () => {
              try {
                await apiRequest(`/api/admin/coupons/${c.id}`, { method: 'PATCH', body: { isActive: !c.is_active } });
                reload();
              } catch (err) { toast(err.message, 'error'); }
            },
          }),
        ]),
        'No coupons created yet.'
      ),
    ]));

    const bTitle = el('input', { type: 'text', required: true, placeholder: 'Banner headline' });
    const bSub = el('input', { type: 'text', placeholder: 'Subtitle' });
    const bImg = el('input', { type: 'url', placeholder: 'https://...' });
    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Promotional Banners' })]),
      el('form', {
        className: 'form-grid',
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/api/admin/banners', { method: 'POST', body: { title: bTitle.value.trim(), subtitle: bSub.value.trim(), imageUrl: bImg.value.trim() || undefined } });
            toast('Banner added.');
            reload();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [
        field('Headline', bTitle), field('Subtitle', bSub), field('Image URL', bImg),
        el('div', { className: 'field', style: { display: 'flex', alignItems: 'flex-end' } }, [el('button', { type: 'submit', className: 'btn btn-primary', text: 'Add Banner' })]),
      ]),
      dataTable(['Title', 'Subtitle', 'Status'], banners.map((b) => [b.title, b.subtitle, statusBadge(b.is_active ? 'active' : 'inactive')]), 'No promotional banners yet.'),
    ]));

    const nTitle = el('input', { type: 'text', required: true, placeholder: 'Notification title' });
    const nBody = el('textarea', { required: true, placeholder: 'Notification message' });
    const nRole = el('select', {}, [
      el('option', { value: 'customer', text: 'All Customers' }),
      el('option', { value: 'restaurant_owner', text: 'Restaurant Owners' }),
      el('option', { value: 'delivery_partner', text: 'Delivery Partners' }),
      el('option', { value: 'all', text: 'Everyone' }),
    ]);
    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Push & In-App Broadcast' })]),
      el('form', {
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            const res = await apiRequest('/api/admin/notifications/broadcast', {
              method: 'POST',
              body: { title: nTitle.value.trim(), body: nBody.value.trim(), targetRole: nRole.value },
            });
            toast(`Broadcast queued for ${res.sent} recipient(s).`);
            nTitle.value = '';
            nBody.value = '';
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [
        el('div', { className: 'form-grid' }, [field('Audience', nRole), field('Title', nTitle)]),
        field('Message', nBody),
        el('button', { type: 'submit', className: 'btn btn-saffron', text: 'Send Broadcast' }),
      ]),
    ]));
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
