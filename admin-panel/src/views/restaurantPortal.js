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
        const [{ categories }, { items }, { orders }, { summary, ledger }, { documents }, reports, notifData] = await Promise.all([
          apiRequest(`/api/partner/restaurants/${selectedId}/categories`),
          apiRequest(`/api/partner/restaurants/${selectedId}/items`),
          apiRequest(`/api/partner/restaurants/${selectedId}/orders`),
          apiRequest(`/api/partner/restaurants/${selectedId}/earnings`),
          apiRequest(`/api/partner/restaurants/${selectedId}/documents`),
          apiRequest(`/api/partner/restaurants/${selectedId}/reports`),
          apiRequest('/api/notifications'),
        ]);
        const rest = restaurants.find((r) => r.id === selectedId);
        const periods = reports.periods || {};
        const topItems = reports.topItems || [];
        const notifications = notifData.notifications || [];
        clear(workspace);

        workspace.appendChild(el('div', { className: 'kpi-grid' }, [
          el('div', { className: 'kpi-card emerald' }, [el('div', { className: 'kpi-label', text: 'Approval / Halal' }), el('div', { className: 'toolbar', style: { marginTop: '8px' } }, [statusBadge(rest.approval_status), statusBadge(rest.halal_status)])]),
          el('div', { className: 'kpi-card' }, [el('div', { className: 'kpi-label', text: "Today's Orders / Sales" }), el('div', { className: 'kpi-value', text: `${periods.today_orders || 0} · ${formatMoney(periods.today_sales || 0)}` })]),
          el('div', { className: 'kpi-card' }, [el('div', { className: 'kpi-label', text: 'Weekly / Monthly Sales' }), el('div', { className: 'kpi-value', text: `${formatMoney(periods.weekly_sales || 0)} / ${formatMoney(periods.monthly_sales || 0)}` })]),
          el('div', { className: 'kpi-card emerald' }, [el('div', { className: 'kpi-label', text: 'Net Earnings / Pending' }), el('div', { className: 'kpi-value', text: `${formatMoney(summary.net_total)} / ${formatMoney(summary.pending_payout)}` })]),
          el('div', { className: 'kpi-card accent' }, [el('div', { className: 'kpi-label', text: 'Rating' }), el('div', { className: 'kpi-value', text: `★ ${Number(rest.rating_avg || 0).toFixed(1)} (${rest.rating_count || 0})` })]),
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

        // Live Orders Board with filter tabs & order details
        let orderFilter = 'all';
        const ordersTableWrap = el('div');
        const renderOrdersTable = () => {
          clear(ordersTableWrap);
          const filtered = orders.filter((o) => {
            if (orderFilter === 'incoming') return o.status === 'pending';
            if (orderFilter === 'active') return ['confirmed', 'preparing', 'ready_for_pickup', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(o.status);
            if (orderFilter === 'completed') return o.status === 'delivered';
            if (orderFilter === 'cancelled') return o.status === 'cancelled' || o.status === 'refunded';
            return true;
          });
          ordersTableWrap.appendChild(
            dataTable(
              ['Order #', 'Customer', 'Items', 'Payment', 'Total', 'Status', 'Actions'],
              filtered.map((o) => [
                o.order_number,
                o.customer_name,
                o.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', '),
                `${(o.payment_method || 'cod').toUpperCase()} (${o.payment_status || 'pending'})`,
                formatMoney(o.total_amount, o.currency),
                statusBadge(o.status),
                el('div', { className: 'toolbar' }, [
                  o.status === 'pending' ? el('button', { className: 'btn btn-primary btn-sm', text: 'Accept', onClick: () => updateOrder(o.id, 'confirmed', loadWorkspace) }) : null,
                  o.status === 'pending' ? el('button', {
                    className: 'btn btn-danger btn-sm',
                    text: 'Reject',
                    onClick: () => {
                      const reason = window.prompt('Rejection reason:', 'Kitchen unable to fulfill order');
                      if (reason !== null) updateOrder(o.id, 'cancelled', loadWorkspace, reason);
                    },
                  }) : null,
                  o.status === 'confirmed' ? el('button', { className: 'btn btn-primary btn-sm', text: 'Start Preparing', onClick: () => updateOrder(o.id, 'preparing', loadWorkspace) }) : null,
                  o.status === 'preparing' ? el('button', { className: 'btn btn-saffron btn-sm', text: 'Ready for Pickup', onClick: () => updateOrder(o.id, 'ready_for_pickup', loadWorkspace) }) : null,
                  el('button', {
                    className: 'btn btn-secondary btn-sm',
                    text: 'Details',
                    onClick: () => viewRestaurantOrderDetails(o.id),
                  }),
                ]),
              ]),
              'No orders in this category.'
            )
          );
        };
        renderOrdersTable();

        const filterButtons = [
          ['all', `All (${orders.length})`],
          ['incoming', `Incoming (${orders.filter((o) => o.status === 'pending').length})`],
          ['active', 'Preparing & Active'],
          ['completed', 'Completed'],
          ['cancelled', 'Cancelled'],
        ].map(([key, label]) => el('button', {
          className: 'btn btn-secondary btn-sm',
          text: label,
          onClick: () => { orderFilter = key; renderOrdersTable(); },
        }));

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [
            el('h3', { text: 'Order Management' }),
            el('div', { className: 'toolbar' }, filterButtons),
          ]),
          ordersTableWrap,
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

        // Restaurant Profile, Hours & Media Editor
        const profName = el('input', { type: 'text', required: true, value: rest.name || '' });
        const profPhone = el('input', { type: 'text', required: true, value: rest.phone || '' });
        const profDesc = el('input', { type: 'text', value: rest.description || '', placeholder: 'Short restaurant description' });
        const profHours = el('input', { type: 'text', value: rest.opening_hours_json && rest.opening_hours_json !== '{}' ? rest.opening_hours_json : 'Mon-Sun: 10:00 AM - 11:00 PM' });
        const logoFile = el('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp' });
        const coverFile = el('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp' });

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [el('h3', { text: 'Restaurant Profile & Media' })]),
          el('form', {
            onSubmit: async (e) => {
              e.preventDefault();
              try {
                let logoUrl;
                let coverImageUrl;
                if (logoFile.files?.[0]) {
                  const up = await uploadFileAsBase64(logoFile.files[0], 'restaurant_image');
                  logoUrl = up.file.url;
                }
                if (coverFile.files?.[0]) {
                  const up = await uploadFileAsBase64(coverFile.files[0], 'restaurant_image');
                  coverImageUrl = up.file.url;
                }
                await apiRequest(`/api/partner/restaurants/${rest.id}`, {
                  method: 'PATCH',
                  body: {
                    name: profName.value.trim(),
                    phone: profPhone.value.trim(),
                    description: profDesc.value.trim(),
                    openingHours: { schedule: profHours.value.trim() },
                    ...(logoUrl ? { logoUrl } : {}),
                    ...(coverImageUrl ? { coverImageUrl } : {}),
                  },
                });
                toast('Restaurant profile updated.');
                loadWorkspace();
              } catch (err) { toast(err.message, 'error'); }
            },
          }, [
            el('div', { className: 'form-grid' }, [
              field('Restaurant Name', profName),
              field('Contact Phone', profPhone),
              field('Description', profDesc),
              field('Opening Hours', profHours),
              field('Logo Image', logoFile),
              field('Cover Image', coverFile),
            ]),
            el('button', { type: 'submit', className: 'btn btn-secondary btn-sm', text: 'Save Profile & Media' }),
          ]),
        ]));

        // Menu Manager
        const catIn = el('input', { type: 'text', required: true, placeholder: 'New category (e.g. Signature Biryani)' });
        const itemCat = el('select', {}, categories.map((c) => el('option', { value: c.id, text: c.name })));
        const itemName = el('input', { type: 'text', required: true, placeholder: 'Dish name' });
        const itemDesc = el('input', { type: 'text', placeholder: 'Dish description' });
        const itemPrice = el('input', { type: 'number', required: true, step: '0.01', min: '0', placeholder: '299' });
        const itemVeg = el('select', {}, [el('option', { value: 'false', text: 'Non-Veg' }), el('option', { value: 'true', text: 'Vegetarian' })]);
        const itemImage = el('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp' });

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
                    let imageUrl;
                    if (itemImage.files?.[0]) {
                      const up = await uploadFileAsBase64(itemImage.files[0], 'food_image');
                      imageUrl = up.file.url;
                    }
                    await apiRequest(`/api/partner/restaurants/${rest.id}/items`, {
                      method: 'POST',
                      body: {
                        categoryId: itemCat.value,
                        name: itemName.value.trim(),
                        description: itemDesc.value.trim(),
                        price: Number(itemPrice.value),
                        isVeg: itemVeg.value === 'true',
                        ...(imageUrl ? { imageUrl } : {}),
                      },
                    });
                    toast('Menu item added.');
                    loadWorkspace();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }, [
                field('Category', itemCat), field('Item Name', itemName), field('Description', itemDesc),
                field('Price', itemPrice), field('Diet', itemVeg), field('Food Image', itemImage),
                el('div', { className: 'field', style: { display: 'flex', alignItems: 'flex-end' } }, [el('button', { type: 'submit', className: 'btn btn-primary', text: 'Add Item' })]),
              ])
            : el('div', { className: 'notice-banner', text: 'Create a food category first to add menu items.' }),
          dataTable(
            ['Dish', 'Price', 'Type', 'Halal Status', 'Availability', 'Actions'],
            items.map((i) => [
              i.name, formatMoney(i.price), i.is_veg ? 'Veg' : 'Non-Veg', statusBadge(i.halal_status),
              statusBadge(i.is_available ? 'active' : 'suspended'),
              el('div', { className: 'toolbar' }, [
                el('button', {
                  className: 'btn btn-secondary btn-sm',
                  text: i.is_available ? 'Mark Sold Out' : 'Mark Available',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/partner/restaurants/${rest.id}/items/${i.id}`, { method: 'PATCH', body: { isAvailable: !i.is_available } });
                      loadWorkspace();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
                el('button', {
                  className: 'btn btn-danger btn-sm',
                  text: 'Delete',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/partner/restaurants/${rest.id}/items/${i.id}`, { method: 'DELETE' });
                      toast('Item deleted.');
                      loadWorkspace();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
              ]),
            ]),
            'No menu items yet.'
          ),
        ]));

        workspace.appendChild(el('div', { className: 'grid-2' }, [
          el('div', { className: 'card' }, [
            el('div', { className: 'card-header' }, [el('h3', { text: 'Top Selling Items' })]),
            dataTable(
              ['Item', 'Units Sold', 'Revenue'],
              topItems.map((t) => [t.item_name, String(t.units_sold), formatMoney(t.revenue)]),
              'No sales data yet.'
            ),
          ]),
          el('div', { className: 'card' }, [
            el('div', { className: 'card-header' }, [
              el('h3', { text: 'Notifications' }),
              el('button', {
                className: 'btn btn-secondary btn-sm',
                text: 'Mark All Read',
                onClick: async () => {
                  try {
                    await apiRequest('/api/notifications/read-all', { method: 'POST' });
                    toast('Notifications marked read.');
                    loadWorkspace();
                  } catch (err) { toast(err.message, 'error'); }
                },
              }),
            ]),
            dataTable(
              ['Title', 'Message', 'Date'],
              notifications.slice(0, 8).map((n) => [n.title, n.body, formatDate(n.created_at)]),
              'No notifications yet.'
            ),
          ]),
        ]));

        workspace.appendChild(el('div', { className: 'card' }, [
          el('div', { className: 'card-header' }, [el('h3', { text: 'Earnings & Settlement Ledger' })]),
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

async function updateOrder(orderId, status, reload, note = '') {
  try {
    await apiRequest(`/api/orders/${orderId}/status`, { method: 'PATCH', body: { status, note } });
    toast(`Order moved to ${status.replace(/_/g, ' ')}.`);
    reload();
  } catch (err) { toast(err.message, 'error'); }
}

async function viewRestaurantOrderDetails(orderId) {
  try {
    const { order } = await apiRequest(`/api/orders/${orderId}`);
    const addr = order.addressSnapshot || {};
    const itemsText = (order.items || []).map((i) => `• ${i.quantity}x ${i.item_name} (${formatMoney(i.line_total, order.currency)})`).join('\n');
    const historyText = (order.statusHistory || []).map((h) => `${h.to_status} (${h.changed_by_role})${h.note ? `: ${h.note}` : ''}`).join('\n');
    window.alert(
      `Order ${order.order_number}\nStatus: ${order.status}\nPayment: ${(order.payment_method || '').toUpperCase()} (${order.payment_status})\nTotal: ${formatMoney(order.total_amount, order.currency)}\n\nDeliver to:\n${addr.recipientName || ''} - ${addr.line1 || ''}, ${addr.city || ''}\n\nItems:\n${itemsText}\n\nHistory:\n${historyText}`
    );
  } catch (err) { toast(err.message, 'error'); }
}

const INDIAN_STATES_AND_UTS = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam',
  'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh',
  'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

function renderOnboardingForm(container, onCreated) {
  const nameIn = el('input', { type: 'text', required: true, placeholder: 'Restaurant Name' });
  const phoneIn = el('input', { type: 'tel', required: true, placeholder: '+919876543210' });
  const addrIn = el('input', { type: 'text', required: true, placeholder: 'Street address' });
  const cityIn = el('input', { type: 'text', required: true, placeholder: 'City' });
  const stateListId = 'zabeat-indian-states';
  const stateList = el('datalist', { id: stateListId },
    INDIAN_STATES_AND_UTS.map((s) => el('option', { value: s }))
  );
  const stateIn = el('input', {
    type: 'text',
    list: stateListId,
    required: true,
    placeholder: 'Search or select State / UT...',
  });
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
        field('State', el('div', {}, [stateIn, stateList])),
        field('Postal Code', pinIn),
        field('Cuisines (comma separated)', cuisineIn),
      ]),
      el('button', { type: 'submit', className: 'btn btn-primary', text: 'Register Restaurant' }),
    ]),
  ]));
}
