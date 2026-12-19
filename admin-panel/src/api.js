const TOKEN_KEY = 'zabeat_access_token';
const REFRESH_KEY = 'zabeat_refresh_token';

export function getStoredTokens() {
  return {
    accessToken: localStorage.getItem(TOKEN_KEY) || '',
    refreshToken: localStorage.getItem(REFRESH_KEY) || '',
  };
}

export function setStoredTokens(tokens) {
  if (tokens?.accessToken) localStorage.setItem(TOKEN_KEY, tokens.accessToken);
  if (tokens?.refreshToken) localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
}

export function clearStoredTokens() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

let refreshInFlight = null;

async function tryRefresh() {
  if (refreshInFlight) return refreshInFlight;
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return false;

  refreshInFlight = fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
    .then(async (res) => {
      if (!res.ok) {
        clearStoredTokens();
        return false;
      }
      const data = await res.json();
      setStoredTokens(data.tokens);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });

  return refreshInFlight;
}

export async function apiRequest(path, { method = 'GET', body = undefined, retryOn401 = true } = {}) {
  const { accessToken } = getStoredTokens();
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && retryOn401 && !path.startsWith('/api/auth/login')) {
    const refreshed = await tryRefresh();
    if (refreshed) return apiRequest(path, { method, body, retryOn401: false });
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    if (!res.ok) throw new Error('Failed to download report');
    return res.text();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.code = data?.error?.code || 'HTTP_ERROR';
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function uploadFileAsBase64(file, purpose) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
  return apiRequest('/api/uploads', {
    method: 'POST',
    body: {
      purpose,
      mimeType: file.type,
      fileName: file.name,
      dataBase64: dataUrl,
    },
  });
}

export async function downloadAuthenticatedFile(url, filename = 'document') {
  const { accessToken } = getStoredTokens();
  const res = await fetch(url, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
  if (!res.ok) throw new Error(`Failed to fetch file (${res.status})`);
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}
