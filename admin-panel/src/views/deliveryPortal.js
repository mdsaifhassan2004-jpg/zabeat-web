import { apiRequest, uploadFileAsBase64 } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, field, toast, clear } from '../components/ui.js';

export async function renderDeliveryPortal(container) {
  container.appendChild(loadingBox('Loading delivery partner console...'));
  const reload = () => { clear(container); renderDeliveryPortal(container); };

  try {
    const { partner } = await apiRequest('/api/delivery/profile');
    clear(container);

    if (!partner) {
      const typeSel = el('select', {}, ['motorcycle', 'scooter', 'bicycle', 'car'].map((t) => el('option', { value: t, text: t })));
      const vehNum = el('input', { type: 'text', required: true, placeholder: 'MH01AB1234' });
      const licNum = el('input', { type: 'text', required: true, placeholder: 'Driving license #' });
      const addrIn = el('input', { type: 'text', required: true, placeholder: 'Residential address' });
      const payoutIn = el('input', { type: 'text', required: true, placeholder: 'Bank A/C or UPI ID for payouts' });
      const docIn = el('input', { type: 'file', accept: '.pdf,.png,.jpg,.jpeg,.webp' });
      container.appendChild(el('div', { className: 'card' }, [
        el('div', { className: 'card-header' }, [el('h3', { text: 'Delivery Partner Onboarding' })]),
        el('form', {
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              const documentFileIds = [];
              if (docIn.files?.[0]) {
                const uploaded = await uploadFileAsBase64(docIn.files[0], 'delivery_doc');
                documentFileIds.push(uploaded.file.id);
              }
              await apiRequest('/api/delivery/onboarding', {
                method: 'POST',
                body: {
                  vehicleType: typeSel.value,
                  vehicleNumber: vehNum.value.trim(),
                  licenseNumber: licNum.value.trim(),
                  residentialAddress: addrIn.value.trim(),
                  payoutAccount: payoutIn.value.trim(),
                  documentFileIds,
                },
              });
              toast('Application submitted for admin verification.');
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }, [
          el('div', { className: 'form-grid' }, [
            field('Vehicle Type', typeSel),
            field('Vehicle Number', vehNum),
            field('License Number', licNum),
            field('Residential Address', addrIn),
            field('Payout Account / UPI', payoutIn),
            field('ID / License Document', docIn),
          ]),
          el('button', { type: 'submit', className: 'btn btn-primary', text: 'Submit Application' }),
        ]),
      ]));
      return;
    }

    if (partner.approval_status !== 'approved') {
      container.appendChild(el('div', { className: 'notice-banner' }, [
        `Your delivery partner application is currently `, statusBadge(partner.approval_status), `. Once an administrator verifies your details, you can go online and accept deliveries.`,
      ]));
      return;
    }

    const [{ assigned, available }, { summary }, { history }] = await Promise.all([
      apiRequest('/api/delivery/assignments'),
      apiRequest('/api/delivery/earnings'),
      apiRequest('/api/delivery/history'),
    ]);

    container.appendChild(el('div', { className: 'kpi-grid' }, [
      el('div', { className: 'kpi-card emerald' }, [el('div', { className: 'kpi-label', text: 'Availability' }), el('div', { style: { marginTop: '8px' } }, statusBadge(partner.is_online ? 'online' : 'offline'))]),
      el('div', { className: 'kpi-card' }, [el('div', { className: 'kpi-label', text: 'Today / Weekly' }), el('div', { className: 'kpi-value', text: `${formatMoney(summary.today_earnings || 0)} / ${formatMoney(summary.weekly_earnings || 0)}` })]),
      el('div', { className: 'kpi-card emerald' }, [el('div', { className: 'kpi-label', text: 'Total Earnings' }), el('div', { className: 'kpi-value', text: formatMoney(summary.total_earnings) })]),
      el('div', { className: 'kpi-card accent' }, [el('div', { className: 'kpi-label', text: 'Deliveries / Rating' }), el('div', { className: 'kpi-value', text: `${summary.deliveries_count} · ★ ${Number(partner.rating_avg || 0).toFixed(1)}` })]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [
        el('h3', { text: 'Shift Status' }),
        el('button', {
          className: `btn ${partner.is_online ? 'btn-danger' : 'btn-primary'}`,
          text: partner.is_online ? 'Go Offline' : 'Go Online',
          onClick: async () => {
            try {
              await apiRequest('/api/delivery/availability', { method: 'PATCH', body: { isOnline: !partner.is_online } });
              toast(partner.is_online ? 'You are now offline.' : 'You are now online.');
              reload();
            } catch (err) { toast(err.message, 'error'); }
          },
        }),
      ]),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Active Assignments' })]),
      dataTable(
        ['Order #', 'Restaurant', 'Drop City', 'Status', 'Actions'],
        assigned.map((a) => {
          const otpIn = el('input', { type: 'text', placeholder: '6-digit OTP', style: { width: '110px' } });
          return [
            a.order_number,
            `${a.restaurant_name} (${a.restaurant_address})`,
            a.addressSnapshot?.city || '—',
            statusBadge(a.status),
            el('div', { className: 'toolbar' }, [
              a.status === 'assigned_to_delivery_partner'
                ? el('button', {
                    className: 'btn btn-primary btn-sm',
                    text: 'Confirm Pickup',
                    onClick: async () => {
                      try {
                        await apiRequest(`/api/delivery/orders/${a.id}/pickup`, { method: 'POST' });
                        toast('Pickup confirmed.');
                        reload();
                      } catch (err) { toast(err.message, 'error'); }
                    },
                  })
                : null,
              ['picked_up', 'out_for_delivery'].includes(a.status)
                ? el('button', {
                    className: 'btn btn-secondary btn-sm',
                    text: 'Send Location',
                    onClick: async () => {
                      if (navigator.geolocation) {
                        navigator.geolocation.getCurrentPosition(async (pos) => {
                          try {
                            await apiRequest(`/api/delivery/orders/${a.id}/location`, {
                              method: 'POST',
                              body: { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
                            });
                            toast('Location updated.');
                            reload();
                          } catch (err) { toast(err.message, 'error'); }
                        }, () => toast('Enable browser geolocation to send live coordinates.', 'error'));
                      } else {
                        toast('Geolocation API unavailable in this browser.', 'error');
                      }
                    },
                  })
                : null,
              ['picked_up', 'out_for_delivery'].includes(a.status) ? otpIn : null,
              ['picked_up', 'out_for_delivery'].includes(a.status)
                ? el('button', {
                    className: 'btn btn-saffron btn-sm',
                    text: 'Verify & Deliver',
                    onClick: async () => {
                      try {
                        await apiRequest(`/api/delivery/orders/${a.id}/complete`, { method: 'POST', body: { deliveryOtp: otpIn.value.trim() } });
                        toast('Delivery completed!');
                        reload();
                      } catch (err) { toast(err.message, 'error'); }
                    },
                  })
                : null,
            ]),
          ];
        }),
        'No active deliveries assigned.'
      ),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Available Requests (Ready for Pickup)' })]),
      dataTable(
        ['Order #', 'Restaurant', 'Drop City', 'Fee', 'Action'],
        available.map((o) => [
          o.order_number, o.restaurant_name, o.addressSnapshot?.city || '—', formatMoney(o.delivery_fee),
          el('button', {
            className: 'btn btn-primary btn-sm',
            text: 'Accept Delivery',
            onClick: async () => {
              try {
                await apiRequest(`/api/delivery/orders/${o.id}/accept`, { method: 'POST' });
                toast(`Accepted ${o.order_number}.`);
                reload();
              } catch (err) { toast(err.message, 'error'); }
            },
          }),
        ]),
        partner.is_online ? 'No orders waiting for pickup.' : 'Go online to view available delivery requests.'
      ),
    ]));

    container.appendChild(el('div', { className: 'card' }, [
      el('div', { className: 'card-header' }, [el('h3', { text: 'Delivery History' })]),
      dataTable(
        ['Order #', 'Restaurant', 'Status', 'Payout', 'Delivered'],
        history.map((h) => [h.order_number, h.restaurant_name, statusBadge(h.order_status), formatMoney(h.total_payout || 0), formatDate(h.delivered_at)]),
        'No past deliveries yet.'
      ),
    ]));
  } catch (err) {
    clear(container);
    container.appendChild(errorBox(err.message));
  }
}
