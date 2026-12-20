import { randomId, roundMoney, sha256Hex } from '../../utils/crypto.js';
import { badRequest, notFound, unauthorized, forbidden, conflict } from '../../utils/errors.js';
import { cleanString, validateNumber, validateEnum } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { notifyUser } from '../../services/notificationService.js';
import { reverseOrderEarnings } from '../../services/earningsService.js';
import { recordAudit } from '../../services/auditService.js';
import { postBalancedJournal } from '../../services/ledgerService.js';

async function postOrderPaymentJournal(db, order, payment, receivableAccount = '1010') {
  if (!order || Number(payment.amount) <= 0) return;
  const total = roundMoney(Number(payment.amount));
  const tax = roundMoney(Math.max(0, Number(order.tax_amount || 0)));
  const comm = roundMoney(Math.max(0, Number(order.commission_amount || 0)));
  const deliv = roundMoney(Math.max(0, Number(order.delivery_fee || 0)));
  const restPayable = roundMoney(Math.max(0, total - tax - comm - deliv));
  const entries = [
    { accountCode: receivableAccount, debit: total, credit: 0, counterpartyType: 'payment', counterpartyId: payment.id },
  ];
  if (restPayable > 0) entries.push({ accountCode: '2010', debit: 0, credit: restPayable, counterpartyType: 'restaurant', counterpartyId: order.restaurant_id });
  if (tax > 0) entries.push({ accountCode: '2030', debit: 0, credit: tax });
  if (comm > 0) entries.push({ accountCode: '4010', debit: 0, credit: comm });
  if (deliv > 0) entries.push({ accountCode: '4020', debit: 0, credit: deliv });
  if (entries.length < 2) return;
  await postBalancedJournal(db, {
    sourceModule: 'payments',
    sourceReferenceId: payment.id,
    journalType: 'order_payment_captured',
    description: `Payment captured for order ${order.order_number}`,
    currency: payment.currency || 'INR',
    entries,
  });
}

export function registerPaymentRoutes(router) {
  // GET /api/payments/order/:orderId
  router.get('/api/payments/order/:orderId', requireAuth, async (ctx) => {
    const { db, params, user, res } = ctx;
    const order = await db.get('SELECT id, customer_user_id, restaurant_id, payment_status, payment_method, total_amount FROM orders WHERE id = ?', [params.orderId]);
    if (!order) throw notFound('Order not found');
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    if (!isAdmin && order.customer_user_id !== user.id) {
      throw forbidden('Not authorized to view these payments');
    }
    const payments = await db.all('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
    const refunds = await db.all('SELECT * FROM refunds WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
    sendJson(res, 200, { order, payments, refunds });
  });

  // POST /api/payments/verify — never blindly trusts client success flag!
  router.post('/api/payments/verify', requireAuth, async (ctx) => {
    const { body, db, providers, req, user, res } = ctx;
    const orderId = cleanString(body.orderId, { min: 1, max: 100, field: 'orderId' });
    const payment = await db.get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [orderId]);
    if (!payment) throw notFound('Payment record not found');
    if (payment.customer_user_id !== user.id && user.role !== 'admin' && user.role !== 'super_admin') {
      throw forbidden('Not authorized');
    }

    if (payment.status === 'succeeded') {
      sendJson(res, 200, { verified: true, status: 'succeeded', deduplicated: true, payment });
      return;
    }

    const providerOrderId = body.providerOrderId || payment.provider_order_id;
    const providerPaymentId = body.providerPaymentId || payment.provider_payment_id;
    const signature = body.signature || body.razorpaySignature || null;

    if (providerOrderId !== payment.provider_order_id) {
      throw badRequest('Payment order reference mismatch', 'PAYMENT_ORDER_MISMATCH');
    }

    const result = await providers.payment.verifyPaymentServerSide({
      providerOrderId,
      providerPaymentId,
      signature,
      expectedAmount: payment.amount,
      expectedCurrency: payment.currency,
    });

    if (result.verified) {
      const now = new Date().toISOString();
      await db.transaction(async () => {
        await db.run(
          `UPDATE payments
           SET status = 'succeeded', provider_payment_id = ?, verified_server_side = 1, paid_at = ?, updated_at = ?
           WHERE id = ?`,
          [providerPaymentId, now, now, payment.id]
        );
        await db.run("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?", [now, payment.order_id]);
        await db.run(
          `INSERT INTO payment_attempts (id, payment_id, order_id, attempt_number, provider, method, provider_order_id, provider_payment_id, amount, currency, status, completed_at)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'succeeded', ?)`,
          [randomId(), payment.id, payment.order_id, payment.provider, payment.method, providerOrderId, providerPaymentId, payment.amount, payment.currency, now]
        );
        const ord = await db.get('SELECT * FROM orders WHERE id = ?', [payment.order_id]);
        await postOrderPaymentJournal(db, ord, payment, '1010');
        await recordAudit(db, { req, user }, {
          action: 'payment.verified_server_side',
          targetType: 'payment',
          targetId: payment.id,
          metadata: { orderId: payment.order_id, provider: payment.provider },
        });
      });
      const updated = await db.get('SELECT * FROM payments WHERE id = ?', [payment.id]);
      sendJson(res, 200, { verified: true, status: 'succeeded', payment: updated });
      return;
    }

    // Never mark paid merely because the mobile client claimed success.
    sendJson(res, 200, {
      verified: false,
      status: payment.status,
      reason: result.reason || 'Awaiting verified server confirmation',
    });
  });

  // POST /api/payments/retry — create a fresh payment intent for a pending/failed order
  router.post('/api/payments/retry', requireAuth, async (ctx) => {
    const { body, db, providers, user, res } = ctx;
    const orderId = cleanString(body.orderId, { min: 1, max: 100, field: 'orderId' });
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!order) throw notFound('Order not found');
    if (order.customer_user_id !== user.id) throw forbidden('Not authorized');
    if (order.status === 'cancelled') throw badRequest('Cannot pay for a cancelled order', 'ORDER_CANCELLED');
    if (order.payment_status === 'paid') throw conflict('Order is already paid', 'ALREADY_PAID');

    const method = body.paymentMethod
      ? validateEnum(body.paymentMethod, ['upi', 'online', 'card'], 'paymentMethod')
      : (order.payment_method === 'cod' ? 'upi' : order.payment_method);

    const intent = await providers.payment.createPaymentIntent({
      orderId: order.id,
      orderNumber: order.order_number,
      amount: order.total_amount,
      method,
      customer: user,
    });

    const paymentId = randomId();
    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO payments (
          id, order_id, customer_user_id, provider, method, amount, currency,
          status, provider_order_id, idempotency_key, verified_server_side
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          paymentId, order.id, user.id, intent.provider, method,
          order.total_amount, order.currency, intent.status, intent.providerOrderId,
          `retry_${paymentId}`,
        ]
      );
      await db.run(
        "UPDATE orders SET payment_method = ?, payment_status = 'pending', updated_at = ? WHERE id = ?",
        [method, now, order.id]
      );
      const attemptCount = (await db.get('SELECT COUNT(*) AS cnt FROM payment_attempts WHERE order_id = ?', [order.id])).cnt;
      await db.run(
        `INSERT INTO payment_attempts (id, payment_id, order_id, attempt_number, provider, method, provider_order_id, amount, currency, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomId(), paymentId, order.id, Number(attemptCount) + 1, intent.provider, method, intent.providerOrderId, order.total_amount, order.currency, intent.status === 'pending' ? 'pending' : 'initiated']
      );
    });

    sendJson(res, 201, {
      payment: {
        id: paymentId,
        provider: intent.provider,
        providerOrderId: intent.providerOrderId,
        status: intent.status,
        clientPayload: intent.clientPayload,
      },
    });
  });

  // POST /api/payments/cancel — record customer cancellation of an unpaid pending attempt
  router.post('/api/payments/cancel', requireAuth, async (ctx) => {
    const { body, db, user, res } = ctx;
    const orderId = cleanString(body.orderId, { min: 1, max: 100, field: 'orderId' });
    const reason = cleanString(body.reason || 'Cancelled by customer', { max: 300 });
    const payment = await db.get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [orderId]);
    if (!payment) throw notFound('Payment record not found');
    if (payment.customer_user_id !== user.id) throw forbidden('Not authorized');
    if (payment.status === 'succeeded') throw conflict('Payment already succeeded', 'ALREADY_PAID');

    const now = new Date().toISOString();
    if (payment.status === 'pending' || payment.status === 'initiated') {
      await db.transaction(async () => {
        await db.run(
          "UPDATE payments SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?",
          [reason, now, payment.id]
        );
        await db.run("UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?", [now, payment.order_id]);
      });
    }
    sendJson(res, 200, { cancelled: true, status: 'failed', reason });
  });

  // POST /api/payments/webhook — server-to-server signed webhook with raw-body HMAC verification
  router.post('/api/payments/webhook', async (ctx) => {
    const { rawBody, body, req, db, providers, res } = ctx;
    // BUG-005 (Option A): Only accept signatures from implemented providers (sandbox_hmac / Razorpay).
    const sig = req.headers['x-payment-signature'] || req.headers['x-razorpay-signature'] || '';

    const payloadHash = sha256Hex(rawBody || Buffer.from(''));
    const rawEventId = String(req.headers['x-razorpay-event-id'] || body.eventId || body.id || `${payloadHash.slice(0, 24)}`);

    if (!providers.payment.verifyWebhookSignature(rawBody, sig)) {
      await db.run(
        `INSERT INTO payment_webhook_events (id, provider, provider_event_id, event_type, signature_valid, processing_status, payload_sha256, failure_reason)
         VALUES (?, ?, ?, ?, 0, 'failed', ?, 'INVALID_WEBHOOK_SIGNATURE')
         ON CONFLICT (provider, provider_event_id) DO NOTHING`,
        [randomId(), providers.payment.name || 'unknown', `bad_${rawEventId}`, String(body.event || body.type || 'unknown').slice(0, 80), payloadHash]
      );
      throw unauthorized('Invalid payment webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const eventType = cleanString(body.event || body.type || '', { min: 2, max: 80, field: 'event' });
    const rpEntity = body.payload?.payment?.entity;
    const rpRefund = body.payload?.refund?.entity;
    const providerOrderId = cleanString(
      body.providerOrderId || rpEntity?.order_id || '',
      { min: 1, max: 160, field: 'providerOrderId' }
    );
    const providerPaymentId = cleanString(
      body.providerPaymentId || rpEntity?.id || rpRefund?.payment_id || '',
      { min: 1, max: 160, field: 'providerPaymentId' }
    );
    const reportedAmount = body.amount !== undefined
      ? roundMoney(validateNumber(body.amount, { min: 0, max: 1000000 }))
      : (rpEntity?.amount !== undefined ? roundMoney(Number(rpEntity.amount) / 100) : null);

    const payment = await db.get(
      'SELECT * FROM payments WHERE provider_order_id = ? OR provider_payment_id = ?',
      [providerOrderId, providerPaymentId]
    );
    if (!payment) throw notFound('Payment intent not found for providerOrderId');

    const isSuccessEvent = eventType === 'payment.succeeded' || eventType === 'payment.captured';
    const isFailureEvent = eventType === 'payment.failed';
    const isRefundEvent = eventType === 'refund.processed';

    // Idempotent duplicate webhook guard (status check + immutable payment_webhook_events log)
    const dupEvent = await db.get(
      'SELECT id FROM payment_webhook_events WHERE provider = ? AND provider_event_id = ? AND processing_status = ?',
      [payment.provider, rawEventId, 'processed']
    );
    if (dupEvent || (payment.provider_payment_id === providerPaymentId && payment.status === 'succeeded' && isSuccessEvent)) {
      sendJson(res, 200, { received: true, deduplicated: true });
      return;
    }

    const now = new Date().toISOString();
    if (isSuccessEvent) {
      if (reportedAmount !== null && Math.abs(reportedAmount - Number(payment.amount)) > 0.01) {
        await db.run(
          `INSERT INTO payment_webhook_events (id, provider, provider_event_id, event_type, signature_valid, processing_status, payload_sha256, failure_reason, order_id, payment_id, processed_at)
           VALUES (?, ?, ?, ?, 1, 'failed', ?, 'AMOUNT_MISMATCH', ?, ?, ?)
           ON CONFLICT (provider, provider_event_id) DO NOTHING`,
          [randomId(), payment.provider, rawEventId, eventType, payloadHash, payment.order_id, payment.id, now]
        );
        throw badRequest('Webhook payment amount does not match order amount', 'AMOUNT_MISMATCH');
      }

      await db.transaction(async () => {
        await db.run(
          `UPDATE payments
           SET status = 'succeeded', provider_payment_id = ?, verified_server_side = 1, paid_at = ?,
               raw_meta_json = ?, updated_at = ?
           WHERE id = ?`,
          [providerPaymentId, now, JSON.stringify({ event: eventType }), now, payment.id]
        );
        await db.run(
          "UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?",
          [now, payment.order_id]
        );
        await db.run(
          `INSERT INTO payment_webhook_events (id, provider, provider_event_id, event_type, signature_valid, processing_status, payload_sha256, order_id, payment_id, processed_at)
           VALUES (?, ?, ?, ?, 1, 'processed', ?, ?, ?, ?)
           ON CONFLICT (provider, provider_event_id) DO UPDATE SET processing_status = 'processed', processed_at = excluded.processed_at`,
          [randomId(), payment.provider, rawEventId, eventType, payloadHash, payment.order_id, payment.id, now]
        );
        const ord = await db.get('SELECT * FROM orders WHERE id = ?', [payment.order_id]);
        await postOrderPaymentJournal(db, ord, payment, '1010');
        await recordAudit(db, { req, user: { id: null, role: 'payment_webhook' } }, {
          action: 'payment.webhook_succeeded',
          targetType: 'payment',
          targetId: payment.id,
          metadata: { orderId: payment.order_id, event: eventType },
        });
      });

      const order = await db.get('SELECT id, order_number, customer_user_id FROM orders WHERE id = ?', [payment.order_id]);
      if (order) {
        await notifyUser(db, providers, {
          userId: order.customer_user_id,
          title: `Payment confirmed for ${order.order_number}`,
          body: 'Your payment has been securely verified.',
          eventType: 'payment_succeeded',
          referenceType: 'order',
          referenceId: order.id,
        });
      }
      sendJson(res, 200, { received: true, status: 'succeeded' });
      return;
    }

    if (isFailureEvent) {
      const reason = cleanString(body.reason || rpEntity?.error_description || 'Payment failed', { max: 300 });
      await db.transaction(async () => {
        await db.run(
          `UPDATE payments SET status = 'failed', failure_reason = ?, provider_payment_id = ?, updated_at = ? WHERE id = ?`,
          [reason, providerPaymentId, now, payment.id]
        );
        await db.run("UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?", [now, payment.order_id]);
      });
      sendJson(res, 200, { received: true, status: 'failed' });
      return;
    }

    if (isRefundEvent) {
      await db.transaction(async () => {
        await db.run("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?", [now, payment.id]);
        await db.run("UPDATE orders SET payment_status = 'refunded', updated_at = ? WHERE id = ?", [now, payment.order_id]);
        if (rpRefund?.id) {
          await db.run(
            "UPDATE refunds SET status = 'processed', processed_at = ? WHERE provider_refund_id = ?",
            [now, rpRefund.id]
          );
        }
      });
      sendJson(res, 200, { received: true, status: 'refunded' });
      return;
    }

    sendJson(res, 200, { received: true, ignored: true });
  });
}

export async function processOrderRefund(db, providers, ctx, { orderId, amount = null, reason }) {
  const order = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw notFound('Order not found');
  const payment = await db.get(
    "SELECT * FROM payments WHERE order_id = ? AND status IN ('succeeded', 'partially_refunded', 'cod_pending') ORDER BY created_at DESC LIMIT 1",
    [orderId]
  );
  if (!payment) throw badRequest('No refundable payment found for this order');

  const alreadyRefunded = (await db.get(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE payment_id = ? AND status IN ('pending', 'processed')",
    [payment.id]
  )).total;
  const maxRefundable = roundMoney(Number(payment.amount) - Number(alreadyRefunded));
  const refundAmount = amount === null ? maxRefundable : roundMoney(amount);
  if (refundAmount <= 0 || refundAmount > maxRefundable) {
    throw badRequest(`Invalid refund amount. Maximum refundable is ${maxRefundable}`);
  }

  const providerResult = await providers.payment.createRefund({ payment, amount: refundAmount, reason });
  const refundId = randomId();
  const isFull = Math.abs(Number(alreadyRefunded) + refundAmount - Number(payment.amount)) < 0.01;
  const now = new Date().toISOString();

  await db.transaction(async () => {
    await db.run(
      `INSERT INTO refunds (id, payment_id, order_id, amount, reason, status, provider_refund_id, initiated_by, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        refundId, payment.id, orderId, refundAmount, reason,
        providerResult.status, providerResult.providerRefundId,
        ctx.user?.id || null, providerResult.status === 'processed' ? now : null,
      ]
    );
    await db.run('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?', [
      isFull ? 'refunded' : 'partially_refunded', now, payment.id,
    ]);
    await db.run(
      'UPDATE orders SET payment_status = ?, status = ?, updated_at = ? WHERE id = ?',
      [isFull ? 'refunded' : 'partially_refunded', isFull ? 'refunded' : order.status, now, orderId]
    );
    await db.run(
      `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomId(), orderId, order.status, isFull ? 'refunded' : order.status, ctx.user?.id || null, ctx.user?.role || 'admin', `Refund ${refundAmount}: ${reason}`]
    );
    if (isFull) await reverseOrderEarnings(db, orderId);
    if (refundAmount > 0 && providerResult.status === 'processed') {
      await postBalancedJournal(db, {
        sourceModule: 'refunds',
        sourceReferenceId: refundId,
        journalType: 'order_refund_processed',
        description: `Refund for order ${order.order_number}: ${reason}`,
        currency: order.currency || 'INR',
        entries: [
          { accountCode: '5020', debit: refundAmount, credit: 0 },
          { accountCode: '1010', debit: 0, credit: refundAmount, counterpartyType: 'payment', counterpartyId: payment.id },
        ],
      });
    }

    await recordAudit(db, ctx, {
      action: 'payment.refund_initiated',
      targetType: 'refund',
      targetId: refundId,
      metadata: { orderId, amount: refundAmount, reason, status: providerResult.status },
    });
  });

  await notifyUser(db, providers, {
    userId: order.customer_user_id,
    title: `Refund for ${order.order_number}`,
    body: `Refund of ${order.currency} ${refundAmount.toFixed(2)} (${providerResult.status}).`,
    eventType: 'refund',
    referenceType: 'order',
    referenceId: orderId,
  });

  return await db.get('SELECT * FROM refunds WHERE id = ?', [refundId]);
}
