import { randomId, roundMoney } from '../utils/crypto.js';

export function getSetting(db, key, fallback) {
  const row = db.get('SELECT value_json FROM platform_settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return fallback;
  }
}

export function getEffectiveCommissionPercent(db, restaurant) {
  if (restaurant.commission_rate_override !== null && restaurant.commission_rate_override !== undefined) {
    return Number(restaurant.commission_rate_override);
  }
  const restComm = db.get(
    `SELECT commission_percent FROM platform_commissions
     WHERE scope = 'restaurant' AND restaurant_id = ?
     ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
    [restaurant.id]
  );
  if (restComm) return Number(restComm.commission_percent);
  const globalComm = db.get(
    `SELECT commission_percent FROM platform_commissions
     WHERE scope = 'global'
     ORDER BY effective_from DESC, created_at DESC LIMIT 1`
  );
  if (globalComm) return Number(globalComm.commission_percent);
  return Number(getSetting(db, 'default_commission_percent', 15));
}

export function recordDeliveredEarnings(db, order) {
  const gross = roundMoney(Number(order.subtotal_amount) - Number(order.discount_amount));
  const clampedGross = Math.max(0, gross);
  const commissionAmount = roundMoney(clampedGross * (Number(order.commission_rate) / 100));
  const netAmount = roundMoney(Math.max(0, clampedGross - commissionAmount));

  db.run(
    `INSERT OR IGNORE INTO restaurant_earnings (id, restaurant_id, order_id, gross_amount, commission_amount, net_amount, payout_status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
    [randomId(), order.restaurant_id, order.id, clampedGross, commissionAmount, netAmount]
  );

  if (order.delivery_partner_id) {
    const payoutRatio = Math.min(1, Math.max(0, Number(getSetting(db, 'delivery_partner_payout_ratio', 0.8))));
    const basePayout = roundMoney(Number(order.delivery_fee) * payoutRatio);
    const distanceBonus = roundMoney(Math.max(0, (Number(order.distance_km || 0) - 3) * 4));
    const totalPayout = roundMoney(basePayout + distanceBonus);
    db.run(
      `INSERT OR IGNORE INTO delivery_earnings (id, delivery_partner_id, order_id, base_payout, distance_bonus, total_payout, payout_status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      [randomId(), order.delivery_partner_id, order.id, basePayout, distanceBonus, totalPayout]
    );
    db.run(
      'UPDATE delivery_partners SET total_deliveries = total_deliveries + 1, updated_at = ? WHERE id = ?',
      [new Date().toISOString(), order.delivery_partner_id]
    );
  }
}

export function reverseOrderEarnings(db, orderId) {
  db.run("UPDATE restaurant_earnings SET payout_status = 'reversed' WHERE order_id = ?", [orderId]);
  db.run("UPDATE delivery_earnings SET payout_status = 'reversed' WHERE order_id = ?", [orderId]);
}
