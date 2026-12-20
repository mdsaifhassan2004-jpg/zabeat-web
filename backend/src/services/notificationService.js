import { randomId } from '../utils/crypto.js';

function inferCategory(eventType) {
  const et = String(eventType || '').toLowerCase();
  if (et.includes('payment') || et.includes('refund')) return 'payments';
  if (et.includes('delivery') || et.includes('pickup')) return 'delivery';
  if (et.includes('promo') || et.includes('broadcast') || et.includes('coupon')) return 'promotions';
  if (et.includes('order')) return 'orders';
  return 'account';
}

export async function notifyUser(db, providers, { userId, title, body, eventType, referenceType = null, referenceId = null }) {
  const id = randomId();
  const category = inferCategory(eventType);
  let pref = null;
  try {
    pref = await db.get(
      'SELECT in_app_enabled, push_enabled FROM notification_preferences WHERE user_id = ? AND event_category = ?',
      [userId, category]
    );
  } catch {
    pref = null;
  }
  const allowInApp = pref ? Boolean(pref.in_app_enabled) : true;
  const allowPush = pref ? Boolean(pref.push_enabled) : true;

  let pushStatus = 'queued';
  let pushErr = null;
  if (!allowPush) {
    pushStatus = 'skipped_preference';
  } else {
    try {
      const pushResult = await providers.push.send({
        userId,
        title,
        body,
        data: { eventType, referenceType, referenceId },
      });
      pushStatus = pushResult.status;
    } catch (err) {
      pushStatus = 'failed';
      pushErr = String(err?.message || 'push failed').slice(0, 250);
    }
  }

  if (allowInApp) {
    await db.run(
      `INSERT INTO notifications (id, user_id, title, body, event_type, reference_type, reference_id, push_status, is_read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, userId, title, body, eventType, referenceType, referenceId, pushStatus]
    );
    try {
      const mappedPushStatus = ['sent', 'logged', 'skipped_unconfigured', 'skipped_preference', 'failed'].includes(pushStatus)
        ? pushStatus
        : 'logged';
      await db.run(
        `INSERT INTO notification_delivery_attempts (id, notification_id, channel, provider_name, attempt_number, status, error_message)
         VALUES (?, ?, 'push', ?, 1, ?, ?)`,
        [randomId(), id, providers?.push?.name || 'unconfigured', mappedPushStatus, pushErr]
      );
    } catch {
      // Delivery attempt logging is non-fatal
    }
  }
  return { id: allowInApp ? id : null, pushStatus };
}
