import net from 'node:net';
import { badRequest } from './errors.js';

export async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(badRequest(`Request body exceeds ${maxBytes} byte limit`, 'PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

export async function parseJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return { body: {}, rawBody: Buffer.alloc(0) };
  }
  const rawBody = await readRawBody(req, maxBytes);
  if (rawBody.length === 0) {
    return { body: {}, rawBody };
  }
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType && !contentType.includes('application/json') && !contentType.includes('text/plain')) {
    return { body: {}, rawBody };
  }
  try {
    const parsed = JSON.parse(rawBody.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw badRequest('JSON body must be an object');
    }
    return { body: parsed, rawBody };
  } catch (err) {
    if (err.statusCode) throw err;
    throw badRequest('Malformed JSON body', 'INVALID_JSON');
  }
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const json = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(json);
}

export function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
    ...extraHeaders,
  });
  res.end(text);
}

export function parseQuery(searchParams) {
  const out = {};
  for (const [k, v] of searchParams.entries()) {
    out[k] = v;
  }
  return out;
}

export function getClientIp(req, trustProxyHops = 0) {
  const remote = req.socket?.remoteAddress || 'unknown';
  const hops = Number.isInteger(trustProxyHops) ? trustProxyHops : (trustProxyHops ? 1 : 0);
  if (hops <= 0) {
    return remote;
  }
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff !== 'string' || !xff.trim()) {
    return remote;
  }
  // Take the IP appended by the outermost trusted proxy hop from the right,
  // ignoring any client-spoofed leftmost entries.
  const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return remote;
  const idx = Math.max(0, parts.length - hops);
  const candidate = parts[idx];
  return net.isIP(candidate) ? candidate : remote;
}
