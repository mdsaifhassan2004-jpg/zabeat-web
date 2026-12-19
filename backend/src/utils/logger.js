const REDACTED_KEYS = new Set([
  'password',
  'password_hash',
  'current_password',
  'new_password',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'otp',
  'code',
  'secret',
  'api_key',
  'webhook_secret',
  'card_number',
  'cvv',
]);

function redact(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redact(v, depth + 1);
    }
  }
  return out;
}

export function createLogger(nodeEnv = 'development') {
  const silent = nodeEnv === 'test';
  const emit = (level, msg, meta = {}) => {
    if (silent && level !== 'error') return;
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      msg,
      ...redact(meta),
    });
    if (level === 'error') {
      process.stderr.write(`${entry}\n`);
    } else {
      process.stdout.write(`${entry}\n`);
    }
  };
  return {
    debug: (msg, meta) => emit('debug', msg, meta),
    info: (msg, meta) => emit('info', msg, meta),
    warn: (msg, meta) => emit('warn', msg, meta),
    error: (msg, meta) => emit('error', msg, meta),
  };
}
