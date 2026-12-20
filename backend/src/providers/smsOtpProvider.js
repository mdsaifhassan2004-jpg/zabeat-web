/**
 * Pluggable SMS/OTP provider.
 * Supports Twilio Messages REST API when SMS_PROVIDER=twilio and
 * TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER are set.
 */
export function createSmsOtpProvider(config, logger) {
  const {
    provider,
    twilioAccountSid,
    twilioAuthToken,
    twilioFromNumber,
    otpTtlSeconds = 300,
  } = config.sms;

  const twilioConfigured = Boolean(
    provider === 'twilio' && twilioAccountSid && twilioAuthToken && twilioFromNumber
  );

  return {
    name: provider,
    isConfigured: () => twilioConfigured,

    async sendOtp({ destination, code, purpose }) {
      if (String(destination || '').includes('@')) {
        logger.info('sms.email_provider_missing', { destinationMasked: maskDest(destination), purpose });
        return { delivered: false, status: 'email_provider_unconfigured' };
      }

      if (provider === 'unconfigured') {
        if (config.isProd) {
          logger.warn('sms.unconfigured_in_prod', { destinationMasked: maskDest(destination), purpose });
          return { delivered: false, status: 'skipped_unconfigured' };
        }
        // In local dev/test, never return or log plaintext OTP.
        logger.debug('sms.dev_otp_dispatched', { destinationMasked: maskDest(destination), purpose, length: code.length });
        return { delivered: false, status: 'dev_logged' };
      }

      if (provider === 'twilio') {
        if (!twilioAccountSid || !twilioAuthToken || !twilioFromNumber) {
          logger.warn('sms.twilio_missing_credentials', {
            hasAccountSid: Boolean(twilioAccountSid),
            hasAuthToken: Boolean(twilioAuthToken),
            hasFromNumber: Boolean(twilioFromNumber),
            purpose,
          });
          return { delivered: false, status: 'skipped_unconfigured' };
        }

        const toNumber = normalizeE164(destination);
        const minutes = Math.max(1, Math.round(otpTtlSeconds / 60));
        const appName = config.appName || 'Zabeat';
        const messageBody = `Your ${appName} verification code is ${code}. It expires in ${minutes} minute(s). Do not share this code.`;

        const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioAccountSid)}/Messages.json`;
        const authHeader = `Basic ${Buffer.from(`${twilioAccountSid}:${twilioAuthToken}`).toString('base64')}`;
        const formBody = new URLSearchParams({
          To: toNumber,
          From: twilioFromNumber,
          Body: messageBody,
        });

        try {
          const resp = await fetch(url, {
            method: 'POST',
            headers: {
              Authorization: authHeader,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: formBody.toString(),
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            const errData = await resp.json().catch(() => ({}));
            logger.warn('sms.twilio_send_failed', {
              status: resp.status,
              twilioCode: errData.code || null,
              destinationMasked: maskDest(toNumber),
              purpose,
            });
            return { delivered: false, status: 'failed', errorCode: errData.code || `HTTP_${resp.status}` };
          }
          const data = await resp.json().catch(() => ({}));
          logger.info('sms.twilio_sent', {
            sid: data.sid || null,
            destinationMasked: maskDest(toNumber),
            purpose,
          });
          return { delivered: true, status: 'sent', messageSid: data.sid || null };
        } catch (err) {
          logger.warn('sms.twilio_network_error', {
            destinationMasked: maskDest(toNumber),
            purpose,
            message: err?.message || 'network_error',
          });
          return { delivered: false, status: 'failed', errorCode: 'NETWORK_ERROR' };
        }
      }

      logger.info('sms.adapter_pending_keys', { provider, purpose });
      return { delivered: false, status: 'skipped_unconfigured' };
    },
  };
}

function normalizeE164(val) {
  const cleaned = String(val || '').replace(/[\s()-]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  return `+${cleaned}`;
}

function maskDest(val) {
  const s = String(val || '');
  if (s.length <= 4) return '****';
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}
