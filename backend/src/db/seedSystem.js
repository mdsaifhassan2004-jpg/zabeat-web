import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrate.js';

const __filename = fileURLToPath(import.meta.url);

// System RBAC roles & permissions ONLY — no dummy customers, restaurants, menus, or orders.
export const SYSTEM_ROLES = [
  { id: 'role_customer', name: 'customer', description: 'Customer mobile/web shopper', is_system: 1 },
  { id: 'role_restaurant_owner', name: 'restaurant_owner', description: 'Restaurant owner and menu manager', is_system: 1 },
  { id: 'role_delivery_partner', name: 'delivery_partner', description: 'Delivery partner / rider', is_system: 1 },
  { id: 'role_admin', name: 'admin', description: 'Operations administrator', is_system: 1 },
  { id: 'role_super_admin', name: 'super_admin', description: 'Full platform super administrator', is_system: 1 },
  { id: 'role_finance_admin', name: 'finance_admin', description: 'Finance, refunds, commissions, and settlements administrator', is_system: 1 },
  { id: 'role_support_admin', name: 'support_admin', description: 'Customer support, tickets, and reviews administrator', is_system: 1 },
  { id: 'role_halal_verifier', name: 'halal_verifier', description: 'Restaurant document and halal certification verifier', is_system: 1 },
];

export const SYSTEM_PERMISSIONS = [
  { id: 'perm_dashboard_view', code: 'dashboard.view', description: 'View admin dashboard metrics', module: 'dashboard' },
  { id: 'perm_customers_manage', code: 'customers.manage', description: 'View and activate/deactivate customers', module: 'customers' },
  { id: 'perm_restaurants_manage', code: 'restaurants.manage', description: 'Approve, reject, suspend, and manage restaurants', module: 'restaurants' },
  { id: 'perm_restaurants_verify_halal', code: 'restaurants.verify_halal', description: 'Review halal docs and grant/revoke halal verification', module: 'restaurants' },
  { id: 'perm_delivery_manage', code: 'delivery.manage', description: 'Approve delivery partners and assign deliveries', module: 'delivery' },
  { id: 'perm_orders_manage', code: 'orders.manage', description: 'View, update, cancel orders', module: 'orders' },
  { id: 'perm_payments_refund', code: 'payments.refund', description: 'Process refunds and manage payment disputes', module: 'finance' },
  { id: 'perm_catalog_manage', code: 'catalog.manage', description: 'Manage global food categories and restaurant catalogs', module: 'catalog' },
  { id: 'perm_finance_manage', code: 'finance.manage', description: 'Configure commissions and export financial reports', module: 'finance' },
  { id: 'perm_marketing_manage', code: 'marketing.manage', description: 'Manage coupons, banners, and push broadcasts', module: 'marketing' },
  { id: 'perm_support_manage', code: 'support.manage', description: 'Manage support tickets and reviews moderation', module: 'support' },
  { id: 'perm_roles_manage', code: 'roles.manage', description: 'Manage admin roles and permissions', module: 'security' },
  { id: 'perm_audit_view', code: 'audit.view', description: 'View immutable admin audit logs', module: 'security' },
  { id: 'perm_settings_manage', code: 'settings.manage', description: 'Modify platform configuration settings', module: 'settings' },
];

const ROLE_PERMISSION_MAP = {
  role_super_admin: SYSTEM_PERMISSIONS.map((p) => p.id),
  role_admin: [
    'perm_dashboard_view',
    'perm_customers_manage',
    'perm_restaurants_manage',
    'perm_restaurants_verify_halal',
    'perm_delivery_manage',
    'perm_orders_manage',
    'perm_payments_refund',
    'perm_catalog_manage',
    'perm_finance_manage',
    'perm_marketing_manage',
    'perm_support_manage',
    'perm_audit_view',
  ],
  role_finance_admin: [
    'perm_dashboard_view',
    'perm_orders_manage',
    'perm_payments_refund',
    'perm_finance_manage',
    'perm_audit_view',
  ],
  role_support_admin: [
    'perm_dashboard_view',
    'perm_customers_manage',
    'perm_orders_manage',
    'perm_support_manage',
  ],
  role_halal_verifier: [
    'perm_dashboard_view',
    'perm_restaurants_manage',
    'perm_restaurants_verify_halal',
    'perm_audit_view',
  ],
};

export async function seedSystemData(db, config) {
  await db.transaction(async () => {
    for (const r of SYSTEM_ROLES) {
      await db.run(
        `INSERT INTO roles (id, name, description, is_system) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET description = excluded.description`,
        [r.id, r.name, r.description, r.is_system]
      );
    }

    for (const p of SYSTEM_PERMISSIONS) {
      await db.run(
        `INSERT INTO permissions (id, code, description, module) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET description = excluded.description, module = excluded.module`,
        [p.id, p.code, p.description, p.module]
      );
    }

    for (const [roleId, permIds] of Object.entries(ROLE_PERMISSION_MAP)) {
      for (const permId of permIds) {
        await db.run(
          'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT (role_id, permission_id) DO NOTHING',
          [roleId, permId]
        );
      }
    }

    const defaultSettings = [
      ['platform_name', 'Zabeat', 'Public platform display name'],
      ['currency', config.payment.currency, 'Active billing currency ISO code'],
      ['tax_percent', config.defaults.taxPercent, 'Default GST/tax percentage applied to food subtotal'],
      ['base_delivery_fee', config.defaults.baseDeliveryFee, 'Base delivery charge per order'],
      ['per_km_delivery_fee', config.defaults.perKmDeliveryFee, 'Additional delivery charge per kilometer'],
      ['avg_delivery_speed_kmh', config.defaults.avgSpeedKmh, 'Average courier speed for ETA calculation'],
      ['default_commission_percent', config.defaults.commissionPercent, 'Default platform commission percentage'],
      ['enabled_payment_methods', config.payment.enabledMethods, 'Payment methods exposed at checkout'],
      ['delivery_otp_required', true, 'Require customer OTP verification before marking delivered'],
      ['delivery_partner_payout_ratio', 0.8, 'Share of delivery fee paid to delivery partner'],
      ['support_email', '', 'Public customer support email address'],
      ['support_phone', '', 'Public customer support phone number'],
      ['maintenance_mode', false, 'Block non-admin API traffic with HTTP 503 when true'],
      ['enforce_service_areas', false, 'When true, reject orders outside active service_areas or inside exclusion zones'],
      ['free_delivery_threshold', 0, 'Subtotal threshold for free delivery (0 disables rule)'],
      ['max_delivery_distance_km', 25, 'Maximum serviceable delivery distance in km'],
      ['loyalty_points_per_100', 10, 'Loyalty points earned per 100 currency units spent on delivered orders'],
      ['referral_bonus_referrer', 100, 'Loyalty points awarded to referrer after qualified first order'],
      ['referral_bonus_referee', 50, 'Loyalty points awarded to referee after qualified first order'],
      ['platform_fee_flat', 0, 'Optional flat platform fee per order (0 disables)'],
      ['default_packaging_fee', 0, 'Optional default restaurant packaging fee (0 disables)'],
    ];

    for (const [key, value, description] of defaultSettings) {
      await db.run(
        'INSERT INTO platform_settings (key, value_json, description) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
        [key, JSON.stringify(value), description]
      );
    }

    const tiers = [
      ['bronze', 'Bronze', 0, 1.0, '["Standard point earning"]'],
      ['silver', 'Silver', 500, 1.25, '["1.25x point earning", "Priority support"]'],
      ['gold', 'Gold', 1500, 1.5, '["1.5x point earning", "Exclusive coupon drops"]'],
    ];
    for (const [code, name, minPts, mult, benefitsJson] of tiers) {
      await db.run(
        `INSERT INTO loyalty_tiers (code, name, min_lifetime_points, earn_multiplier, benefits_json)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING`,
        [code, name, minPts, mult, benefitsJson]
      );
    }

    const retentionDefaults = [
      ['search_events', 90, 'archive_or_purge', 'Anonymous search analytics queries'],
      ['delivery_locations', 30, 'archive_or_purge', 'Fine-grained courier GPS breadcrumbs after delivery'],
      ['security_events', 365, 'archive_or_purge', 'Per-account login and device security activity log'],
      ['outbox_events', 30, 'archive_or_purge', 'Dispatched internal outbox event records'],
      ['orders_tax_records', 2555, 'retain_legal', 'Orders, invoices, and GST ledger records (~7 years statutory retention)'],
    ];
    for (const [key, days, mode, desc] of retentionDefaults) {
      await db.run(
        `INSERT INTO data_retention_policies (domain_key, retention_days, action_mode, description)
         VALUES (?, ?, ?, ?) ON CONFLICT (domain_key) DO NOTHING`,
        [key, days, mode, desc]
      );
    }

    const ledgerAccounts = [
      ['1010', 'Payment Gateway Receivable', 'asset', 'debit'],
      ['1020', 'Rider COD Cash-in-Hand', 'asset', 'debit'],
      ['1030', 'Bank / Settled Cash', 'asset', 'debit'],
      ['2010', 'Restaurant Payable', 'liability', 'credit'],
      ['2020', 'Delivery Partner Payable', 'liability', 'credit'],
      ['2030', 'GST / Tax Payable', 'liability', 'credit'],
      ['4010', 'Platform Commission Revenue', 'revenue', 'credit'],
      ['4020', 'Delivery Fee Revenue', 'revenue', 'credit'],
      ['5010', 'Platform Promotion Expense', 'expense', 'debit'],
      ['5020', 'Refunds & Adjustments Expense', 'expense', 'debit'],
    ];
    for (const [code, name, accountType, normalBalance] of ledgerAccounts) {
      await db.run(
        `INSERT INTO financial_ledger_accounts (code, name, account_type, normal_balance, currency, is_active)
         VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT (code) DO NOTHING`,
        [code, name, accountType, normalBalance, config.payment.currency]
      );
    }

    const defaultFlags = [
      ['favorites_enabled', 'Allow customers to save favourite restaurants and dishes', 1, 'global', '[]'],
      ['auto_dispatch_enabled', 'Enable automatic nearest-rider assignment endpoint', 1, 'global', '[]'],
      ['search_analytics_enabled', 'Record search queries for zero-result menu insights', 1, 'global', '[]'],
      ['maintenance_banner', 'Show maintenance banner on public client configs', 0, 'global', '[]'],
    ];
    for (const [key, description, isEnabled, scope, allowedCitiesJson] of defaultFlags) {
      await db.run(
        `INSERT INTO feature_flags (key, description, is_enabled, scope, allowed_cities_json)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO NOTHING`,
        [key, description, isEnabled, scope, allowedCitiesJson]
      );
    }

    const existingGlobalCommission = await db.get(
      "SELECT id FROM platform_commissions WHERE scope = 'global' LIMIT 1"
    );
    if (!existingGlobalCommission) {
      await db.run(
        "INSERT INTO platform_commissions (id, scope, restaurant_id, commission_percent) VALUES ('comm_global_default', 'global', NULL, ?)",
        [config.defaults.commissionPercent]
      );
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const config = loadConfig();
  const db = await openDatabase(config);
  try {
    await runMigrations(db);
    await seedSystemData(db, config);
    console.log('Seeded system RBAC roles, permissions, and default platform settings (no dummy business data).');
  } finally {
    await db.close();
  }
}
