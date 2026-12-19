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
    ];

    for (const [key, value, description] of defaultSettings) {
      await db.run(
        'INSERT INTO platform_settings (key, value_json, description) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
        [key, JSON.stringify(value), description]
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
