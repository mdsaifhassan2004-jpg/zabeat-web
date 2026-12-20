import { randomId, roundMoney } from '../utils/crypto.js';
import { getSetting } from './earningsService.js';

/**
 * Computes delivery fee using:
 * 1. Free-delivery threshold (platform_settings.free_delivery_threshold > 0)
 * 2. Active distance slab (delivery_distance_slabs) if configured & distanceKm is known
 * 3. Otherwise restaurant base_delivery_fee + linear per_km_delivery_fee beyond 2 km
 * 4. Active time/weather/festival surcharges (delivery_pricing_surcharges)
 */
export async function computeDeliveryFee(db, { baseFee, perKmFee, distanceKm = null, subtotal = 0, now = new Date() }) {
  const freeThreshold = Number(await getSetting(db, 'free_delivery_threshold', 0));
  if (freeThreshold > 0 && subtotal >= freeThreshold) {
    return {
      deliveryFee: 0,
      baseComponent: 0,
      surchargeComponent: 0,
      appliedRule: 'free_delivery_threshold',
      freeDeliveryThreshold: freeThreshold,
    };
  }

  let baseComponent = Number(baseFee || 0);
  let appliedRule = 'base_plus_per_km';

  if (distanceKm !== null && Number.isFinite(distanceKm)) {
    const slab = await db.get(
      `SELECT fee, min_km, max_km FROM delivery_distance_slabs
       WHERE is_active = 1 AND min_km <= ? AND max_km >= ?
       ORDER BY sort_order ASC, min_km ASC LIMIT 1`,
      [distanceKm, distanceKm]
    );
    if (slab) {
      baseComponent = Number(slab.fee);
      appliedRule = `distance_slab:${slab.min_km}-${slab.max_km}km`;
    } else {
      baseComponent = Number(baseFee || 0) + Math.max(0, distanceKm - 2) * Number(perKmFee || 0);
    }
  }

  const dow = now.getUTCDay();
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const surcharges = await db.all('SELECT * FROM delivery_pricing_surcharges WHERE is_active = 1');

  let adjusted = baseComponent;
  const appliedSurcharges = [];
  for (const s of surcharges) {
    if (s.day_of_week !== null && s.day_of_week !== dow) continue;
    if (s.start_time && s.end_time) {
      if (s.start_time <= s.end_time) {
        if (hhmm < s.start_time || hhmm > s.end_time) continue;
      } else {
        if (hhmm < s.start_time && hhmm > s.end_time) continue;
      }
    }
    const mult = Number(s.multiplier || 1);
    const flat = Number(s.flat_amount || 0);
    if (mult > 1) adjusted *= mult;
    if (flat > 0) adjusted += flat;
    appliedSurcharges.push({ id: s.id, name: s.name, type: s.surcharge_type, flatAmount: flat, multiplier: mult });
  }

  baseComponent = roundMoney(baseComponent);
  const deliveryFee = roundMoney(Math.max(0, adjusted));
  return {
    deliveryFee,
    baseComponent,
    surchargeComponent: roundMoney(Math.max(0, deliveryFee - baseComponent)),
    appliedRule,
    appliedSurcharges,
    freeDeliveryThreshold: freeThreshold,
  };
}

/**
 * Evaluates serviceability against exclusion zones, active service_areas, and max distance.
 * Always records an audit row in serviceability_decisions.
 */
export async function evaluateServiceability(db, {
  userId = null,
  restaurantId = null,
  city,
  state = null,
  postalCode = null,
  distanceKm = null,
  strictMode = true,
}) {
  const normCity = String(city || '').trim();
  const normPin = postalCode ? String(postalCode).trim() : null;
  const nowIso = new Date().toISOString();

  let serviceable = true;
  let reasonCode = 'SERVICEABLE';
  let message = 'Delivery is available at this location.';
  let area = null;

  // 1. Check temporary/permanent exclusion zones first
  const exclusions = await db.all(
    `SELECT * FROM delivery_exclusion_zones
     WHERE is_active = 1
       AND LOWER(city) = LOWER(?)
       AND (starts_at IS NULL OR starts_at <= ?)
       AND (ends_at IS NULL OR ends_at >= ?)`,
    [normCity, nowIso, nowIso]
  );
  const matchedExclusion = exclusions.find((ex) => !ex.postal_code || (normPin && ex.postal_code === normPin));
  if (matchedExclusion) {
    serviceable = false;
    reasonCode = 'EXCLUSION_ZONE';
    message = matchedExclusion.reason || 'Delivery is temporarily unavailable in this area.';
  }

  // 2. Max delivery distance check
  const maxDistanceKm = Number(await getSetting(db, 'max_delivery_distance_km', 25));
  if (serviceable && distanceKm !== null && Number.isFinite(distanceKm) && maxDistanceKm > 0 && distanceKm > maxDistanceKm) {
    serviceable = false;
    reasonCode = 'OUT_OF_DISTANCE';
    message = `Location is beyond maximum delivery distance (${maxDistanceKm} km).`;
  }

  // 3. Active service area check (by exact PIN first, then city-wide)
  if (serviceable && normCity) {
    if (normPin) {
      area = await db.get(
        'SELECT * FROM service_areas WHERE is_active = 1 AND LOWER(city) = LOWER(?) AND postal_code = ? LIMIT 1',
        [normCity, normPin]
      );
    }
    if (!area) {
      area = await db.get(
        "SELECT * FROM service_areas WHERE is_active = 1 AND LOWER(city) = LOWER(?) AND (postal_code IS NULL OR postal_code = '') LIMIT 1",
        [normCity]
      );
    }
    if (!area && strictMode) {
      serviceable = false;
      reasonCode = 'OUTSIDE_SERVICE_AREA';
      message = `Zabeat does not currently deliver to ${normCity}${normPin ? ` (${normPin})` : ''}.`;
    }
  }

  await db.run(
    `INSERT INTO serviceability_decisions (id, user_id, restaurant_id, city, state, postal_code, distance_km, serviceable, reason_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [randomId(), userId, restaurantId, normCity || null, state || null, normPin, distanceKm, serviceable ? 1 : 0, reasonCode]
  );

  return { serviceable, reasonCode, message, serviceArea: area, distanceKm, maxDistanceKm };
}
