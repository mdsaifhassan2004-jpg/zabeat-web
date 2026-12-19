import { apiRequest, uploadFileAsBase64 } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast, clear } from '../components/ui.js';

export async function renderRestaurantPortal(container) {
  container.appendChild(loadingBox('Loading restaurant portal...'));
  try {
    const { restaurants } = await apiRequest('/api/partner/restaurants');
    clear(container);

    if (restaurants.length === 0) {
      renderOnboardingForm(container, () => renderRestaurantPortal(container));
      return;
    }

    let selectedId = restaurants[0].id;
    const selector = el('select', { onChange: (e) => { selectedId = e.target.value; loadWorkspace(); } },
      restaurants.map((r) => el('option', { value: r.id, text: `${r.name} (${r.approval_status})` }))
    );

    const workspace = el('div');
    container.appendChild(el('div', { className: 'toolbar', style: { marginBottom: '16px' } }, [
      el('strong', { text: 'Active Restaurant:' }),
      selector,
      el('button', {
        className: 'btn btn-secondary btn-sm',
        text: '+ Register Another',
        onClick: () => { clear(workspace); renderOnboardingForm(workspace, () => renderRestaurantPortal(container)); },
      }),
    ]));
    container.appendChild(workspace);

    const loadWorkspace = async () => {
      clear(workspace);
      workspace.appendChild(loadingBox('Loading restaurant details...'));
      try {
        const [{ categories }, { items }, { orders }, { summary, ledger }, { documents }] = await Promise.all([
          apiRequest(`/api/partner/restaurants/${selectedId}/categories`),
          apiRequest(`/api/partner/restaurants/${selectedId}/items`),
          apiRequest(`/api/partner/restaurants/${selectedId}/orders`),
          apiRequest(`/api/partner/restaurants/${selectedId}/earnings`),
          apiRequest(`/api/partner/restaurants/${selectedId}/documents`),
        ]);
        const rest = restaurants.find((r) => r.id === selectedId);
        clear(workspace);

        workspace.appendChild(el('div', { className: 'kpi-grid' }, [
          el('div', { className: 'kpi-card emerald' }, [el('div', { className: 'kpi-label', text: 'Approval Status' }), el('div', { style: { marginTop: '8px' } }, statusBadge(rest.approval_status))]),
          el('div', { className: 'kpi-card accent' }, [el('div', { className: 'kpi-label', text: 'Halal Verification' }), el('div', { style: { marginTop: '8px' } }, statusBadge(rest.halal_status))]),
          el('div', { className: 'kpi-card' }, [el('div', { className: 'kpi-label', text: 'Net Earnings' }), el('div', { className: 'kpi-value', text: formatMoney(summary.net_total) })]),
          el('div', { className: 'kpi-card' }, [el('div', { className: 'kpi-label', text: 'Pending Payout' }), el('div', { className: 'kpi-value', text: formatMoney(summary.pending_payout) })]),
        ]));

        if (rest.halal_status !== 'verified') {
          workspace.appendChild(el('div', { className: 'notice-banner', text: 'Halal verification is not yet verified. Upload your halal certificate and submit a verification request below for administrator review.' }));
        }

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [
            el('h3', { text: 'Availability Controls' }),
            el('div', { className: 'toolbar' }, [
              el('button', {
                className: `btn btn-sm ${rest.is_accepting_orders ? 'btn-danger' : 'btn-primary'}`,
                text: rest.is_accepting_orders ? 'Pause Orders' : 'Start Accepting Orders',
                onClick: async () => {
                  try {
                    const updated = await apiRequest(`/api/partner/restaurants/${rest.id}`, {
                      method: 'PATCH',
                      body: { isAcceptingOrders: !rest.is_accepting_orders },
                    });
                    rest.is_accepting_orders = updated.restaurant.is_accepting_orders;
                    toast(rest.is_accepting_orders ? 'Restaurant is now accepting orders.' : 'Orders paused.');
                    loadWorkspace();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }),
            ]),
          ]),
        ]));

        // Live Orders Board
        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [el('h3', { text: 'Incoming & Active Orders' })]),
          dataTable(
            ['Order #', 'Customer', 'Items', 'Total', 'Status', 'Actions'],
            orders.map((o) => [
              o.order_number,
              o.customer_name,
              o.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', '),
              formatMoney(o.total_amount, o.currency),
              statusBadge(o.status),
              el('div', { className: 'toolbar' }, [
                o.status === 'pending' ? el('button', { className: 'btn btn-primary btn-sm', text: 'Accept', onClick: () => updateOrder(o.id, 'confirmed', loadWorkspace) }) : null,
                o.status === 'pending' ? el('button', { className: 'btn btn-danger btn-sm', text: 'Reject', onClick: () => updateOrder(o.id, 'cancelled', loadWorkspace) }) : null,
                o.status === 'confirmed' ? el('button', { className: 'btn btn-primary btn-sm', text: 'Start Preparing', onClick: () => updateOrder(o.id, 'preparing', loadWorkspace) }) : null,
                o.status === 'preparing' ? el('button', { className: 'btn btn-saffron btn-sm', text: 'Ready for Pickup', onClick: () => updateOrder(o.id, 'ready_for_pickup', loadWorkspace) }) : null,
              ]),
            ]),
            'No orders yet.'
          ),
        ]));

        // Documents & Halal Verification submission
        const fileIn = el('input', { type: 'file', accept: '.pdf,.png,.jpg,.jpeg,.webp' });
        const docType = el('select', {}, [
          el('option', { value: 'halal_certificate', text: 'Halal Certificate' }),
          el('option', { value: 'fssai_license', text: 'Food License (FSSAI)' }),
          el('option', { value: 'meat_supplier_invoice', text: 'Meat Supplier Invoice' }),
          el('option', { value: 'business_registration', text: 'Business Registration' }),
        ]);
        const docNum = el('input', { type: 'text', placeholder: 'Certificate / license number' });
        const hBody = el('input', { type: 'text', required: true, placeholder: 'Certifying body name' });
        const hCert = el('input', { type: 'text', required: true, placeholder: 'Certificate number' });

        workspace.appendChild(el('div', { className: 'grid-2' }, [
          el('div', { className: 'card' }, [
            el('div', { className: 'card-header' }, [el('h3', { text: 'Upload Compliance / Halal Document' })]),
            el('form', {
              onSubmit: async (e) => {
                e.preventDefault();
                const file = fileIn.files?.[0];
                if (!file) return toast('Select a file first.', 'error');
                try {
                  const uploaded = await uploadFileAsBase64(file, docType.value === 'halal_certificate' ? 'halal_doc' : 'restaurant_doc');
                  await apiRequest(`/api/partner/restaurants/${rest.id}/documents`, {
                    method: 'POST',
                    body: { fileId: uploaded.file.id, docType: docType.value, documentNumber: docNum.value.trim() || undefined },
                  });
                  toast('Document uploaded for admin review.');
                  loadWorkspace();
                } catch (err) { toast(err.message, 'error'); }
              },
            }, [
              field('Document Type', docType),
              field('Document Number', docNum),
              field('File (PNG, JPG, WEBP, PDF)', fileIn),
              el('button', { type: 'submit', className: 'btn btn-secondary', text: 'Upload Document' }),
            ]),
            el('div', { style: { marginTop: '12px' } }, dataTable(
              ['Type', 'File', 'Status'],
              documents.map((d) => [d.doc_type.replace(/_/g, ' '), d.original_name, statusBadge(d.review_status)]),
              'No documents uploaded.'
            )),
          ]),
          el('div', { className: 'card' }, [
            el('div', { className: 'card-header' }, [el('h3', { text: 'Request Halal Verification' })]),
            el('form', {
              onSubmit: async (e) => {
                e.preventDefault();
                try {
                  await apiRequest(`/api/partner/restaurants/${rest.id}/halal-verification`, {
                    method: 'POST',
                    body: { certifyingBody: hBody.value.trim(), certificateNumber: hCert.value.trim() },
                  });
                  toast('Halal verification submitted for admin approval.');
                  rest.halal_status = 'pending_review';
                  loadWorkspace();
                } catch (err) { toast(err.message, 'error'); }
              },
            }, [
              field('Certifying Authority', hBody),
              field('Certificate Number', hCert),
              el('button', { type: 'submit', className: 'btn btn-saffron', text: 'Submit for Verification' }),
            ]),
          ]),
        ]));

        // Menu Manager
        const catIn = el('input', { type: 'text', required: true, placeholder: 'New category (e.g. Signature Biryani)' });
        const itemCat = el('select', {}, categories.map((c) => el('option', { value: c.id, text: c.name })));
        const itemName = el('input', { type: 'text', required: true, placeholder: 'Dish name' });
        const itemPrice = el('input', { type: 'number', required: true, step: '0.01', min: '0', placeholder: '299' });
        const itemVeg = el('select', {}, [el('option', { value: 'false', text: 'Non-Veg' }), el('option', { value: 'true', text: 'Vegetarian' })]);

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [el('h3', { text: 'Menu Management' })]),
          el('form', {
            className: 'toolbar',
            style: { marginBottom: '14px' },
            onSubmit: async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/partner/restaurants/${rest.id}/categories`, { method: 'POST', body: { name: catIn.value.trim() } });
                toast('Category added.');
                loadWorkspace();
              } catch (err) { toast(err.message, 'error'); }
            },
          }, [catIn, el('button', { type: 'submit', className: 'btn btn-secondary btn-sm', text: 'Add Category' })]),
          categories.length > 0
            ? el('form', {
                className: 'form-grid',
                style: { marginBottom: '14px' },
                onSubmit: async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest(`/api/partner/restaurants/${rest.id}/items`, {
                      method: 'POST',
                      body: {
                        categoryId: itemCat.value,
                        name: itemName.value.trim(),
                        price: Number(itemPrice.value),
                        isVeg: itemVeg.value === 'true',
                      },
                    });
                    toast('Menu item added.');
                    loadWorkspace();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }, [
                field('Category', itemCat), field('Item Name', itemName), field('Price', itemPrice), field('Diet', itemVeg),
                el('div', { className: 'field', style: { display: 'flex', alignItems: 'flex-end' } }, [el('button', { type: 'submit', className: 'btn btn-primary', text: 'Add Item' })]),
              ])
            : el('div', { className: 'notice-banner', text: 'Create a food category first to add menu items.' }),
          dataTable(
            ['Dish', 'Price', 'Type', 'Halal Status', 'Availability', 'Toggle'],
            items.map((i) => [
              i.name, formatMoney(i.price), i.is_veg ? 'Veg' : 'Non-Veg', statusBadge(i.halal_status),
              statusBadge(i.is_available ? 'active' : 'suspended'),
              el('button', {
                className: 'btn btn-secondary btn-sm',
                text: i.is_available ? 'Mark Sold Out' : 'Mark Available',
                onClick: async () => {
                  await apiRequest(`/api/partner/restaurants/${rest.id}/items/${i.id}`, { method: 'PATCH', body: { isAvailable: !i.is_available } });
                  loadWorkspace();
                },
              }),
            ]),
            'No menu items yet.'
          ),
        ]));

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [el('h3', { text: 'Earnings Ledger' })]),
          dataTable(
            ['Order #', 'Gross', 'Commission', 'Net', 'Status', 'Delivered'],
            ledger.map((l) => [l.order_number, formatMoney(l.gross_amount), formatMoney(l.commission_amount), formatMoney(l.net_amount), statusBadge(l.payout_status), formatDate(l.delivered_at)]),
            'No completed order payouts yet.'
          ),
        ]));
      } catch (err) {
        clear(workspace);
        workspace.appendChild(errorBox(err.message));
      }
    };

    await loadWorkspace();
  } catch (err) {
    clear(container);
    container.appendChild(errorBox(err.message));
  }
}

async function updateOrder(orderId, status, reload) {
  try {
    await apiRequest(`/api/orders/${orderId}/status`, { method: 'PATCH', body: { status } });
    toast(`Order moved to ${status.replace(/_/g, ' ')}.`);
    reload();
  } catch (err) { toast(err.message, 'error'); }
}

function renderOnboardingForm(container, onCreated) {
  const nameIn = el('input', { type: 'text', required: true, placeholder: 'Restaurant Name' });
  const phoneIn = el('input', { type: 'tel', required: true, placeholder: '+919876543210' });
  const addrIn = el('input', { type: 'text', required: true, placeholder: 'Street address' });
  const cityIn = el('input', { type: 'text', required: true, placeholder: 'City' });
  const stateIn = el('input', { type: 'text', required: true, placeholder: 'State' });
  const pinIn = el('input', { type: 'text', required: true, placeholder: 'Postal code' });
  const cuisineIn = el('input', { type: 'text', placeholder: 'e.g. Mughlai, Biryani, Grill' });

  container.appendChild(el('div', { className: 'card' }, [
    el('div', { className: 'card-header' }, [el('h3', { text: 'Register Your Restaurant' })]),
    el('div', { className: 'notice-banner', text: 'Restaurants start in Pending Approval and Unverified Halal status until documents are verified by a Zabeat Administrator.' }),
    el('form', {
      onSubmit: async (e) => {
        e.preventDefault();
        try {
          await apiRequest('/api/partner/restaurants', {
            method: 'POST',
            body: {
              name: nameIn.value.trim(),
              phone: phoneIn.value.trim(),
              addressLine1: addrIn.value.trim(),
              city: cityIn.value.trim(),
              state: stateIn.value.trim(),
              postalCode: pinIn.value.trim(),
              cuisineTypes: cuisineIn.value.split(',').map((c) => c.trim()).filter(Boolean),
            },
          });
          toast('Restaurant registered. Please submit documents for approval.');
          onCreated();
        } catch (err) { toast(err.message, 'error'); }
      },
    }, [
      el('div', { className: 'form-grid' }, [
        field('Restaurant Name', nameIn),
        field('Contact Phone', phoneIn),
        field('Address', addrIn),
        field('City', cityIn),
        field('State', stateIn),
        field('Postal Code', pinIn),
        field('Cuisines (comma separated)', cuisineIn),
      ]),
      el('button', { type: 'submit', className: 'btn btn-primary', text: 'Register Restaurant' }),
    ]),
  ]));
}
