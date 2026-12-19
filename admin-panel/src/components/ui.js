// XSS-safe DOM builders: always populate untrusted values via textContent.
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'className') {
      node.className = val;
    } else if (key === 'text') {
      node.textContent = String(val);
    } else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (key === 'style' && typeof val === 'object') {
      Object.assign(node.style, val);
    } else {
      node.setAttribute(key, val === true ? '' : String(val));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function toast(message, type = 'success') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const item = el('div', { className: `toast ${type === 'error' ? 'error' : ''}`, text: message });
  root.appendChild(item);
  setTimeout(() => item.remove(), 3800);
}

export function statusBadge(status) {
  const s = String(status || 'unknown').toLowerCase();
  let cls = 'badge-muted';
  if (['approved', 'verified', 'delivered', 'paid', 'succeeded', 'active', 'online', 'processed', 'resolved', 'settled'].includes(s)) {
    cls = 'badge-success';
  } else if (['pending', 'pending_review', 'preparing', 'ready_for_pickup', 'cod_pending', 'in_progress', 'open', 'offered'].includes(s)) {
    cls = 'badge-warn';
  } else if (['rejected', 'suspended', 'cancelled', 'failed', 'expired', 'refunded'].includes(s)) {
    cls = 'badge-danger';
  } else if (['confirmed', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery', 'accepted'].includes(s)) {
    cls = 'badge-info';
  }
  return el('span', { className: `badge ${cls}`, text: s.replace(/_/g, ' ') });
}

export function loadingBox(message = 'Loading...') {
  return el('div', { className: 'state-box', text: message });
}

export function emptyBox(message = 'No records yet.') {
  return el('div', { className: 'state-box', text: message });
}

export function errorBox(message) {
  return el('div', { className: 'state-box error', text: message });
}

export function dataTable(headers, rows, emptyMsg = 'No records found.') {
  if (!rows || rows.length === 0) return emptyBox(emptyMsg);
  const thead = el('thead', {}, el('tr', {}, headers.map((h) => el('th', { text: h }))));
  const tbody = el('tbody', {}, rows.map((cells) =>
    el('tr', {}, cells.map((cell) => el('td', {}, cell instanceof Node ? cell : String(cell ?? '—'))))
  ));
  return el('div', { className: 'table-wrap' }, el('table', {}, [thead, tbody]));
}

export function openModal(title, contentNode) {
  const root = document.getElementById('modal-root');
  clear(root);
  const close = () => clear(root);
  const backdrop = el('div', {
    className: 'modal-backdrop',
    onClick: (e) => { if (e.target === backdrop) close(); },
  }, [
    el('div', { className: 'modal-card', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { className: 'modal-head' }, [
        el('h3', { text: title }),
        el('button', { className: 'btn btn-secondary btn-sm', text: 'Close', onClick: close }),
      ]),
      contentNode,
    ]),
  ]);
  root.appendChild(backdrop);
  return { close };
}

export function svgBarChart(series, valueKey = 'revenue', labelKey = 'day') {
  if (!series || series.length === 0) return emptyBox('Revenue chart populates as orders are placed.');
  const ns = 'http://www.w3.org/2000/svg';
  const width = Math.max(420, series.length * 46);
  const height = 180;
  const maxVal = Math.max(1, ...series.map((d) => Number(d[valueKey] || 0)));
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', String(height));

  const barW = Math.max(16, Math.floor((width - 40) / series.length) - 10);
  series.forEach((d, idx) => {
    const val = Number(d[valueKey] || 0);
    const barH = Math.max(4, Math.round((val / maxVal) * 124));
    const x = 20 + idx * (barW + 10);
    const y = 140 - barH;

    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(barW));
    rect.setAttribute('height', String(barH));
    rect.setAttribute('rx', '4');
    rect.setAttribute('fill', '#0f5c4d');
    const title = document.createElementNS(ns, 'title');
    title.textContent = `${d[labelKey]}: ${val}`;
    rect.appendChild(title);
    svg.appendChild(rect);

    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('x', String(x + barW / 2));
    txt.setAttribute('y', '160');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('font-size', '10');
    txt.setAttribute('fill', '#5a6c66');
    txt.textContent = String(d[labelKey] || '').slice(5);
    svg.appendChild(txt);
  });

  return el('div', { className: 'chart-wrap' }, svg);
}

export function field(label, inputEl) {
  return el('div', { className: 'field' }, [el('label', { text: label }), inputEl]);
}
