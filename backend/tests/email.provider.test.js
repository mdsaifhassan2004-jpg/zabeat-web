import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailOtpProvider } from '../src/providers/emailOtpProvider.js';

function makeLogger() {
  const events = [];
  return {
    events,
    debug: (msg, meta) => events.push({ level: 'debug', msg, meta }),
    info: (msg, meta) => events.push({ level: 'info', msg, meta }),
    warn: (msg, meta) => events.push({ level: 'warn', msg, meta }),
  };
}

test('emailOtpProvider: Resend sends real JSON POST with Bearer auth and never logs plaintext OTP', async () => {
  const origFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ id: 'em_test_001' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const logger = makeLogger();
    const provider = createEmailOtpProvider({
      appName: 'Zabeat',
      isProd: false,
      sms: { otpTtlSeconds: 300 },
      email: { provider: 'resend', from: 'Zabeat <no-reply@zabeat.test>', resendApiKey: 're_test_key' },
    }, logger);
    assert.equal(provider.isConfigured(), true);
    const out = await provider.sendOtp({ destination: 'alice@example.com', code: '739152', purpose: 'email_verify' });
    assert.equal(out.delivered, true);
    assert.equal(out.status, 'sent');
    assert.equal(captured.url, 'https://api.resend.com/emails');
    assert.equal(captured.init.headers.Authorization, 'Bearer re_test_key');
    assert.ok(captured.init.body.includes('739152'));
    assert.ok(!JSON.stringify(logger.events).includes('739152'), 'Logger must never leak plaintext OTP');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('emailOtpProvider: Brevo sends real POST and unconfigured/missing keys fail cleanly', async () => {
  const logger = makeLogger();
  const uncfg = createEmailOtpProvider({ appName: 'Zabeat', isProd: false, email: { provider: 'unconfigured' } }, logger);
  assert.equal(uncfg.isConfigured(), false);
  assert.equal((await uncfg.sendOtp({ destination: 'a@b.com', code: '111222', purpose: 'login' })).status, 'skipped_unconfigured');

  const missing = createEmailOtpProvider({ appName: 'Zabeat', isProd: false, email: { provider: 'resend', from: 'no-reply@x.com' } }, logger);
  assert.equal(missing.isConfigured(), false);
  assert.equal((await missing.sendOtp({ destination: 'a@b.com', code: '111222', purpose: 'login' })).status, 'skipped_unconfigured');

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ messageId: 'br_123' }), { status: 201 });
  try {
    const brevo = createEmailOtpProvider({
      appName: 'Zabeat',
      isProd: false,
      email: { provider: 'brevo', from: 'Zabeat <no-reply@zabeat.test>', brevoApiKey: 'xkeysib_test' },
    }, logger);
    const out = await brevo.sendOtp({ destination: 'bob@example.com', code: '654321', purpose: 'password_reset' });
    assert.equal(out.delivered, true);
    assert.equal(out.messageId, 'br_123');
  } finally {
    globalThis.fetch = origFetch;
  }
});
