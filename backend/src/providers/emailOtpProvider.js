import tls from 'node:tls';

/**
 * Pluggable Email/OTP provider (zero external dependencies).
 * Supported EMAIL_PROVIDER values:
 *   - unconfigured (dev-masked log only; never logs plaintext OTP)
 *   - resend       (requires RESEND_API_KEY, EMAIL_FROM)
 *   - brevo        (requires BREVO_API_KEY, EMAIL_FROM)
 *   - smtp         (implicit TLS port 465; requires SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM)
 */
export function createEmailOtpProvider(config, logger) {
  const emailCfg = config.email || {};
  const provider = String(emailCfg.provider || 'unconfigured').toLowerCase();
  const fromAddress = emailCfg.from || '';

  const isConfigured = () => {
    if (provider === 'resend') return Boolean(emailCfg.resendApiKey && fromAddress);
    if (provider === 'brevo') return Boolean(emailCfg.brevoApiKey && fromAddress);
    if (provider === 'smtp') return Boolean(emailCfg.smtpHost && emailCfg.smtpUser && emailCfg.smtpPass && fromAddress);
    return false;
  };

  return {
    name: provider,
    isConfigured,

    async sendOtp({ destination, code, purpose }) {
      const appName = config.appName || 'Zabeat';
      const minutes = Math.max(1, Math.round((config.sms?.otpTtlSeconds || 300) / 60));
      const subject = `${appName} verification code`;
      const text = `Your ${appName} verification code (${purpose.replace(/_/g, ' ')}) is ${code}.\nIt expires in ${minutes} minute(s). Do not share this code with anyone.`;

      if (provider === 'unconfigured') {
        if (config.isProd) {
          logger.warn('email.unconfigured_in_prod', { destinationMasked: maskEmail(destination), purpose });
        } else {
          logger.debug('email.dev_otp_dispatched', { destinationMasked: maskEmail(destination), purpose, length: code.length });
        }
        return { delivered: false, status: 'skipped_unconfigured' };
      }

      if (!isConfigured()) {
        logger.warn('email.missing_credentials', { provider, purpose });
        return { delivered: false, status: 'skipped_unconfigured' };
      }

      try {
        if (provider === 'resend') {
          const resp = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${emailCfg.resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ from: fromAddress, to: [destination], subject, text }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            logger.warn('email.resend_failed', { status: resp.status, destinationMasked: maskEmail(destination), purpose });
            return { delivered: false, status: 'failed', errorCode: `HTTP_${resp.status}` };
          }
          const data = await resp.json().catch(() => ({}));
          logger.info('email.resend_sent', { id: data.id || null, destinationMasked: maskEmail(destination), purpose });
          return { delivered: true, status: 'sent', messageId: data.id || null };
        }

        if (provider === 'brevo') {
          const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
              'api-key': emailCfg.brevoApiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              sender: parseSender(fromAddress, appName),
              to: [{ email: destination }],
              subject,
              textContent: text,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            logger.warn('email.brevo_failed', { status: resp.status, destinationMasked: maskEmail(destination), purpose });
            return { delivered: false, status: 'failed', errorCode: `HTTP_${resp.status}` };
          }
          const data = await resp.json().catch(() => ({}));
          logger.info('email.brevo_sent', { id: data.messageId || null, destinationMasked: maskEmail(destination), purpose });
          return { delivered: true, status: 'sent', messageId: data.messageId || null };
        }

        if (provider === 'smtp') {
          await sendSmtpTls({
            host: emailCfg.smtpHost,
            port: Number(emailCfg.smtpPort || 465),
            user: emailCfg.smtpUser,
            pass: emailCfg.smtpPass,
            from: fromAddress,
            to: destination,
            subject,
            text,
          });
          logger.info('email.smtp_sent', { destinationMasked: maskEmail(destination), purpose });
          return { delivered: true, status: 'sent' };
        }

        logger.warn('email.unknown_provider', { provider });
        return { delivered: false, status: 'skipped_unconfigured' };
      } catch (err) {
        logger.warn('email.send_error', { provider, destinationMasked: maskEmail(destination), purpose, message: err?.message || 'network_error' });
        return { delivered: false, status: 'failed', errorCode: 'NETWORK_ERROR' };
      }
    },
  };
}

function maskEmail(val) {
  const s = String(val || '');
  const idx = s.indexOf('@');
  if (idx <= 1) return '****';
  return `${s[0]}***${s.slice(idx)}`;
}

function parseSender(from, defaultName) {
  const m = String(from).match(/^(.*?)<([^>]+)>$/);
  if (m) return { name: m[1].trim() || defaultName, email: m[2].trim() };
  return { name: defaultName, email: String(from).trim() };
}

function sendSmtpTls({ host, port, user, pass, from, to, subject, text }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    socket.setTimeout(10_000);

    let buffer = '';
    let step = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };

    const senderEmail = parseSender(from, 'Zabeat').email;
    const safeBody = text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
    const commands = [
      `EHLO zabeat.local`,
      `AUTH LOGIN`,
      Buffer.from(user).toString('base64'),
      Buffer.from(pass).toString('base64'),
      `MAIL FROM:<${senderEmail}>`,
      `RCPT TO:<${to}>`,
      `DATA`,
      `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${safeBody}\r\n.`,
      `QUIT`,
    ];

    socket.on('error', fail);
    socket.on('timeout', () => fail(new Error('SMTP connection timed out')));

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line || /^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));
        if (code >= 400) {
          fail(new Error(`SMTP error ${code}`));
          return;
        }
        if (step < commands.length) {
          socket.write(`${commands[step]}\r\n`);
          step++;
        } else if (!settled) {
          settled = true;
          socket.end();
          resolve();
        }
      }
    });
  });
}
