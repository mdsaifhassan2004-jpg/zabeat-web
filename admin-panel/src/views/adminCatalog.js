import { apiRequest } from '../api.js';
import { formatMoney } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast } from '../components/ui.js';

export async function renderAdminCatalog(container) {
  container.appendChild(loadingBox('Loading catalog...'));
  const reload = () => { container.textContent = ''; renderAdminCatalog(container); };

  try {
    const [{ categories }, { items }] = await Promise.all([
      apiRequest('/api/admin/categories'),
      apiRequest('/api/admin/food-items'),
    ]);
    container.textContent = '';

    const catName = el('input', { type: 'text', required: true, placeholder: 'e.g. Biryani, Kebabs, Desserts' });
    const catDesc = el('input', { type: 'text', placeholder: 'Short description' });
    const catSort = el('input', { type: 'number', value: '0' });

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Create Global Food Category' })]),
      el('form', {
        className: 'form-grid',
        onSubmit: async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/api/admin/categories', {
              method: 'POST',
              body: { name: catName.value.trim(), description: catDesc.value.trim(), sortOrder: Number(catSort.value || 0) },
            });
            toast('Category created.');
            reload();
          } catch (err) { toast(err.message, 'error'); }
        },
      }, [
        field('Name', catName),
        field('Description', catDesc),
        field('Sort Order', catSort),
        el('div', { className: 'field', style: { display: 'flex', alignItems: 'flex-end' } }, [
          el('button', { type: 'submit', className: 'btn btn-primary', text: 'Add Category' }),
        ]),
      ]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Food Categories' })]),
      dataTable(
        ['Name', 'Scope', 'Sort', 'Status'],
        categories.map((c) => [c.name, c.restaurant_name || 'Global', String(c.sort_order), statusBadge(c.is_active ? 'active' : 'inactive')]),
        'No categories created yet.'
      ),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Food Items & Halal Moderation' })]),
      dataTable(
        ['Item', 'Restaurant', 'Category', 'Price', 'Veg', 'Item Halal Status', 'Available', 'Actions'],
        items.map((i) => [
          i.name,
          i.restaurant_name,
          i.category_name,
          formatMoney(i.price),
          i.is_veg ? 'Veg' : 'Non-Veg',
          statusBadge(i.halal_status),
          statusBadge(i.is_available ? 'active' : 'suspended'),
          el('div', { className: 'toolbar' }, [
            i.halal_status !== 'verified' && i.restaurant_halal_status === 'verified'
              ? el('button', {
                  className: 'btn btn-primary btn-sm',
                  text: 'Verify Halal',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/food-items/${i.id}`, { method: 'PATCH', body: { halalStatus: 'verified' } });
                      toast(`${i.name} marked halal verified.`);
                      reload();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                })
              : null,
            el('button', {
              className: 'btn btn-secondary btn-sm',
              text: i.is_available ? 'Mark Unavail.' : 'Enable',
              onClick: async () => {
                try {
                  await apiRequest(`/api/admin/food-items/${i.id}`, { method: 'PATCH', body: { isAvailable: !i.is_available } });
                  reload();
                } catch (err) { toast(err.message, 'error'); }
              },
            }),
          ]),
        ]),
        'No menu items added by restaurants yet.'
      ),
    ]));
  } catch (err) {
    container.textContent = '';
    container.appendChild(errorBox(err.message));
  }
}
