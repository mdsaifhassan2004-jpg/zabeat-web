import { unprocessable } from './errors.js';

export function cleanString(val, { min = 0, max = 500, field = 'field', trim = true } = {}) {
  if (val === undefined || val === null) {
    if (min > 0) throw unprocessable(`${field} is required`, 'VALIDATION_ERROR', { field });
    return '';
  }
  if (typeof val !== 'string') {
    throw unprocessable(`${field} must be a string`, 'VALIDATION_ERROR', { field });
  }
  const out = trim ? val.trim() : val;
  if (out.length < min) {
    throw unprocessable(`${field} must be at least ${min} characters`, 'VALIDATION_ERROR', { field });
  }
  if (out.length > max) {
    throw unprocessable(`${field} must be at most ${max} characters`, 'VALIDATION_ERROR', { field });
  }
  return out;
}

export function optionalString(val, opts = {}) {
  if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
    return null;
  }
  return cleanString(val, opts);
}

export function validateEmail(val, { required = false } = {}) {
  if (val === undefined || val === null || String(val).trim() === '') {
    if (required) throw unprocessable('Email is required', 'VALIDATION_ERROR', { field: 'email' });
    return null;
  }
  const email = String(val).trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw unprocessable('Invalid email address', 'VALIDATION_ERROR', { field: 'email' });
  }
  return email;
}

export function validatePhone(val, { required = false } = {}) {
  if (val === undefined || val === null || String(val).trim() === '') {
    if (required) throw unprocessable('Phone number is required', 'VALIDATION_ERROR', { field: 'phone' });
    return null;
  }
  const cleaned = String(val).trim().replace(/[\s()-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(cleaned)) {
    throw unprocessable('Invalid phone number (expected 7-15 digits, optional leading +)', 'VALIDATION_ERROR', { field: 'phone' });
  }
  return cleaned;
}

export function validatePassword(val, field = 'password') {
  if (typeof val !== 'string' || val.length < 8 || val.length > 128) {
    throw unprocessable(`${field} must be between 8 and 128 characters`, 'VALIDATION_ERROR', { field });
  }
  if (!/[A-Za-z]/.test(val) || !/[0-9]/.test(val)) {
    throw unprocessable(`${field} must contain at least one letter and one number`, 'VALIDATION_ERROR', { field });
  }
  return val;
}

export function validateEnum(val, allowed, field = 'field', { required = true, fallback = null } = {}) {
  if (val === undefined || val === null || val === '') {
    if (!required) return fallback;
    throw unprocessable(`${field} is required`, 'VALIDATION_ERROR', { field, allowed });
  }
  if (!allowed.includes(val)) {
    throw unprocessable(`${field} must be one of: ${allowed.join(', ')}`, 'VALIDATION_ERROR', { field, allowed });
  }
  return val;
}

export function validateNumber(val, { min = -Infinity, max = Infinity, integer = false, required = true, fallback = null, field = 'field' } = {}) {
  if (val === undefined || val === null || val === '') {
    if (!required) return fallback;
    throw unprocessable(`${field} is required`, 'VALIDATION_ERROR', { field });
  }
  const num = Number(val);
  if (!Number.isFinite(num)) {
    throw unprocessable(`${field} must be a valid number`, 'VALIDATION_ERROR', { field });
  }
  if (integer && !Number.isInteger(num)) {
    throw unprocessable(`${field} must be an integer`, 'VALIDATION_ERROR', { field });
  }
  if (num < min || num > max) {
    throw unprocessable(`${field} must be between ${min} and ${max}`, 'VALIDATION_ERROR', { field });
  }
  return num;
}

export function validateBoolean(val, fallback = false) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  return fallback;
}

export function validateUrlOrRelative(val, field = 'url') {
  if (val === undefined || val === null || String(val).trim() === '') return null;
  const s = String(val).trim();
  if (s.length > 1000) throw unprocessable(`${field} is too long`, 'VALIDATION_ERROR', { field });
  if (s.startsWith('/api/uploads/public/') || s.startsWith('/uploads/')) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('bad protocol');
    }
    return parsed.toString();
  } catch {
    throw unprocessable(`${field} must be an http(s) URL or valid local upload path`, 'VALIDATION_ERROR', { field });
  }
}

export function sanitizeCsvCell(val) {
  const s = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function parseJsonSafe(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function parsePagination(query, { maxLimit = 100, defaultLimit = 20 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit ?? String(defaultLimit), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}
