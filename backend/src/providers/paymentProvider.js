import crypto from 'node:crypto';
import { verifyHmacSignature, randomId, constantTimeEqualString } from '../utils/crypto.js';
import { serviceUnavailable } from '../utils/errors.js';

/**
 * Pluggable Payment Gateway adapter.
 * Supported PAYMENT_PROVIDER values:
 *   - unconfigured (default): COD works; online/upi/card return 503 with clear setup code (never fakes success)
 *   - sandbox_hmac: staging/test adapter requiring HMAC-SHA256 webhook verification with PAYMENT_WEBHOOK_SECRET
 *   - razorpay: official Razorpay Orders, Signature, Payment Fetch & Refunds REST API (works with rzp_test_* or rzp_live_*)
 */
export function createPaymentProvider(config) {
  const { provider, apiKey, apiSecret, webhookSecret, currency } = config.payment;

  function razorpayAuthHeader() {
    return `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;
  }

  return {
    name: provider,

    isOnlineConfigured() {
      if (provider === 'unconfigured') return false;
      if (provider === 'sandbox_hmac') return Boolean(webhookSecret);
      if (provider === 'razorpay') return Boolean(apiKey && apiSecret);
      return Boolean(apiKey && apiSecret);
    },

    async createPaymentIntent({ orderId, orderNumber, amount, method, customer }) {
      if (method === 'cod') {
        return {
          provider: 'cod',
          providerOrderId: `cod_${orderId}`,
          status: 'cod_pending',
          clientPayload: { method: 'cod', amount, currency },
        };
      }

      if (!this.isOnlineConfigured()) {
        throw serviceUnavailable(
          'Online payment gateway is not configured yet. Configure PAYMENT_PROVIDER and API keys in backend/.env, or use Cash on Delivery.',
          'PAYMENT_GATEWAY_NOT_CONFIGURED',
          { method, availableMethod: 'cod' }
        );
      }

      if (provider === 'sandbox_hmac') {
        return {
          provider: 'sandbox_hmac',
          providerOrderId: `sbox_ord_${randomId()}`,
          status: 'pending',
          clientPayload: {
            provider: 'sandbox_hmac',
            orderNumber,
            amount,
            currency,
            method,
            note: 'Await server-verified webhook confirmation.',
          },
        };
      }

      if (provider === 'razorpay') {
        const amountPaise = Math.round(Number(amount) * 100);
        const res = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: razorpayAuthHeader(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency,
            receipt: orderNumber,
            notes: {
              zabeatOrderId: orderId,
              method,
              customerId: customer?.id || '',
            },
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.id) {
          throw serviceUnavailable(
            data?.error?.description || 'Failed to initialize Razorpay payment order',
            'RAZORPAY_ORDER_FAILED',
            { statusCode: res.status }
          );
        }
        return {
          provider: 'razorpay',
          providerOrderId: data.id,
          status: 'pending',
          clientPayload: {
            provider: 'razorpay',
            keyId: apiKey,
            razorpayOrderId: data.id,
            amount: data.amount,
            currency: data.currency || currency,
            orderNumber,
            method,
            prefill: {
              name: customer?.fullName || '',
              email: customer?.email || '',
              contact: customer?.phone || '',
            },
          },
        };
      }

      throw serviceUnavailable(`Unsupported payment provider: ${provider}`, 'PAYMENT_PROVIDER_INVALID');
    },

    verifyWebhookSignature(rawBody, signatureHeader) {
      if (!webhookSecret) return false;
      return verifyHmacSignature(rawBody, signatureHeader, webhookSecret);
    },

    async verifyPaymentServerSide({
      providerOrderId,
      providerPaymentId,
      signature,
      expectedAmount,
      expectedCurrency,
    }) {
      if (!this.isOnlineConfigured()) {
        return { verified: false, reason: 'Payment gateway not configured' };
      }
      if (!providerOrderId || !providerPaymentId) {
        return { verified: false, reason: 'Missing provider order/payment identifier' };
      }

      if (provider === 'razorpay') {
        if (!signature) {
          return { verified: false, reason: 'Missing Razorpay payment signature' };
        }
        const expectedSig = crypto
          .createHmac('sha256', apiSecret)
          .update(`${providerOrderId}|${providerPaymentId}`)
          .digest('hex');
        if (!constantTimeEqualString(expectedSig, String(signature))) {
          return { verified: false, reason: 'Invalid Razorpay payment signature' };
        }

        try {
          const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}`, {
            headers: { Authorization: razorpayAuthHeader() },
          });
          if (!res.ok) {
            return { verified: false, reason: 'Unable to confirm payment status with Razorpay API' };
          }
          const rpPayment = await res.json();
          const expectedPaise = Math.round(Number(expectedAmount) * 100);
          if (rpPayment.order_id !== providerOrderId) {
            return { verified: false, reason: 'Razorpay order_id mismatch' };
          }
          if (Number(rpPayment.amount) !== expectedPaise || String(rpPayment.currency).toUpperCase() !== String(expectedCurrency).toUpperCase()) {
            return { verified: false, reason: 'Razorpay payment amount or currency mismatch' };
          }
          if (rpPayment.status !== 'captured' && rpPayment.status !== 'authorized') {
            return { verified: false, reason: `Payment status is ${rpPayment.status}` };
          }
          return { verified: true, providerPaymentId, status: rpPayment.status };
        } catch {
          return { verified: false, reason: 'Network error verifying payment with Razorpay' };
        }
      }

      return { verified: false, reason: 'Verify via signed payment webhook endpoint /api/payments/webhook' };
    },

    async createRefund({ payment, amount, reason }) {
      if (payment.method === 'cod') {
        return { status: 'processed', providerRefundId: `cod_ref_${randomId()}` };
      }
      if (provider === 'sandbox_hmac') {
        return { status: 'processed', providerRefundId: `sbox_ref_${randomId()}`, note: reason };
      }
      if (provider === 'razorpay') {
        if (!this.isOnlineConfigured() || !payment.provider_payment_id) {
          throw serviceUnavailable(
            'Razorpay refund cannot be processed because gateway credentials or payment reference are missing.',
            'RAZORPAY_REFUND_FAILED'
          );
        }
        let res;
        let data = null;
        try {
          res = await fetch(
            `https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.provider_payment_id)}/refund`,
            {
              method: 'POST',
              headers: {
                Authorization: razorpayAuthHeader(),
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                amount: Math.round(Number(amount) * 100),
                notes: { reason },
              }),
              signal: AbortSignal.timeout(10_000),
            }
          );
          data = await res.json().catch(() => null);
        } catch (err) {
          throw serviceUnavailable(
            err?.name === 'TimeoutError'
              ? 'Razorpay refund request timed out'
              : 'Unable to reach Razorpay refund API',
            'RAZORPAY_REFUND_FAILED'
          );
        }
        if (!res.ok || !data?.id) {
          throw serviceUnavailable(
            data?.error?.description || 'Razorpay refund request failed',
            'RAZORPAY_REFUND_FAILED',
            { statusCode: res.status }
          );
        }
        return {
          status: data.status === 'processed' ? 'processed' : 'pending',
          providerRefundId: data.id,
        };
      }
      if (!this.isOnlineConfigured()) {
        return { status: 'pending', providerRefundId: null };
      }
      return { status: 'pending', providerRefundId: null, amount, reason };
    },
  };
}
