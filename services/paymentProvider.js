const crypto = require('crypto');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

/**
 * Payment gateway adapter. To connect a real gateway, add an object with these same four
 * functions and select it with PAYMENT_PROVIDER. Nothing else in the application changes.
 */
const sign = (raw) => crypto.createHmac('sha256', env.webhookSecret).update(raw).digest('hex');

const mock = {
  name: 'mock',
  async createIntent() {
    return { reference: `mock_${crypto.randomBytes(12).toString('hex')}`, clientData: { simulator: true } };
  },
  /** Verifies the signature over the exact raw bytes, then returns a normalised event. */
  parseWebhook(rawBody, headers) {
    const given = Buffer.from(String(headers['x-webhook-signature'] || ''));
    const expected = Buffer.from(sign(rawBody));
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      throw ApiError.unauthorized('Webhook signature is invalid', 'BAD_SIGNATURE');
    }
    let e;
    try { e = JSON.parse(rawBody.toString('utf8')); } catch { throw ApiError.badRequest('Webhook body is not valid JSON'); }
    const okTypes = ['payment.pending', 'payment.success', 'payment.failed'];
    if (typeof e?.eventId !== 'string' || typeof e.providerReference !== 'string' || !okTypes.includes(e.type)) {
      throw ApiError.badRequest('Webhook event is not recognised');
    }
    return { eventId: e.eventId, type: e.type, reference: e.providerReference, amount: Number(e.amount), currency: String(e.currency), failureReason: e.failureReason && String(e.failureReason) };
  },
  /** Must be idempotent per idempotencyKey when implemented for a real gateway. */
  async refund({ idempotencyKey }) {
    return { ok: true, reference: `mock_rf_${idempotencyKey}` };
  },
  sign,
};

const providers = { mock };

module.exports = {
  active() {
    const p = providers[env.paymentProvider];
    if (!p) throw ApiError.badRequest('Online payment is not available', 'ONLINE_PAYMENT_DISABLED');
    return p;
  },
  byName: (name) => providers[name],
  enabled: () => !!providers[env.paymentProvider],
};
