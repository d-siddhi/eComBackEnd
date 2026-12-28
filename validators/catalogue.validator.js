const { z, id, text, optText, money, int, bool, status, date, url, attributes, queryBool, list, patch } = require('./common');

const meta = { metaTitle: optText(120), metaDescription: optText(300) };
const slug = z.string().trim().toLowerCase().regex(/^[\p{L}\p{N}]+(-[\p{L}\p{N}]+)*$/u, 'Use letters, numbers and hyphens').max(200).optional();
const sku = z.string().trim().regex(/^[A-Za-z0-9._-]{2,40}$/, 'Use 2-40 letters, numbers, dots, dashes or underscores');
const grams = z.number().min(0).max(1e7);

const category = z.strictObject({
  name: text(100), slug, description: optText(1000), parent: id.nullable().optional(), imageUrl: url.optional(),
  sortOrder: int(0, 100000).optional(), status: status.optional(), ...meta,
});
const brand = z.strictObject({
  name: text(100), slug, description: optText(1000), logoUrl: url.optional(), websiteUrl: url.optional(), status: status.optional(),
});
const product = z.strictObject({
  name: text(200), slug, sku, shortDescription: optText(500), description: optText(20000), category: id, brand: id.nullable().optional(),
  images: z.array(z.strictObject({ url, alt: optText(200), isPrimary: bool.optional() })).max(20).optional(),
  attributes: attributes.optional(), keywords: z.array(text(50)).max(50).optional(),
  price: money, compareAtPrice: money.nullable().optional(), costPrice: money.nullable().optional(),
  taxRate: z.number().min(0).max(100).optional(), hsnCode: optText(20), weightGrams: grams.optional(),
  dimensionsCm: z.strictObject({ length: grams, width: grams, height: grams }).optional(), warranty: optText(200),
  isReturnable: bool.optional(), returnWindowDays: int(0, 365).nullable().optional(), isFeatured: bool.optional(),
  status: z.enum(['draft', 'active', 'inactive']).optional(), ...meta,
});
const variant = z.strictObject({
  sku, attributes: attributes.min(1), price: money.nullable().optional(), compareAtPrice: money.nullable().optional(),
  barcode: optText(50), imageUrl: url.optional(), weightGrams: grams.nullable().optional(), status: status.optional(),
});
const banner = z.strictObject({
  title: text(150), subtitle: optText(250), imageUrl: url, mobileImageUrl: url.optional(), linkUrl: optText(500),
  position: z.enum(['hero', 'middle', 'footer']).optional(), sortOrder: int(0, 100000).optional(),
  startsAt: date.nullable().optional(), endsAt: date.nullable().optional(), isActive: bool.optional(),
});
const price = z.coerce.number().min(0).optional();

module.exports = {
  category, categoryPatch: patch(category), brand, brandPatch: patch(brand), product, productPatch: patch(product),
  variant, variantPatch: patch(variant), banner, bannerPatch: patch(banner),
  search: list({
    q: optText(100), category: optText(200), brand: optText(500), minPrice: price, maxPrice: price,
    minRating: z.coerce.number().min(0).max(5).optional(), inStock: queryBool.optional(), featured: queryBool.optional(), seller: id.optional(),
    attributes: optText(500), status: z.enum(['draft', 'active', 'inactive']).optional(),
    sort: z.enum(['relevance', 'price_asc', 'price_desc', 'newest', 'popularity', 'rating']).optional(),
  }),
};
