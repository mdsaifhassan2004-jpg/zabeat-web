import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');

export const dotenvKeys = new Set();

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      dotenvKeys.add(key);
    }
  }
}

loadDotEnv(path.join(BACKEND_ROOT, '.env'));

function toInt(val, fallback) {
  const n = Number.parseInt(String(val ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
}

function toFloat(val, fallback) {
  const n = Number.parseFloat(String(val ?? ''));
  return Number.isFinite(n) ? n : fallback;
}

function toBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(val).toLowerCase());
}

function parseTrustProxyHops(val) {
  if (val === undefined || val === null || val === '') return 0;
  const normalized = String(val).trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return 0;
  if (['true', 'yes', 'on'].includes(normalized)) return 1;
  const n = Number.parseInt(normalized, 10);
  if (Number.isFinite(n) && n > 0) return Math.min(10, n);
  return 0;
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  let jwtSecret = env.JWT_SECRET || '';
  if (!jwtSecret) {
    if (isProd) {
      throw new Error('FATAL: JWT_SECRET environment variable must be set in production (min 32 characters).');
    }
    // Ephemeral secret per dev/test process — never a hardcoded weak string in repo.
    jwtSecret = crypto.randomBytes(48).toString('base64url');
  } else if (isProd && jwtSecret.length < 32) {
    throw new Error('FATAL: JWT_SECRET must be at least 32 characters in production.');
  }

  let otpEncKey = env.OTP_ENCRYPTION_KEY || '';
  if (!otpEncKey) {
    otpEncKey = crypto.createHash('sha256').update(`zabeat-otp-key:${jwtSecret}`).digest('base64');
  }

  const corsRaw = env.CORS_ALLOWED_ORIGINS || 'http://127.0.0.1:4000,http://localhost:4000,http://localhost:3000';
  const corsOrigins = corsRaw.split(',').map((s) => s.trim()).filter(Boolean);

  const enabledPaymentMethods = (env.ENABLED_PAYMENT_METHODS || 'cod,upi,online,card')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((m) => ['cod', 'upi', 'online', 'card'].includes(m));

  const sqlitePathRaw = env.SQLITE_PATH || './data/zabeat.sqlite';
  const sqlitePath = sqlitePathRaw === ':memory:'
    ? ':memory:'
    : path.isAbsolute(sqlitePathRaw)
      ? sqlitePathRaw
      : path.resolve(BACKEND_ROOT, sqlitePathRaw);

  const uploadDirRaw = env.UPLOAD_DIR || './uploads';
  const uploadDir = path.isAbsolute(uploadDirRaw)
    ? uploadDirRaw
    : path.resolve(BACKEND_ROOT, uploadDirRaw);

  return {
    backendRoot: BACKEND_ROOT,
    adminPanelDir: path.resolve(BACKEND_ROOT, '..', 'admin-panel'),
    nodeEnv,
    isProd,
    host: env.HOST || '127.0.0.1',
    port: toInt(env.PORT, 4000),
    appName: env.APP_NAME || 'Zabeat',
    serveAdminPanel: toBool(env.SERVE_ADMIN_PANEL, true),
    trustProxyHops: parseTrustProxyHops(env.TRUST_PROXY),
    corsOrigins,
    jwtSecret,
    jwtIssuer: env.JWT_ISSUER || 'zabeat-api',
    accessTokenTtlSeconds: toInt(env.ACCESS_TOKEN_TTL_SECONDS, 600),
    refreshTokenTtlDays: toInt(env.REFRESH_TOKEN_TTL_DAYS, 30),
    refreshTokenTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS
      ? toInt(env.REFRESH_TOKEN_TTL_SECONDS, 600)
      : 600,
    adminAccessTokenTtlSeconds: toInt(env.ADMIN_ACCESS_TOKEN_TTL_SECONDS, 86400),
    adminRefreshTokenTtlSeconds: toInt(env.ADMIN_REFRESH_TOKEN_TTL_SECONDS, 86400),
    scryptCost: toInt(env.BCRYPT_OR_SCRYPT_COST, isProd ? 16384 : 16384),
    otpEncKey: Buffer.from(otpEncKey, 'base64').subarray(0, 32),
    rateLimitGlobalPerMin: toInt(env.RATE_LIMIT_GLOBAL_PER_MIN, 180),
    rateLimitAuthPerMin: toInt(env.RATE_LIMIT_AUTH_PER_MIN, 20),
    rateLimitOtpPer10Min: toInt(env.RATE_LIMIT_OTP_PER_10MIN, 5),
    loginLockoutMaxAttempts: toInt(env.LOGIN_LOCKOUT_MAX_ATTEMPTS, 5),
    loginLockoutMinutes: toInt(env.LOGIN_LOCKOUT_MINUTES, 15),
    dbClient: (env.DB_CLIENT || 'sqlite').toLowerCase(),
    sqlitePath,
    databaseUrl: env.DATABASE_URL || '',
    dbSsl: env.DB_SSL === undefined || env.DB_SSL === '' ? null : toBool(env.DB_SSL, true),
    dbSslCa: env.DB_SSL_CA || '',
    dbSslStrict: env.DB_SSL_STRICT === undefined || env.DB_SSL_STRICT === '' ? null : toBool(env.DB_SSL_STRICT, true),
    dbPoolMax: toInt(env.DB_POOL_MAX, 10),
    storageProvider: (env.STORAGE_PROVIDER || 'local').toLowerCase(),
    uploadDir,
    maxUploadSizeBytes: toInt(env.MAX_UPLOAD_SIZE_MB, 5) * 1024 * 1024,
    s3: {
      bucket: env.S3_BUCKET || '',
      region: env.S3_REGION || '',
      endpoint: env.S3_ENDPOINT || '',
      accessKeyId: env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || '',
      publicBaseUrl: env.S3_PUBLIC_BASE_URL || '',
    },
    payment: {
      provider: (env.PAYMENT_PROVIDER || 'unconfigured').toLowerCase(),
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET || '',
      apiKey: env.PAYMENT_API_KEY || '',
      apiSecret: env.PAYMENT_API_SECRET || '',
      currency: (env.CURRENCY || 'INR').toUpperCase(),
      enabledMethods: enabledPaymentMethods.length > 0 ? enabledPaymentMethods : ['cod'],
    },
    sms: {
      provider: (env.SMS_PROVIDER || 'unconfigured').toLowerCase(),
      apiKey: env.SMS_API_KEY || '',
      senderId: env.SMS_SENDER_ID || 'ZABEAT',
      twilioAccountSid: env.TWILIO_ACCOUNT_SID || '',
      twilioAuthToken: env.TWILIO_AUTH_TOKEN || '',
      twilioFromNumber: env.TWILIO_FROM_NUMBER || '',
      otpTtlSeconds: toInt(env.OTP_TTL_SECONDS, 300),
      passwordResetOtpTtlSeconds: toInt(env.PASSWORD_RESET_OTP_TTL_SECONDS, 600),
      otpMaxAttempts: toInt(env.OTP_MAX_ATTEMPTS, 5),
    },
    email: {
      provider: (env.EMAIL_PROVIDER || 'unconfigured').toLowerCase(),
      from: env.EMAIL_FROM || '',
      resendApiKey: env.RESEND_API_KEY || '',
      brevoApiKey: env.BREVO_API_KEY || '',
      smtpHost: env.SMTP_HOST || '',
      smtpPort: toInt(env.SMTP_PORT, 465),
      smtpUser: env.SMTP_USER || '',
      smtpPass: env.SMTP_PASS || '',
    },
    push: {
      provider: (env.PUSH_PROVIDER || 'unconfigured').toLowerCase(),
      fcmProjectId: env.FCM_PROJECT_ID || '',
      fcmClientEmail: env.FCM_CLIENT_EMAIL || '',
      fcmPrivateKey: env.FCM_PRIVATE_KEY || '',
    },
    maps: {
      provider: (env.MAPS_PROVIDER || 'haversine').toLowerCase(),
      apiKey: env.MAPS_API_KEY || '',
    },
    defaults: {
      commissionPercent: toFloat(env.DEFAULT_COMMISSION_PERCENT, 15),
      taxPercent: toFloat(env.DEFAULT_TAX_PERCENT, 5),
      baseDeliveryFee: toFloat(env.DEFAULT_BASE_DELIVERY_FEE, 25),
      perKmDeliveryFee: toFloat(env.DEFAULT_PER_KM_DELIVERY_FEE, 8),
      avgSpeedKmh: toFloat(env.DEFAULT_AVG_SPEED_KMH, 25),
    },
  };
}
