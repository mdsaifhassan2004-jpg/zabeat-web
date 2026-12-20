import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmsOtpProvider } from '../src/providers/smsOtpProvider.js';

function makeLogger() {
  const events = [];
  return {
    events,
    debug: (msg, meta) => events.push({ level: 'debug', msg, meta }),
    info: (msg, meta) => events.push({ level: 'info', msg, meta }),
    warn: (msg, meta) => events.push({ level: 'warn', msg, meta }),
  };
}

test('smsOtpProvider: Twilio sends real form-encoded POST with Basic auth and never leaks plaintext OTP in logs', async () => {
  const origFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ sid: 'SM_TEST_123' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const logger = makeLogger();
    const provider = createSmsOtpProvider({
      appName: 'Zabeat',
      isProd: false,
      sms: {
        provider: 'twilio',
        twilioAccountSid: 'AC00000000000000000000000000000001',
        twilioAuthToken: 'test-token-not-real',
        twilioFromNumber: '+14238965677',
        otpTtlSeconds: 300,
      },
    }, logger);

    assert.equal(provider.isConfigured(), true);
    const out = await provider.sendOtp({ destination: '9876543210', code: '482910', purpose: 'phone_verify' });
    assert.equal(out.delivered, true);
    assert.equal(out.status, 'sent');
    assert.equal(out.messageSid, 'SM_TEST_123');
    assert.equal(captured.url, 'https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000001/Messages.json');
    assert.ok(captured.init.headers.Authorization.startsWith('Basic '));
    assert.ok(captured.init.body.includes('To=%2B919876543210'));
    assert.ok(captured.init.body.includes('From=%2B14238965677'));
    assert.ok(captured.init.body.includes('482910'));
    assert.ok(!JSON.stringify(logger.events).includes('482910'), 'Logger must never print plaintext OTP');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('smsOtpProvider: Twilio handles missing auth token, HTTP failures, and email destinations safely', async () => {
  const logger = makeLogger();
  const incomplete = createSmsOtpProvider({
    appName: 'Zabeat',
    isProd: false,
    sms: {
      provider: 'twilio',
      twilioAccountSid: 'AC00000000000000000000000000000001',
      twilioAuthToken: '',
      twilioFromNumber: '+14238965677',
    },
  }, logger);
  assert.equal(incomplete.isConfigured(), false);
  assert.equal((await incomplete.sendOtp({ destination: '+919876543210', code: '123456', purpose: 'login' })).status, 'skipped_unconfigured');
  assert.equal((await incomplete.sendOtp({ destination: 'user@example.com', code: '123456', purpose: 'email_verify' })).status, 'email_provider_unconfigured');

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: 21608, message: 'Unverified number' }), { status: 400 });
  try {
    const failing = createSmsOtpProvider({
      appName: 'Zabeat',
      isProd: false,
      sms: {
        provider: 'twilio',
        twilioAccountSid: 'AC00000000000000000000000000000001',
        twilioAuthToken: 'tok',
        twilioFromNumber: '+14238965677',
      },
    }, logger);
    const failRes = await failing.sendOtp({ destination: '+919876543210', code: '123456', purpose: 'login' });
    assert.equal(failRes.delivered, false);
    assert.equal(failRes.errorCode, 21608);
  } finally {
    globalThis.fetch = origFetch;
  }
});
