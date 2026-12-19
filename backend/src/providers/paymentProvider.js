import { verifyHmacSignature, randomId } from '../utils/crypto.js';
import { serviceUnavailable } from '../utils/errors.js';

/**
 * Pluggable Payment Gateway adapter.
 * Supported PAYMENT_PROVIDER values:
 *   - unconfigured (default): COD works; online/upi/card return 503 with clear setup code (never fakes success)
 *   - sandbox_hmac: staging/test adapter requiring HMAC-SHA256 webhook verification with PAYMENT_WEBHOOK_SECRET
 *   - razorpay / stripe: ready to bind real HTTP SDK calls once user supplies API credentials
 */
export function createPaymentProvider(config) {
  const { provider, webhookSecret, currency } = config.payment;

  return {
    name: provider,

    isOnlineConfigured() {
      if (provider === 'unconfigured') return false;
      if (provider === 'sandbox_hmac') return Boolean(webhookSecret);
      return Boolean(config.payment.apiKey && config.payment.apiSecret);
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

      if (provider === 'razorpay' || provider === 'stripe') {
        throw serviceUnavailable(
          `Provider '${provider}' adapter is registered. Complete credentials wiring in src/providers/paymentProvider.js once live keys are supplied.`,
          'PAYMENT_ADAPTER_AWAITING_KEYS',
          { provider, orderNumber, amount, currency, customerId: customer?.id }
        );
      }

      throw serviceUnavailable(`Unsupported payment provider: ${provider}`, 'PAYMENT_PROVIDER_INVALID');
    },

    verifyWebhookSignature(rawBody, signatureHeader) {
      if (!webhookSecret) return false;
      return verifyHmacSignature(rawBody, signatureHeader, webhookSecret);
    },

    async verifyPaymentServerSide({ providerOrderId, providerPaymentId }) {
      if (!this.isOnlineConfigured()) {
        return { verified: false, reason: 'Payment gateway not configured' };
      }
      if (!providerOrderId || !providerPaymentId) {
        return { verified: false, reason: 'Missing provider order/payment identifier' };
      }
      // Production Razorpay/Stripe API fetch check goes here when API credentials are configured.
      return { verified: false, reason: 'Verify via signed payment webhook endpoint /api/payments/webhook' };
    },

    async createRefund({ payment, amount, reason }) {
      if (payment.method === 'cod') {
        return { status: 'processed', providerRefundId: `cod_ref_${randomId()}` };
      }
      if (provider === 'sandbox_hmac') {
        return { status: 'processed', providerRefundId: `sbox_ref_${randomId()}`, note: reason };
      }
      if (!this.isOnlineConfigured()) {
        return { status: 'pending', providerRefundId: null };
      }
      return { status: 'pending', providerRefundId: null, amount, reason };
    },
  };
}
