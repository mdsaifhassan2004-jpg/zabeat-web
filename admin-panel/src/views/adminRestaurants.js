import { apiRequest, downloadAuthenticatedFile } from '../api.js';
import { formatMoney, formatDate } from '../state.js';
import { el, loadingBox, errorBox, dataTable, statusBadge, openModal, field, toast } from '../components/ui.js';

export async function renderAdminRestaurants(container) {
  let approvalFilter = '';
  let halalFilter = '';
  const listWrap = el('div');

  const openHalalModal = (r, reload) => {
    const statusSel = el('select', {}, [
      el('option', { value: 'verified', text: 'Verified' }),
      el('option', { value: 'rejected', text: 'Rejected' }),
      el('option', { value: 'expired', text: 'Expired' }),
      el('option', { value: 'unverified', text: 'Unverified' }),
    ]);
    statusSel.value = r.halal_status === 'pending_review' ? 'verified' : r.halal_status;
    const authIn = el('input', { type: 'text', value: r.halal_authority || '', placeholder: 'e.g. Jamiat Ulama-i-Hind Halal Trust' });
    const certIn = el('input', { type: 'text', value: r.halal_certificate_number || '', placeholder: 'Certificate Number' });
    const expIn = el('input', { type: 'date', value: r.halal_expires_at ? r.halal_expires_at.slice(0, 10) : '' });
    const notesIn = el('textarea', { placeholder: 'Verification notes / inspection outcome' });

    const modal = openModal(`Halal Verification — ${r.name}`, el('form', {
      onSubmit: async (e) => {
        e.preventDefault();
        try {
          await apiRequest(`/api/admin/restaurants/${r.id}/halal-verify`, {
            method: 'POST',
            body: {
              status: statusSel.value,
              authority: authIn.value.trim() || undefined,
              certificateNumber: certIn.value.trim() || undefined,
              expiresAt: expIn.value ? new Date(expIn.value).toISOString() : undefined,
              reviewNotes: notesIn.value.trim(),
            },
          });
          toast(`Halal verification updated to ${statusSel.value}.`);
          modal.close();
          reload();
        } catch (err) { toast(err.message, 'error'); }
      },
    }, [
      el('div', { className: 'notice-banner', text: 'Only mark Verified after inspecting authentic halal documentation. Zabeat never auto-claims halal status.' }),
      field('Halal Verification Status', statusSel),
      field('Certifying Authority', authIn),
      field('Certificate Number', certIn),
      field('Certificate Expiry Date', expIn),
      field('Review Notes', notesIn),
      el('button', { type: 'submit', className: 'btn btn-primary btn-block', text: 'Save Halal Decision' }),
    ]));
  };

  const openDetailsModal = async (r, reload) => {
    try {
      const detail = await apiRequest(`/api/admin/restaurants/${r.id}`);
      openModal(`Restaurant — ${r.name}`, el('div', {}, [
        el('p', { text: `City: ${r.city}, ${r.state} · Owner: ${r.owner_name} (${r.owner_phone || r.owner_email || '—'})` }),
        el('p', { text: `Docs submitted: ${detail.documents.length} · Menu items: ${detail.menuItems.length}` }),
        el('h4', { text: 'Submitted Documents' }),
        dataTable(
          ['Type', 'File', 'Doc #', 'Review Status', 'Actions'],
          detail.documents.map((d) => [
            d.doc_type.replace(/_/g, ' '),
            d.original_name,
            d.document_number || '—',
            statusBadge(d.review_status),
            el('div', { className: 'toolbar' }, [
              el('button', {
                className: 'btn btn-secondary btn-sm',
                text: 'Download',
                onClick: () => downloadAuthenticatedFile(`/api/uploads/private/${d.file_id}`, d.original_name).catch((err) => toast(err.message, 'error')),
              }),
              el('button', {
                className: 'btn btn-primary btn-sm',
                text: 'Approve',
                onClick: async () => {
                  try {
                    await apiRequest(`/api/admin/restaurant-documents/${d.id}`, { method: 'PATCH', body: { reviewStatus: 'approved' } });
                    toast('Document approved.');
                    await reload();
                    await openDetailsModal(r, reload);
                  } catch (err) { toast(err.message, 'error'); }
                },
              }),
            ]),
          ]),
          'No documents uploaded yet.'
        ),
        el('h4', { text: 'Verification History' }),
        dataTable(
          ['Type', 'Status', 'Authority', 'Cert #', 'Date'],
          detail.verifications.map((v) => [v.verification_type, statusBadge(v.status), v.certifying_body || '—', v.certificate_number || '—', formatDate(v.created_at)]),
          'No verification records yet.'
        ),
      ]));
    } catch (err) { toast(err.message, 'error'); }
  };

  const load = async () => {
    listWrap.textContent = '';
    listWrap.appendChild(loadingBox('Loading restaurants...'));
    try {
      const qs = new URLSearchParams();
      if (approvalFilter) qs.set('approvalStatus', approvalFilter);
      if (halalFilter) qs.set('halalStatus', halalFilter);
      const { restaurants } = await apiRequest(`/api/admin/restaurants?${qs.toString()}`);
      listWrap.textContent = '';
      listWrap.appendChild(dataTable(
        ['Restaurant', 'City', 'Owner', 'Approval', 'Halal Status', 'Orders / Revenue', 'Actions'],
        restaurants.map((r) => [
          el('div', {}, [el('strong', { text: r.name }), el('div', { style: { fontSize: '11px', color: '#5a6c66' }, text: `${r.docs_count} doc(s)` })]),
          r.city,
          r.owner_name,
          statusBadge(r.approval_status),
          statusBadge(r.halal_status),
          `${r.orders_count} / ${formatMoney(r.revenue_total)}`,
          el('div', { className: 'toolbar' }, [
            el('button', { className: 'btn btn-secondary btn-sm', text: 'Inspect Docs', onClick: () => openDetailsModal(r, load) }),
            el('button', { className: 'btn btn-saffron btn-sm', text: 'Halal Review', onClick: () => openHalalModal(r, load) }),
            r.approval_status !== 'approved'
              ? el('button', {
                  className: 'btn btn-primary btn-sm',
                  text: 'Approve',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/restaurants/${r.id}/approval`, { method: 'POST', body: { decision: 'approved' } });
                      toast(`${r.name} approved.`);
                      load();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                })
              : el('button', {
                  className: 'btn btn-danger btn-sm',
                  text: 'Suspend',
                  onClick: async () => {
                    try {
                      await apiRequest(`/api/admin/restaurants/${r.id}/approval`, { method: 'POST', body: { decision: 'suspended', reason: 'Suspended by admin' } });
                      toast(`${r.name} suspended.`);
                      load();
                    } catch (err) { toast(err.message, 'error'); }
                  },
                }),
          ]),
        ]),
        'No restaurants registered yet.'
      ));
    } catch (err) {
      listWrap.textContent = '';
      listWrap.appendChild(errorBox(err.message));
    }
  };

  const apSel = el('select', { onChange: (e) => { approvalFilter = e.target.value; load(); } }, [
    el('option', { value: '', text: 'All Approval States' }),
    el('option', { value: 'pending', text: 'Pending' }),
    el('option', { value: 'approved', text: 'Approved' }),
    el('option', { value: 'rejected', text: 'Rejected' }),
    el('option', { value: 'suspended', text: 'Suspended' }),
  ]);
  const hlSel = el('select', { onChange: (e) => { halalFilter = e.target.value; load(); } }, [
    el('option', { value: '', text: 'All Halal States' }),
    el('option', { value: 'unverified', text: 'Unverified' }),
    el('option', { value: 'pending_review', text: 'Pending Review' }),
    el('option', { value: 'verified', text: 'Verified' }),
    el('option', { value: 'rejected', text: 'Rejected' }),
  ]);

  container.appendChild(el('div', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h3', { text: 'Restaurants & Halal Verification' }),
      el('div', { className: 'toolbar' }, [apSel, hlSel]),
    ]),
    listWrap,
  ]));

  await load();
}
