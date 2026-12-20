export function money(amount, currency = 'INR') {
  const n = Number(amount || 0);
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  return `${symbol}${n.toFixed(2)}`;
}

export function humanizeStatus(status) {
  if (!status) return '';
  return String(status)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function safeImg(url, fallback = '/order/assets/biryani.jpg') {
  if (!url) return fallback;
  const s = String(url).trim();
  if (s.startsWith('/') || s.startsWith('http://') || s.startsWith('https://')) return s;
  return fallback;
}

export function makeIdempotencyKey(prefix = 'web') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}
