import { randomId, slugify, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden, unprocessable } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validateEmail,
  validatePhone,
  validateNumber,
  validateBoolean,
  validateEnum,
  validateUrlOrRelative,
  parseJsonSafe,
  parsePagination,
} from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireRoles } from '../../middleware/auth.js';
import { getSetting } from '../../services/earningsService.js';

function mapRestaurantPublic(row, etaInfo = null) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    cuisineTypes: parseJsonSafe(row.cuisine_types_json, []),
    phone: row.phone,
    email: row.email,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    latitude: row.latitude,
    longitude: row.longitude,
    logoUrl: row.logo_url,
    coverImageUrl: row.cover_image_url,
    galleryUrls: parseJsonSafe(row.gallery_urls_json, []),
    openingHours: parseJsonSafe(row.opening_hours_json, {}),
    priceTier: row.price_tier,
    avgPrepTimeMin: row.avg_prep_time_min,
    baseDeliveryFee: row.base_delivery_fee,
    minOrderAmount: row.min_order_amount,
    isAcceptingOrders: Boolean(row.is_accepting_orders),
    isDeliveryAvailable: Boolean(row.is_delivery_available),
    isFeatured: Boolean(row.is_featured),
    approvalStatus: row.approval_status,
    halalVerification: {
      status: row.halal_status,
      authority: row.halal_status === 'verified' ? row.halal_authority : null,
      certificateNumber: row.halal_status === 'verified' ? row.halal_certificate_number : null,
      verifiedAt: row.halal_status === 'verified' ? row.halal_verified_at : null,
      expiresAt: row.halal_status === 'verified' ? row.halal_expires_at : null,
    },
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    distanceKm: etaInfo ? etaInfo.distanceKm : null,
    estimatedDeliveryMin: etaInfo ? etaInfo.totalEtaMin : row.avg_prep_time_min + 20,
    estimatedDeliveryFee: etaInfo?.distanceKm != null
      ? roundMoney(Number(row.base_delivery_fee) + Math.max(0, etaInfo.distanceKm - 2) * etaInfo.perKmFee)
      : Number(row.base_delivery_fee),
  };
}

async function assertOwnsRestaurant(db, restaurantId, user) {
  const rest = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
  if (!rest) throw notFound('Restaurant not found');
  if (user.role !== 'super_admin' && user.role !== 'admin' && rest.owner_user_id !== user.id) {
    throw forbidden('You do not own this restaurant');
  }
  return rest;
}

export function registerRestaurantRoutes(router) {
  // =========================================================
  // Public Discovery Endpoints (approved & active only)
  // =========================================================
  router.get('/api/home', async (ctx) => {
    const { db, query, providers } = ctx;
    const userLat = validateNumber(query.lat, { min: -90, max: 90, required: false });
    const userLng = validateNumber(query.lng, { min: -180, max: 180, required: false });
    const perKmFee = Number(await getSetting(db, 'per_km_delivery_fee', ctx.config.defaults.perKmDeliveryFee));
    const avgSpeedKmh = Number(await getSetting(db, 'avg_delivery_speed_kmh', ctx.config.defaults.avgSpeedKmh));

    const enrich = (r) => {
      const eta = providers.maps.estimateDistanceAndEta({
        originLat: r.latitude,
        originLng: r.longitude,
        destLat: userLat,
        destLng: userLng,
        prepTimeMin: r.avg_prep_time_min,
        avgSpeedKmh,
      });
      return mapRestaurantPublic(r, { ...eta, perKmFee });
    };

    const activeWhere = "approval_status = 'approved' AND is_active = 1";
    const featured = (await db.all(`SELECT * FROM restaurants WHERE ${activeWhere} AND is_featured = 1 ORDER BY rating_avg DESC LIMIT 10`)).map(enrich);
    const nearbyRaw = (await db.all(`SELECT * FROM restaurants WHERE ${activeWhere} ORDER BY rating_avg DESC LIMIT 30`)).map(enrich);
    const nearby = [...nearbyRaw].sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      return b.ratingAvg - a.ratingAvg;
    }).slice(0, 10);

    const recommended = (await db.all(`SELECT * FROM restaurants WHERE ${activeWhere} ORDER BY rating_avg DESC, rating_count DESC LIMIT 10`)).map(enrich);

    const popularDishes = await db.all(
      `SELECT fi.id, fi.restaurant_id, fi.category_id, fi.name, fi.description, fi.price, fi.image_url,
              fi.is_veg, fi.halal_status, fi.spice_level, fi.is_available,
              r.name AS restaurant_name, r.halal_status AS restaurant_halal_status, r.avg_prep_time_min
       FROM food_items fi
       JOIN restaurants r ON r.id = fi.restaurant_id
       WHERE r.approval_status = 'approved' AND r.is_active = 1 AND fi.is_available = 1
       ORDER BY fi.is_popular DESC, r.rating_avg DESC, fi.created_at DESC
       LIMIT 16`
    );

    const categories = await db.all(
      'SELECT id, name, slug, description, image_url FROM food_categories WHERE restaurant_id IS NULL AND is_active = 1 ORDER BY sort_order ASC, name ASC'
    );

    const now = new Date().toISOString();
    const banners = await db.all(
      `SELECT id, title, subtitle, image_url, cta_type, cta_value
       FROM promotional_banners
       WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY sort_order ASC`,
      [now, now]
    );

    const offers = await db.all(
      `SELECT id, code, title, description, discount_type, discount_value, min_order_amount, max_discount_amount, ends_at
       FROM coupons
       WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY created_at DESC LIMIT 10`,
      [now, now]
    );

    sendJson(ctx.res, 200, {
      featuredRestaurants: featured,
      nearbyRestaurants: nearby,
      recommendedRestaurants: recommended,
      popularDishes,
      categories,
      banners,
      specialOffers: offers,
    });
  });

  router.get('/api/restaurants', async (ctx) => {
    const { db, query, providers } = ctx;
    const { page, limit, offset } = parsePagination(query);
    const where = ["approval_status = 'approved'", 'is_active = 1'];
    const params = [];

    if (query.q) {
      const like = `%${String(query.q).trim().toLowerCase()}%`;
      where.push(
        `(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(cuisine_types_json) LIKE ? OR LOWER(city) LIKE ?
          OR EXISTS (SELECT 1 FROM food_items fi WHERE fi.restaurant_id = restaurants.id AND fi.is_available = 1 AND LOWER(fi.name) LIKE ?))`
      );
      params.push(like, like, like, like, like);
    }
    if (query.cuisine) {
      where.push('LOWER(cuisine_types_json) LIKE ?');
      params.push(`%${String(query.cuisine).trim().toLowerCase()}%`);
    }
    if (query.city) {
      where.push('LOWER(city) = LOWER(?)');
      params.push(String(query.city).trim());
    }
    if (query.priceTier) {
      where.push('price_tier <= ?');
      params.push(validateNumber(query.priceTier, { min: 1, max: 4, integer: true, field: 'priceTier' }));
    }
    if (query.minRating) {
      where.push('rating_avg >= ?');
      params.push(validateNumber(query.minRating, { min: 0, max: 5, field: 'minRating' }));
    }
    if (query.halalVerified === 'true' || query.halalVerified === '1') {
      where.push("halal_status = 'verified'");
    }
    if (query.openNow === 'true' || query.openNow === '1') {
      where.push('is_accepting_orders = 1');
    }

    const sortMap = {
      recommended: 'is_featured DESC, rating_avg DESC, rating_count DESC, created_at DESC',
      rating: 'rating_avg DESC, rating_count DESC, is_featured DESC',
      popular: 'rating_count DESC, rating_avg DESC, is_featured DESC',
      delivery_time: 'avg_prep_time_min ASC, rating_avg DESC',
      price_low: 'price_tier ASC, rating_avg DESC',
      price_high: 'price_tier DESC, rating_avg DESC',
    };
    const sortKey = String(query.sort || 'recommended').trim().toLowerCase();
    const orderBy = sortMap[sortKey] || sortMap.recommended;

    const total = (await db.get(`SELECT COUNT(*) AS cnt FROM restaurants WHERE ${where.join(' AND ')}`, params)).cnt;
    const rows = await db.all(
      `SELECT * FROM restaurants WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    if (query.q && String(query.q).trim().length >= 2) {
      // Part 49: Non-fatal search query logging for conversion & zero-result analytics.
      db.run(
        'INSERT INTO search_events (id, user_id, query_text, city, results_count) VALUES (?, ?, ?, ?, ?)',
        [randomId(), ctx.user?.id || null, String(query.q).trim().slice(0, 120), query.city ? String(query.city).trim().slice(0, 80) : null, total]
      ).catch(() => {});
    }

    const userLat = validateNumber(query.lat, { min: -90, max: 90, required: false });
    const userLng = validateNumber(query.lng, { min: -180, max: 180, required: false });
    const perKmFee = Number(await getSetting(db, 'per_km_delivery_fee', ctx.config.defaults.perKmDeliveryFee));
    const avgSpeedKmh = Number(await getSetting(db, 'avg_delivery_speed_kmh', ctx.config.defaults.avgSpeedKmh));

    const restaurants = rows.map((r) => {
      const eta = providers.maps.estimateDistanceAndEta({
        originLat: r.latitude,
        originLng: r.longitude,
        destLat: userLat,
        destLng: userLng,
        prepTimeMin: r.avg_prep_time_min,
        avgSpeedKmh,
      });
      return mapRestaurantPublic(r, { ...eta, perKmFee });
    });

    let foodItems = [];
    if (query.q || query.cuisine) {
      const itemWhere = ["r.approval_status = 'approved'", 'r.is_active = 1'];
      const itemParams = [];
      if (query.q) {
        const like = `%${String(query.q).trim().toLowerCase()}%`;
        itemWhere.push('(LOWER(fi.name) LIKE ? OR LOWER(fi.description) LIKE ? OR LOWER(r.name) LIKE ? OR LOWER(fc.name) LIKE ?)');
        itemParams.push(like, like, like, like);
      }
      if (query.cuisine) {
        const cLike = `%${String(query.cuisine).trim().toLowerCase()}%`;
        itemWhere.push('(LOWER(fc.name) LIKE ? OR LOWER(r.cuisine_types_json) LIKE ?)');
        itemParams.push(cLike, cLike);
      }
      if (query.halalVerified === 'true' || query.halalVerified === '1') {
        itemWhere.push("r.halal_status = 'verified'");
      }
      if (query.openNow === 'true' || query.openNow === '1') {
        itemWhere.push('r.is_accepting_orders = 1');
      }
      foodItems = await db.all(
        `SELECT fi.id, fi.restaurant_id, fi.category_id, fi.name, fi.description, fi.price, fi.image_url,
                fi.is_veg, fi.halal_status, fi.is_available, r.name AS restaurant_name
         FROM food_items fi
         JOIN restaurants r ON r.id = fi.restaurant_id
         LEFT JOIN food_categories fc ON fc.id = fi.category_id
         WHERE ${itemWhere.join(' AND ')}
         ORDER BY fi.is_available DESC, fi.is_popular DESC, fi.name ASC
         LIMIT 20`,
        itemParams
      );
    }

    sendJson(ctx.res, 200, { restaurants, foodItems, pagination: { page, limit, total } });
  });

  router.get('/api/restaurants/:id', async (ctx) => {
    const { db, params, res } = ctx;
    const row = await db.get(
      "SELECT * FROM restaurants WHERE (id = ? OR slug = ?) AND approval_status = 'approved' AND is_active = 1",
      [params.id, params.id]
    );
    if (!row) throw notFound('Restaurant not found');

    const categories = await db.all(
      `SELECT id, name, description, image_url, sort_order
       FROM food_categories
       WHERE (restaurant_id = ? OR (restaurant_id IS NULL AND id IN (SELECT DISTINCT category_id FROM food_items WHERE restaurant_id = ?)))
         AND is_active = 1
       ORDER BY sort_order ASC, name ASC`,
      [row.id, row.id]
    );

    const items = await db.all(
      'SELECT * FROM food_items WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC',
      [row.id]
    );
    const customizations = await db.all(
      `SELECT fc.* FROM food_customizations fc
       JOIN food_items fi ON fi.id = fc.food_item_id
       WHERE fi.restaurant_id = ? AND fc.is_available = 1
       ORDER BY fc.group_name ASC, fc.sort_order ASC`,
      [row.id]
    );
    const customByItem = new Map();
    for (const c of customizations) {
      if (!customByItem.has(c.food_item_id)) customByItem.set(c.food_item_id, []);
      customByItem.get(c.food_item_id).push({
        id: c.id,
        groupName: c.group_name,
        optionName: c.option_name,
        priceDelta: Number(c.price_delta),
        isRequired: Boolean(c.is_required),
        isMultiSelect: Boolean(c.is_multi_select),
      });
    }

    const menuByCategory = categories.map((cat) => ({
      ...cat,
      items: items
        .filter((i) => i.category_id === cat.id)
        .map((i) => ({
          id: i.id,
          categoryId: i.category_id,
          name: i.name,
          description: i.description,
          price: Number(i.price),
          compareAtPrice: i.compare_at_price !== null ? Number(i.compare_at_price) : null,
          imageUrl: i.image_url,
          isVeg: Boolean(i.is_veg),
          halalStatus: i.halal_status,
          halalNotes: i.halal_notes,
          spiceLevel: i.spice_level,
          prepTimeMin: i.prep_time_min,
          calories: i.calories,
          isAvailable: Boolean(i.is_available),
          isPopular: Boolean(i.is_popular),
          customizations: customByItem.get(i.id) || [],
        })),
    }));

    const reviews = await db.all(
      `SELECT rv.id, rv.restaurant_rating, rv.delivery_rating, rv.comment, rv.created_at, u.full_name AS customer_name
       FROM reviews rv
       JOIN users u ON u.id = rv.customer_user_id
       WHERE rv.restaurant_id = ? AND rv.is_visible = 1
       ORDER BY rv.created_at DESC LIMIT 20`,
      [row.id]
    );

    const promotions = await db.all(
      `SELECT id, title, description, discount_type, discount_value, min_order_amount, ends_at
       FROM restaurant_promotions
       WHERE restaurant_id = ? AND is_active = 1`,
      [row.id]
    );

    sendJson(res, 200, {
      restaurant: mapRestaurantPublic(row),
      menu: menuByCategory,
      reviews,
      promotions,
    });
  });

  // =========================================================
  // Restaurant Owner Portal Endpoints
  // =========================================================
  router.get('/api/partner/restaurants', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const rows = ctx.user.role === 'restaurant_owner'
      ? await ctx.db.all('SELECT * FROM restaurants WHERE owner_user_id = ? ORDER BY created_at DESC', [ctx.user.id])
      : await ctx.db.all('SELECT * FROM restaurants ORDER BY created_at DESC');
    sendJson(ctx.res, 200, { restaurants: rows });
  });

  router.post('/api/partner/restaurants', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, user, res } = ctx;
    const name = cleanString(body.name, { min: 2, max: 140, field: 'name' });
    const description = cleanString(body.description || '', { max: 1500, field: 'description' });
    const phone = validatePhone(body.phone, { required: true });
    const email = validateEmail(body.email, { required: false });
    const addressLine1 = cleanString(body.addressLine1, { min: 3, max: 200, field: 'addressLine1' });
    const addressLine2 = optionalString(body.addressLine2, { max: 200, field: 'addressLine2' });
    const city = cleanString(body.city, { min: 2, max: 100, field: 'city' });
    const state = cleanString(body.state, { min: 2, max: 100, field: 'state' });
    const postalCode = cleanString(body.postalCode, { min: 3, max: 20, field: 'postalCode' });
    const latitude = validateNumber(body.latitude, { min: -90, max: 90, required: false });
    const longitude = validateNumber(body.longitude, { min: -180, max: 180, required: false });
    const cuisineTypes = Array.isArray(body.cuisineTypes)
      ? body.cuisineTypes.map((c) => cleanString(String(c), { min: 1, max: 50 })).slice(0, 10)
      : [];
    const priceTier = validateNumber(body.priceTier ?? 2, { min: 1, max: 4, integer: true });
    const avgPrepTimeMin = validateNumber(body.avgPrepTimeMin ?? 25, { min: 5, max: 180, integer: true });
    const baseDeliveryFee = validateNumber(body.baseDeliveryFee ?? 25, { min: 0, max: 500 });
    const minOrderAmount = validateNumber(body.minOrderAmount ?? 0, { min: 0, max: 10000 });
    const openingHours = body.openingHours && typeof body.openingHours === 'object' ? body.openingHours : {};

    const id = randomId();
    const baseSlug = slugify(name);
    const slug = `${baseSlug}-${id.slice(0, 6)}`;

    // CRITICAL: Always initialize as approval_status='pending' and halal_status='unverified'.
    // Never auto-claim halal certification or public listing before admin verification.
    await db.run(
      `INSERT INTO restaurants (
        id, owner_user_id, name, slug, description, cuisine_types_json, phone, email,
        address_line1, address_line2, city, state, postal_code, latitude, longitude,
        logo_url, cover_image_url, opening_hours_json, price_tier, avg_prep_time_min,
        base_delivery_fee, min_order_amount, is_accepting_orders, is_delivery_available,
        approval_status, halal_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 'pending', 'unverified')`,
      [
        id, user.id, name, slug, description, JSON.stringify(cuisineTypes), phone, email,
        addressLine1, addressLine2, city, state, postalCode, latitude, longitude,
        validateUrlOrRelative(body.logoUrl, 'logoUrl'),
        validateUrlOrRelative(body.coverImageUrl, 'coverImageUrl'),
        JSON.stringify(openingHours), priceTier, avgPrepTimeMin, baseDeliveryFee, minOrderAmount,
      ]
    );

    sendJson(res, 201, {
      restaurant: await db.get('SELECT * FROM restaurants WHERE id = ?', [id]),
      notice: 'Restaurant registered in pending approval status with unverified halal status. Submit documents and halal verification details for admin review.',
    });
  });

  router.patch('/api/partner/restaurants/:id', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    const rest = await assertOwnsRestaurant(db, params.id, user);

    // Owner cannot self-approve or self-verify halal status.
    if (user.role === 'restaurant_owner' && (body.approvalStatus !== undefined || body.halalStatus !== undefined)) {
      throw forbidden('Only administrators can change approval status or halal verification status.');
    }

    await db.run(
      `UPDATE restaurants
       SET name = ?, description = ?, cuisine_types_json = ?, phone = ?, email = ?,
           address_line1 = ?, address_line2 = ?, city = ?, state = ?, postal_code = ?,
           latitude = ?, longitude = ?, logo_url = ?, cover_image_url = ?, opening_hours_json = ?,
           price_tier = ?, avg_prep_time_min = ?, base_delivery_fee = ?, min_order_amount = ?,
           is_accepting_orders = ?, is_delivery_available = ?, updated_at = ?
       WHERE id = ?`,
      [
        body.name !== undefined ? cleanString(body.name, { min: 2, max: 140 }) : rest.name,
        body.description !== undefined ? cleanString(body.description, { max: 1500 }) : rest.description,
        body.cuisineTypes !== undefined ? JSON.stringify(Array.isArray(body.cuisineTypes) ? body.cuisineTypes.slice(0, 10) : []) : rest.cuisine_types_json,
        body.phone !== undefined ? validatePhone(body.phone, { required: true }) : rest.phone,
        body.email !== undefined ? validateEmail(body.email) : rest.email,
        body.addressLine1 !== undefined ? cleanString(body.addressLine1, { min: 3, max: 200 }) : rest.address_line1,
        body.addressLine2 !== undefined ? optionalString(body.addressLine2, { max: 200 }) : rest.address_line2,
        body.city !== undefined ? cleanString(body.city, { min: 2, max: 100 }) : rest.city,
        body.state !== undefined ? cleanString(body.state, { min: 2, max: 100 }) : rest.state,
        body.postalCode !== undefined ? cleanString(body.postalCode, { min: 3, max: 20 }) : rest.postal_code,
        body.latitude !== undefined ? validateNumber(body.latitude, { min: -90, max: 90, required: false }) : rest.latitude,
        body.longitude !== undefined ? validateNumber(body.longitude, { min: -180, max: 180, required: false }) : rest.longitude,
        body.logoUrl !== undefined ? validateUrlOrRelative(body.logoUrl, 'logoUrl') : rest.logo_url,
        body.coverImageUrl !== undefined ? validateUrlOrRelative(body.coverImageUrl, 'coverImageUrl') : rest.cover_image_url,
        body.openingHours !== undefined ? JSON.stringify(body.openingHours || {}) : rest.opening_hours_json,
        body.priceTier !== undefined ? validateNumber(body.priceTier, { min: 1, max: 4, integer: true }) : rest.price_tier,
        body.avgPrepTimeMin !== undefined ? validateNumber(body.avgPrepTimeMin, { min: 5, max: 180, integer: true }) : rest.avg_prep_time_min,
        body.baseDeliveryFee !== undefined ? validateNumber(body.baseDeliveryFee, { min: 0, max: 500 }) : rest.base_delivery_fee,
        body.minOrderAmount !== undefined ? validateNumber(body.minOrderAmount, { min: 0, max: 10000 }) : rest.min_order_amount,
        body.isAcceptingOrders !== undefined ? (validateBoolean(body.isAcceptingOrders) ? 1 : 0) : rest.is_accepting_orders,
        body.isDeliveryAvailable !== undefined ? (validateBoolean(body.isDeliveryAvailable) ? 1 : 0) : rest.is_delivery_available,
        new Date().toISOString(),
        params.id,
      ]
    );
    sendJson(res, 200, { restaurant: await db.get('SELECT * FROM restaurants WHERE id = ?', [params.id]) });
  });

  // Submit restaurant / halal verification documents
  router.post('/api/partner/restaurants/:id/documents', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const fileId = cleanString(body.fileId, { min: 1, max: 100, field: 'fileId' });
    const file = await db.get('SELECT id, owner_user_id FROM uploaded_files WHERE id = ?', [fileId]);
    if (!file) throw notFound('Uploaded file not found');
    if (file.owner_user_id !== user.id && user.role === 'restaurant_owner') {
      throw forbidden('Cannot attach a file uploaded by another user');
    }

    const docType = validateEnum(
      body.docType,
      ['fssai_license', 'business_registration', 'tax_id', 'halal_certificate', 'meat_supplier_invoice', 'hygiene_certificate', 'owner_id', 'other'],
      'docType'
    );
    const id = randomId();
    await db.run(
      `INSERT INTO restaurant_documents (id, restaurant_id, file_id, doc_type, document_number, expires_at, review_status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      [id, params.id, fileId, docType, optionalString(body.documentNumber, { max: 120 }), optionalString(body.expiresAt, { max: 40 })]
    );
    sendJson(res, 201, { document: await db.get('SELECT * FROM restaurant_documents WHERE id = ?', [id]) });
  });

  router.get('/api/partner/restaurants/:id/documents', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const docs = await ctx.db.all(
      `SELECT rd.*, uf.original_name, uf.mime_type, uf.size_bytes
       FROM restaurant_documents rd
       JOIN uploaded_files uf ON uf.id = rd.file_id
       WHERE rd.restaurant_id = ?
       ORDER BY rd.created_at DESC`,
      [ctx.params.id]
    );
    const verifications = await ctx.db.all(
      'SELECT * FROM restaurant_verifications WHERE restaurant_id = ? ORDER BY created_at DESC',
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, { documents: docs, verifications });
  });

  // Request Halal Verification (moves status to pending_review ONLY — never verified!)
  router.post('/api/partner/restaurants/:id/halal-verification', requireRoles('restaurant_owner'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const certifyingBody = cleanString(body.certifyingBody, { min: 2, max: 160, field: 'certifyingBody' });
    const certificateNumber = cleanString(body.certificateNumber, { min: 2, max: 120, field: 'certificateNumber' });
    const certificateExpiresAt = optionalString(body.certificateExpiresAt, { max: 40 });
    const declarationNotes = cleanString(body.declarationNotes || '', { max: 1000 });

    const id = randomId();
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO restaurant_verifications (id, restaurant_id, verification_type, status, certifying_body, certificate_number, certificate_expires_at, declaration_notes, submitted_by)
         VALUES (?, ?, 'halal', 'pending_review', ?, ?, ?, ?, ?)`,
        [id, params.id, certifyingBody, certificateNumber, certificateExpiresAt, declarationNotes, user.id]
      );
      await db.run(
        "UPDATE restaurants SET halal_status = 'pending_review', updated_at = ? WHERE id = ?",
        [new Date().toISOString(), params.id]
      );
    });

    sendJson(res, 201, {
      verification: await db.get('SELECT * FROM restaurant_verifications WHERE id = ?', [id]),
      message: 'Halal verification request submitted. Status is pending_review until an administrator verifies your documents.',
    });
  });

  // Restaurant Food Categories
  router.get('/api/partner/restaurants/:id/categories', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const categories = await ctx.db.all(
      'SELECT * FROM food_categories WHERE restaurant_id = ? OR restaurant_id IS NULL ORDER BY (restaurant_id IS NULL), sort_order ASC, name ASC',
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, { categories });
  });

  router.post('/api/partner/restaurants/:id/categories', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const name = cleanString(body.name, { min: 2, max: 80, field: 'name' });
    const slug = `${slugify(name)}-${randomId().slice(0, 4)}`;
    const id = randomId();
    await db.run(
      `INSERT INTO food_categories (id, restaurant_id, name, slug, description, image_url, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        id, params.id, name, slug,
        cleanString(body.description || '', { max: 300 }),
        validateUrlOrRelative(body.imageUrl, 'imageUrl'),
        validateNumber(body.sortOrder ?? 0, { min: 0, max: 9999, integer: true }),
      ]
    );
    sendJson(res, 201, { category: await db.get('SELECT * FROM food_categories WHERE id = ?', [id]) });
  });

  // Restaurant Food Items
  router.get('/api/partner/restaurants/:id/items', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const items = await ctx.db.all('SELECT * FROM food_items WHERE restaurant_id = ? ORDER BY sort_order ASC, name ASC', [ctx.params.id]);
    const customizations = await ctx.db.all(
      `SELECT fc.* FROM food_customizations fc
       JOIN food_items fi ON fi.id = fc.food_item_id
       WHERE fi.restaurant_id = ?`,
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, {
      items: items.map((i) => ({ ...i, customizations: customizations.filter((c) => c.food_item_id === i.id) })),
    });
  });

  router.post('/api/partner/restaurants/:id/items', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const categoryId = cleanString(body.categoryId, { min: 1, max: 100, field: 'categoryId' });
    const category = await db.get('SELECT id, restaurant_id FROM food_categories WHERE id = ?', [categoryId]);
    if (!category || (category.restaurant_id !== null && category.restaurant_id !== params.id)) {
      throw unprocessable('Invalid categoryId for this restaurant');
    }

    const name = cleanString(body.name, { min: 2, max: 120, field: 'name' });
    const price = roundMoney(validateNumber(body.price, { min: 0, max: 100000, field: 'price' }));
    const compareAtPrice = body.compareAtPrice !== undefined && body.compareAtPrice !== null
      ? roundMoney(validateNumber(body.compareAtPrice, { min: 0, max: 100000, field: 'compareAtPrice' }))
      : null;

    // Never allow restaurant owner to auto-mark items as 'verified' halal.
    const halalStatus = user.role === 'restaurant_owner'
      ? validateEnum(body.halalStatus || 'pending_review', ['unverified', 'pending_review', 'not_applicable'], 'halalStatus')
      : validateEnum(body.halalStatus || 'pending_review', ['unverified', 'pending_review', 'verified', 'not_applicable', 'rejected'], 'halalStatus');

    const itemId = randomId();
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO food_items (
          id, restaurant_id, category_id, name, description, price, compare_at_price,
          image_url, is_veg, halal_status, halal_notes, spice_level, prep_time_min, calories,
          is_available, is_popular, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          itemId, params.id, categoryId, name,
          cleanString(body.description || '', { max: 800 }),
          price, compareAtPrice,
          validateUrlOrRelative(body.imageUrl, 'imageUrl'),
          validateBoolean(body.isVeg, false) ? 1 : 0,
          halalStatus,
          optionalString(body.halalNotes, { max: 300 }),
          validateEnum(body.spiceLevel, ['none', 'mild', 'medium', 'hot', 'extra_hot'], 'spiceLevel', { required: false, fallback: null }),
          validateNumber(body.prepTimeMin, { min: 1, max: 180, integer: true, required: false }),
          validateNumber(body.calories, { min: 0, max: 10000, integer: true, required: false }),
          validateBoolean(body.isAvailable, true) ? 1 : 0,
          validateBoolean(body.isPopular, false) ? 1 : 0,
          validateNumber(body.sortOrder ?? 0, { min: 0, max: 9999, integer: true }),
        ]
      );

      if (Array.isArray(body.customizations)) {
        for (const c of body.customizations.slice(0, 40)) {
          await db.run(
            `INSERT INTO food_customizations (id, food_item_id, group_name, option_name, price_delta, is_required, is_multi_select, is_available, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [
              randomId(), itemId,
              cleanString(c.groupName, { min: 1, max: 60, field: 'groupName' }),
              cleanString(c.optionName, { min: 1, max: 80, field: 'optionName' }),
              roundMoney(validateNumber(c.priceDelta ?? 0, { min: 0, max: 5000, field: 'priceDelta' })),
              validateBoolean(c.isRequired, false) ? 1 : 0,
              validateBoolean(c.isMultiSelect, false) ? 1 : 0,
              validateNumber(c.sortOrder ?? 0, { min: 0, max: 999, integer: true }),
            ]
          );
        }
      }
    });

    sendJson(res, 201, {
      item: await db.get('SELECT * FROM food_items WHERE id = ?', [itemId]),
      customizations: await db.all('SELECT * FROM food_customizations WHERE food_item_id = ?', [itemId]),
    });
  });

  router.patch('/api/partner/restaurants/:id/items/:itemId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const item = await db.get('SELECT * FROM food_items WHERE id = ? AND restaurant_id = ?', [params.itemId, params.id]);
    if (!item) throw notFound('Food item not found');

    if (user.role === 'restaurant_owner' && body.halalStatus === 'verified') {
      throw forbidden('Only administrators can mark a food item halal status as verified.');
    }

    await db.run(
      `UPDATE food_items
       SET name = ?, description = ?, price = ?, image_url = ?, is_veg = ?, halal_status = ?,
           is_available = ?, is_popular = ?, spice_level = ?, updated_at = ?
       WHERE id = ? AND restaurant_id = ?`,
      [
        body.name !== undefined ? cleanString(body.name, { min: 2, max: 120 }) : item.name,
        body.description !== undefined ? cleanString(body.description, { max: 800 }) : item.description,
        body.price !== undefined ? roundMoney(validateNumber(body.price, { min: 0, max: 100000 })) : item.price,
        body.imageUrl !== undefined ? validateUrlOrRelative(body.imageUrl, 'imageUrl') : item.image_url,
        body.isVeg !== undefined ? (validateBoolean(body.isVeg) ? 1 : 0) : item.is_veg,
        body.halalStatus !== undefined ? validateEnum(body.halalStatus, ['unverified', 'pending_review', 'verified', 'not_applicable', 'rejected'], 'halalStatus') : item.halal_status,
        body.isAvailable !== undefined ? (validateBoolean(body.isAvailable) ? 1 : 0) : item.is_available,
        body.isPopular !== undefined ? (validateBoolean(body.isPopular) ? 1 : 0) : item.is_popular,
        body.spiceLevel !== undefined ? validateEnum(body.spiceLevel, ['none', 'mild', 'medium', 'hot', 'extra_hot'], 'spiceLevel', { required: false, fallback: null }) : item.spice_level,
        new Date().toISOString(),
        params.itemId,
        params.id,
      ]
    );
    sendJson(res, 200, { item: await db.get('SELECT * FROM food_items WHERE id = ?', [params.itemId]) });
  });

  router.delete('/api/partner/restaurants/:id/items/:itemId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    await ctx.db.run('DELETE FROM food_items WHERE id = ? AND restaurant_id = ?', [ctx.params.itemId, ctx.params.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  // Restaurant Promotions
  router.get('/api/partner/restaurants/:id/promotions', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    sendJson(ctx.res, 200, {
      promotions: await ctx.db.all('SELECT * FROM restaurant_promotions WHERE restaurant_id = ? ORDER BY created_at DESC', [ctx.params.id]),
    });
  });

  router.post('/api/partner/restaurants/:id/promotions', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    await assertOwnsRestaurant(db, params.id, user);
    const id = randomId();
    const discountType = validateEnum(body.discountType, ['percent', 'fixed'], 'discountType');
    const maxVal = discountType === 'percent' ? 90 : 10000;
    await db.run(
      `INSERT INTO restaurant_promotions (id, restaurant_id, title, description, discount_type, discount_value, min_order_amount, starts_at, ends_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        id, params.id,
        cleanString(body.title, { min: 2, max: 120, field: 'title' }),
        cleanString(body.description || '', { max: 400 }),
        discountType,
        validateNumber(body.discountValue, { min: 1, max: maxVal, field: 'discountValue' }),
        validateNumber(body.minOrderAmount ?? 0, { min: 0, max: 10000 }),
        optionalString(body.startsAt, { max: 40 }),
        optionalString(body.endsAt, { max: 40 }),
      ]
    );
    sendJson(res, 201, { promotion: await db.get('SELECT * FROM restaurant_promotions WHERE id = ?', [id]) });
  });

  // Restaurant Orders, Earnings & Sales Reports
  router.get('/api/partner/restaurants/:id/orders', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const params = [ctx.params.id];
    let sql = `SELECT o.*, u.full_name AS customer_name, u.phone AS customer_phone,
                      du.full_name AS delivery_partner_name, du.phone AS delivery_partner_phone
               FROM orders o
               JOIN users u ON u.id = o.customer_user_id
               LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
               LEFT JOIN users du ON du.id = dp.user_id
               WHERE o.restaurant_id = ?`;
    if (ctx.query.status) {
      sql += ' AND o.status = ?';
      params.push(ctx.query.status);
    }
    sql += ' ORDER BY o.created_at DESC LIMIT 100';
    const rawOrders = await ctx.db.all(sql, params);
    const orders = [];
    for (const o of rawOrders) {
      orders.push({
        ...o,
        addressSnapshot: parseJsonSafe(o.address_snapshot_json, {}),
        items: await ctx.db.all('SELECT * FROM order_items WHERE order_id = ?', [o.id]),
      });
    }
    sendJson(ctx.res, 200, { orders });
  });

  router.get('/api/partner/restaurants/:id/earnings', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const summary = await ctx.db.get(
      `SELECT COUNT(*) AS orders_count,
              COALESCE(SUM(gross_amount), 0) AS gross_total,
              COALESCE(SUM(commission_amount), 0) AS commission_total,
              COALESCE(SUM(net_amount), 0) AS net_total,
              COALESCE(SUM(CASE WHEN payout_status = 'pending' THEN net_amount ELSE 0 END), 0) AS pending_payout,
              COALESCE(SUM(CASE WHEN payout_status = 'settled' THEN net_amount ELSE 0 END), 0) AS settled_payout
       FROM restaurant_earnings
       WHERE restaurant_id = ? AND payout_status != 'reversed'`,
      [ctx.params.id]
    );
    const ledger = await ctx.db.all(
      `SELECT re.*, o.order_number, o.delivered_at
       FROM restaurant_earnings re
       JOIN orders o ON o.id = re.order_id
       WHERE re.restaurant_id = ?
       ORDER BY re.created_at DESC LIMIT 100`,
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, { summary, ledger });
  });

  router.get('/api/partner/restaurants/:id/reports', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnsRestaurant(ctx.db, ctx.params.id, ctx.user);
    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const startOfWeek = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const startOfMonth = new Date(now.getTime() - 30 * 86_400_000).toISOString();

    const periods = await ctx.db.get(
      `SELECT COUNT(CASE WHEN created_at >= ? THEN 1 END) AS today_orders,
              COALESCE(SUM(CASE WHEN created_at >= ? AND status NOT IN ('cancelled', 'refunded') THEN total_amount ELSE 0 END), 0) AS today_sales,
              COUNT(CASE WHEN created_at >= ? THEN 1 END) AS weekly_orders,
              COALESCE(SUM(CASE WHEN created_at >= ? AND status NOT IN ('cancelled', 'refunded') THEN total_amount ELSE 0 END), 0) AS weekly_sales,
              COUNT(CASE WHEN created_at >= ? THEN 1 END) AS monthly_orders,
              COALESCE(SUM(CASE WHEN created_at >= ? AND status NOT IN ('cancelled', 'refunded') THEN total_amount ELSE 0 END), 0) AS monthly_sales
       FROM orders WHERE restaurant_id = ?`,
      [startOfToday, startOfToday, startOfWeek, startOfWeek, startOfMonth, startOfMonth, ctx.params.id]
    );
    const byStatus = await ctx.db.all(
      'SELECT status, COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total_amount FROM orders WHERE restaurant_id = ? GROUP BY status',
      [ctx.params.id]
    );
    const topItems = await ctx.db.all(
      `SELECT oi.item_name, SUM(oi.quantity) AS units_sold, COALESCE(SUM(oi.line_total), 0) AS revenue
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.restaurant_id = ? AND o.status != 'cancelled'
       GROUP BY oi.item_name
       ORDER BY units_sold DESC LIMIT 10`,
      [ctx.params.id]
    );
    const dailySales = await ctx.db.all(
      `SELECT substr(CAST(created_at AS TEXT), 1, 10) AS day, COUNT(*) AS orders_count, COALESCE(SUM(total_amount), 0) AS revenue
       FROM orders
       WHERE restaurant_id = ? AND status NOT IN ('cancelled', 'refunded')
       GROUP BY day
       ORDER BY day DESC LIMIT 30`,
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, { periods, byStatus, topItems, dailySales });
  });

  // Public global categories
  router.get('/api/categories', async (ctx) => {
    const categories = await ctx.db.all(
      'SELECT id, name, slug, description, image_url FROM food_categories WHERE restaurant_id IS NULL AND is_active = 1 ORDER BY sort_order ASC, name ASC'
    );
    sendJson(ctx.res, 200, { categories });
  });
}

export async function assertRestaurantOrderable(db, restaurantId) {
  const rest = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
  if (!rest || !rest.is_active) throw notFound('Restaurant not found');
  if (rest.approval_status !== 'approved') {
    throw badRequest('Restaurant is not approved for ordering yet', 'RESTAURANT_NOT_APPROVED');
  }
  if (!rest.is_accepting_orders) {
    throw badRequest('Restaurant is currently not accepting orders', 'RESTAURANT_CLOSED');
  }

  // Matrix / Operating Hours, Special Hours, Capacity & Temporary Closures enforcement
  const now = new Date();
  const nowIso = now.toISOString();
  const closure = await db.get(
    'SELECT reason, ends_at FROM restaurant_closures WHERE restaurant_id = ? AND starts_at <= ? AND ends_at >= ? LIMIT 1',
    [restaurantId, nowIso, nowIso]
  );
  if (closure) {
    throw badRequest(`Restaurant is temporarily closed${closure.reason ? `: ${closure.reason}` : ''}`, 'RESTAURANT_TEMP_CLOSED');
  }

  // Part 19: Kitchen concurrent-order capacity throttle
  if (rest.max_concurrent_orders !== null && rest.max_concurrent_orders !== undefined && Number(rest.max_concurrent_orders) > 0) {
    const activeOrders = (await db.get(
      "SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND status IN ('pending', 'confirmed', 'preparing')",
      [restaurantId]
    )).c;
    if (Number(activeOrders) >= Number(rest.max_concurrent_orders)) {
      throw badRequest('Restaurant kitchen is temporarily at maximum capacity. Please try again shortly.', 'RESTAURANT_AT_CAPACITY');
    }
  }

  // Part 19: Holiday / special-date hours override weekly schedule
  const todayUtc = nowIso.slice(0, 10);
  const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
  const specialHour = await db.get(
    'SELECT label, open_time, close_time, is_closed FROM restaurant_special_hours WHERE restaurant_id = ? AND special_date = ?',
    [restaurantId, todayUtc]
  );
  if (specialHour) {
    if (specialHour.is_closed) {
      throw badRequest(`Restaurant is closed today${specialHour.label ? ` (${specialHour.label})` : ''}`, 'RESTAURANT_CLOSED_SPECIAL_HOURS');
    }
    if (specialHour.open_time <= specialHour.close_time && (hhmm < specialHour.open_time || hhmm > specialHour.close_time)) {
      throw badRequest(`Restaurant is outside today's special hours (${specialHour.open_time}-${specialHour.close_time} UTC)`, 'RESTAURANT_CLOSED_SPECIAL_HOURS');
    }
    return rest;
  }

  const hasHours = (await db.get('SELECT COUNT(*) AS c FROM restaurant_operating_hours WHERE restaurant_id = ?', [restaurantId])).c;
  if (hasHours > 0) {
    const dow = now.getUTCDay();
    const hourRow = await db.get(
      'SELECT open_time, close_time, is_closed FROM restaurant_operating_hours WHERE restaurant_id = ? AND day_of_week = ?',
      [restaurantId, dow]
    );
    if (hourRow) {
      if (hourRow.is_closed) {
        throw badRequest('Restaurant is closed today', 'RESTAURANT_CLOSED_SCHEDULE');
      }
      if (hourRow.open_time <= hourRow.close_time) {
        if (hhmm < hourRow.open_time || hhmm > hourRow.close_time) {
          throw badRequest(`Restaurant is outside operating hours (${hourRow.open_time}-${hourRow.close_time} UTC)`, 'RESTAURANT_CLOSED_SCHEDULE');
        }
      }
    }
  }
  return rest;
}
