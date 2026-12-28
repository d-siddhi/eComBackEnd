const { z, text, optText, phone, list, patch } = require('./common');
const { ORDER_TRANSITIONS } = require('../config/constants');

const shop = z.strictObject({ shopName: text(80), description: optText(1000), phone, city: text(80), taxNumber: optText(40) });

module.exports = {
  shop,
  // The name was checked at approval, so changing it means contacting the store.
  shopPatch: patch(shop.omit({ shopName: true })),
  saleList: list({ status: z.enum(Object.keys(ORDER_TRANSITIONS)).optional() }),
  sellerList: list({ status: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional() }),
  decision: z.strictObject({ decision: z.enum(['approved', 'rejected', 'suspended']), note: optText(500) })
    .refine((o) => o.decision === 'approved' || o.note, { message: 'Explain this decision to the seller', path: ['note'] }),
};
