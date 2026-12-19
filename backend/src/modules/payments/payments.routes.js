import { randomId, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, unauthorized, forbidden } from '../../utils/errors.js';
import { cleanString, validateNumber } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { notifyUser } from '../../services/notificationService.js';
import { reverseOrderEarnings } from '../../services/earningsService.js';
import { recordAudit } from '../../services/auditService.js';

export function registerPaymentRoutes(router) {
  // GET /api/payments/order/:orderId
  router.get('/api/payments/order/:orderId', requireAuth, (ctx) => {
    const { db, params, user, res } = ctx;
    const order = db.get('SELECT id, customer_user_id, restaurant_id, payment_status, payment_method, total_amount FROM orders WHERE id = ?', [params.orderId]);
    if (!order) throw notFound('Order not found');
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    if (!isAdmin && order.customer_user_id !== user.id) {
      throw forbidden('Not authorized to view these payments');
    }
    const payments = db.all('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
    const refunds = db.all('SELECT * FROM refunds WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
    sendJson(res, 200, { order, payments, refunds });
  });

  // POST /api/payments/verify — never blindly trusts client success flag!
  router.post('/api/payments/verify', requireAuth, async (ctx) => {
    const { body, db, providers, user, res } = ctx;
    const orderId = cleanString(body.orderId, { min: 1, max: 100, field: 'orderId' });
    const payment = db.get('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [orderId]);
    if (!payment) throw notFound('Payment record not found');
    if (payment.customer_user_id !== user.id && user.role !== 'admin' && user.role !== 'super_admin') {
      throw forbidden('Not authorized');
    }

    if (payment.status === 'succeeded') {
      sendJson(res, 200, { verified: true, status: 'succeeded', payment });
      return;
    }

    const result = await providers.payment.verifyPaymentServerSide({
      providerOrderId: body.providerOrderId || payment.provider_order_id,
      providerPaymentId: body.providerPaymentId || payment.provider_payment_id,
    });

    // Never mark paid merely because the mobile client claimed success.
    sendJson(res, 200, {
      verified: Boolean(result.verified),
      status: payment.status,
      reason: result.reason || 'Awaiting verified server webhook',
    });
  });

  // POST /api/payments/webhook — server-to-server signed webhook with raw-body HMAC verification
  router.post('/api/payments/webhook', async (ctx) => {
    const { rawBody, body, req, db, providers, res } = ctx;
    const sig = req.headers['x-payment-signature'] || req.headers['x-razorpay-signature'] || req.headers['stripe-signature'] || '';

    if (!providers.payment.verifyWebhookSignature(rawBody, sig)) {
      throw unauthorized('Invalid payment webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const eventType = cleanString(body.event || body.type || '', { min: 2, max: 80, field: 'event' });
    const providerOrderId = cleanString(body.providerOrderId || '', { min: 1, max: 160, field: 'providerOrderId' });
    const providerPaymentId = cleanString(body.providerPaymentId || '', { min: 1, max: 160, field: 'providerPaymentId' });
    const reportedAmount = body.amount !== undefined ? roundMoney(validateNumber(body.amount, { min: 0, max: 1000000 })) : null;

    const payment = db.get('SELECT * FROM payments WHERE provider_order_id = ?', [providerOrderId]);
    if (!payment) throw notFound('Payment intent not found for providerOrderId');

    // Idempotent duplicate webhook guard
    if (payment.provider_payment_id === providerPaymentId && payment.status === 'succeeded' && eventType === 'payment.succeeded') {
      sendJson(res, 200, { received: true, deduplicated: true });
      return;
    }

    const now = new Date().toISOString();
    if (eventType === 'payment.succeeded') {
      if (reportedAmount !== null && Math.abs(reportedAmount - Number(payment.amount)) > 0.01) {
        throw badRequest('Webhook payment amount does not match order amount', 'AMOUNT_MISMATCH');
      }

      db.transaction(() => {
        db.run(
          `UPDATE payments
           SET status = 'succeeded', provider_payment_id = ?, verified_server_side = 1, paid_at = ?,
               raw_meta_json = ?, updated_at = ?
           WHERE id = ?`,
          [providerPaymentId, now, JSON.stringify({ event: eventType }), now, payment.id]
        );
        db.run(
          "UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?",
          [now, payment.order_id]
        );
        recordAudit(db, { req, user: { id: null, role: 'payment_webhook' } }, {
          action: 'payment.webhook_succeeded',
          targetType: 'payment',
          targetId: payment.id,
          metadata: { orderId: payment.order_id, providerPaymentId },
        });
      });

      const order = db.get('SELECT id, order_number, customer_user_id FROM orders WHERE id = ?', [payment.order_id]);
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

    if (eventType === 'payment.failed') {
      const reason = cleanString(body.reason || 'Payment failed', { max: 300 });
      db.transaction(() => {
        db.run(
          `UPDATE payments SET status = 'failed', failure_reason = ?, provider_payment_id = ?, updated_at = ? WHERE id = ?`,
          [reason, providerPaymentId, now, payment.id]
        );
        db.run("UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?", [now, payment.order_id]);
      });
      sendJson(res, 200, { received: true, status: 'failed' });
      return;
    }

    sendJson(res, 200, { received: true, ignored: true });
  });
}

export async function processOrderRefund(db, providers, ctx, { orderId, amount = null, reason }) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw notFound('Order not found');
  const payment = db.get(
    "SELECT * FROM payments WHERE order_id = ? AND status IN ('succeeded', 'partially_refunded', 'cod_pending') ORDER BY created_at DESC LIMIT 1",
    [orderId]
  );
  if (!payment) throw badRequest('No refundable payment found for this order');

  const alreadyRefunded = db.get(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE payment_id = ? AND status IN ('pending', 'processed')",
    [payment.id]
  ).total;
  const maxRefundable = roundMoney(Number(payment.amount) - Number(alreadyRefunded));
  const refundAmount = amount === null ? maxRefundable : roundMoney(amount);
  if (refundAmount <= 0 || refundAmount > maxRefundable) {
    throw badRequest(`Invalid refund amount. Maximum refundable is ${maxRefundable}`);
  }

  const providerResult = await providers.payment.createRefund({ payment, amount: refundAmount, reason });
  const refundId = randomId();
  const isFull = Math.abs(Number(alreadyRefunded) + refundAmount - Number(payment.amount)) < 0.01;
  const now = new Date().toISOString();

  db.transaction(() => {
    db.run(
      `INSERT INTO refunds (id, payment_id, order_id, amount, reason, status, provider_refund_id, initiated_by, processed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        refundId, payment.id, orderId, refundAmount, reason,
        providerResult.status, providerResult.providerRefundId,
        ctx.user?.id || null, providerResult.status === 'processed' ? now : null,
      ]
    );
    db.run('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?', [
      isFull ? 'refunded' : 'partially_refunded', now, payment.id,
    ]);
    db.run(
      'UPDATE orders SET payment_status = ?, status = ?, updated_at = ? WHERE id = ?',
      [isFull ? 'refunded' : 'partially_refunded', isFull ? 'refunded' : order.status, now, orderId]
    );
    db.run(
      `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomId(), orderId, order.status, isFull ? 'refunded' : order.status, ctx.user?.id || null, ctx.user?.role || 'admin', `Refund ${refundAmount}: ${reason}`]
    );
    if (isFull) reverseOrderEarnings(db, orderId);

    recordAudit(db, ctx, {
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

  return db.get('SELECT * FROM refunds WHERE id = ?', [refundId]);
}
