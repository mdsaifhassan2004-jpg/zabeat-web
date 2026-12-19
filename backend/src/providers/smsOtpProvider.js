/**
 * Pluggable SMS/OTP provider.
 * Replace unconfigured with Twilio / MSG91 HTTP calls once API credentials are provided.
 */
export function createSmsOtpProvider(config, logger) {
  const { provider } = config.sms;

  return {
    name: provider,

    async sendOtp({ destination, code, purpose }) {
      if (provider === 'unconfigured') {
        if (config.isProd) {
          logger.warn('sms.unconfigured_in_prod', { destinationMasked: maskDest(destination), purpose });
          return { delivered: false, status: 'skipped_unconfigured' };
        }
        // In local dev/test, never return OTP in production API responses; logger emits masked notice only.
        logger.debug('sms.dev_otp_dispatched', { destinationMasked: maskDest(destination), purpose, length: code.length });
        return { delivered: false, status: 'dev_logged' };
      }
      logger.info('sms.adapter_pending_keys', { provider, purpose });
      return { delivered: false, status: 'skipped_unconfigured' };
    },
  };
}

function maskDest(val) {
  const s = String(val || '');
  if (s.length <= 4) return '****';
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}
