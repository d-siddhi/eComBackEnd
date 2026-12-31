# E-Commerce Backend

REST API for an online store: accounts, catalogue, cart, checkout, orders, payments, inventory, shipping, returns, support and reports.

Built with Node.js, Express 5, MongoDB (Mongoose), CORS, JWT and zod.

## Setup

Requires Node.js 22 or later and a MongoDB database (MongoDB Atlas or local).

1. Install the packages: `npm install`
2. Copy `.env.example` to `.env`. Set `MONGODB_URI`, `JWT_SECRET` and `PAYMENT_WEBHOOK_SECRET`.
3. Create the first admin and sample products: `npm run seed`. The admin password is shown once.
4. Start the API: `npm run dev`

The API runs at `http://localhost:5000/api`. Open `http://localhost:5000/api/health` to check the database connection.

To try it without a database, run `npm run dev:memory`. Its data is lost when it stops.

**Atlas refuses the connection?** Add your IP address in Atlas under Security > Network Access.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start and restart on code changes |
| `npm start` | Start for deployment |
| `npm run dev:memory` | Start with sample data and a temporary database |
| `npm run seed` | Create the admin, plus sample data outside production |
| `npm run seed:catalogue` | Add 24 demo shops and a catalogue of current products with HD photos, specifications, options, stock, ratings and reviews. `-- --replace` first deletes every product, brand and category; `-- --remove` takes the demo catalogue out. Refuses to run on a live shop, because the shops and reviews are invented and the photos belong to others |
| `npm test` | Run the tests on a temporary database |
| `npm run docs` | Rebuild the PDF and the endpoint list below (needs Chrome or Edge) |

## Environment variables

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development` or `production` |
| `PORT` | API port, default 5000 |
| `MONGODB_URI` | Database address, including the database name |
| `CORS_ORIGINS` | Frontend addresses allowed to call the API, separated by commas |
| `FRONTEND_URL` | Used for links in emails |
| `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET` | Different random values, at least 32 characters each |
| `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_DAYS` | Session lengths, default 15 minutes and 7 days |
| `COOKIE_SAMESITE` | `lax`, or `none` when the frontend is on another domain (needs HTTPS) |
| `TRUST_PROXY` | Number of proxies in front of the API |
| `PAYMENT_PROVIDER` | `mock` (development only) or `none` (cash on delivery only) |
| `SMTP_*`, `MAIL_FROM` | Email account. Without it, development emails print in the console |
| `UPLOAD_DIR` | Folder for uploaded images, default `uploads/`. Use a permanent disk when deployed |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Admin created by `npm run seed` |

Never commit `.env`.

## Authentication

Register or log in to get an `accessToken`, then send it with each request:

```
Authorization: Bearer <accessToken>
```

The token lasts 15 minutes. `POST /api/auth/refresh` returns a new one using the HttpOnly cookie set at login, so browser calls to `/api/auth` need credentials enabled (`withCredentials: true` or `credentials: "include"`).

### Roles and permissions

`config/rbac.js` is the single source: it lists every permission and the roles that hold it. Endpoints ask for a permission with `allow('orders.process')`, and sign-in returns the person's `permissions` so the website shows only what they can use.

| Role | For |
|---|---|
| `super_admin` | Everything, including administrators, store settings and the audit log |
| `admin` | Runs the store and manages everyone except administrators |
| `seller` | Their own products, stock and sales. Given when an application is approved |
| `user` | Every new account: browse, wishlist, cart |
| `buyer` | Places orders. Added automatically at the first checkout |
| `delivery` | The shipments assigned to them |
| `product_manager`, `order_manager`, `inventory_staff`, `finance_staff`, `customer_support`, `fulfilment_staff`, `marketing` | One area of the admin site each |

- `npm run seed:users` adds a sample account for admin, seller, user, buyer and delivery, and prints their password. It refuses to run in production.
- `npm run migrate:roles` moves a database from the old `customer` role to these. Safe to run again.

## Responses

```json
{ "success": true, "data": {}, "pagination": { "page": 1, "limit": 20, "total": 57, "pages": 3 } }
```

```json
{ "success": false, "error": { "code": "INSUFFICIENT_STOCK", "message": "Only 2 left in stock" } }
```

Only lists include `pagination`. Common statuses: 400 invalid input, 401 not signed in, 403 not permitted, 404 not found, 409 conflict, 429 too many requests.

## Example: buying a product

1. Log in: `POST /api/auth/login`

   ```json
   { "email": "you@example.com", "password": "YourPassword1" }
   ```

2. Add to cart: `POST /api/cart/items`. Include `variant` if the product has options.

   ```json
   { "product": "<productId>", "quantity": 1 }
   ```

3. Get delivery options and the total: `POST /api/checkout/validate`

   ```json
   {
     "address": {
       "recipientName": "Asha", "phone": "+91 9876543210", "line1": "1 MG Road",
       "city": "Pune", "state": "Maharashtra", "postalCode": "411001", "country": "IN"
     }
   }
   ```

4. Place the order: `POST /api/orders` with an `Idempotency-Key` header holding a new UUID. Reuse the same key when retrying. Send either `address` or the `addressId` of a saved address.

   ```json
   { "addressId": "<addressId>", "shippingMethodId": "<id from step 3>", "paymentMethod": "cod" }
   ```

5. For `"paymentMethod": "online"`, call `POST /api/payments/initiate` with `{ "orderId": "<orderId>" }`. In development, finish with `POST /api/payments/<paymentId>/simulate` and `{ "outcome": "success" }`.

## Endpoints

In the Fields column, `*` means required and `?` means a URL query parameter. Lists also accept `page` and `limit` (maximum 100). "Signed in" means any user, and customers only reach their own records.

`GET /api/health` is also public and reports the database connection. `POST /api/uploads` takes form data with up to 5 JPG, PNG or WebP files in a field named `images`.

<!-- endpoints:start -->

### Authentication

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| POST | `/api/auth/register` | Register | Public | `firstName`*, `lastName`, `phone`, `email`*, `password`*, `marketingOptIn` |
| POST | `/api/auth/login` | Login | Public | `email`*, `password`* |
| POST | `/api/auth/refresh` | Refresh | Public |  |
| POST | `/api/auth/logout` | Logout | Signed in |  |
| POST | `/api/auth/logout-all` | Logout all devices | Signed in |  |
| POST | `/api/auth/verify-email` | Verify email | Public | `token`* |
| POST | `/api/auth/resend-verification` | Resend verification | Signed in |  |
| POST | `/api/auth/forgot-password` | Forgot password | Public | `email`* |
| POST | `/api/auth/reset-password` | Reset password | Public | `token`*, `password`* |
| POST | `/api/auth/change-password` | Change password | Signed in | `currentPassword`*, `newPassword`* |

### Account, notifications and uploads

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| GET | `/api/users/me` | Get my profile | Signed in |  |
| PATCH | `/api/users/me` | Update my profile | Signed in | `firstName`, `lastName`, `phone`, `avatarUrl`, `marketingOptIn` |
| GET | `/api/users/me/dashboard` | Get my dashboard | Signed in |  |
| POST | `/api/users/me/recently-viewed` | Record viewed product | Signed in | `product`* |
| GET | `/api/users/me/addresses` | List my addresses | Signed in |  |
| POST | `/api/users/me/addresses` | Add my address | Signed in | `label`, `recipientName`*, `phone`*, `alternatePhone`, `line1`*, `line2`, `landmark`, `city`*, `state`*, `postalCode`*, `country`*, `deliveryInstructions`, `isDefault` |
| PATCH | `/api/addresses/:id` | Update my address | Signed in | `label`, `recipientName`, `phone`, `alternatePhone`, `line1`, `line2`, `landmark`, `city`, `state`, `postalCode`, `country`, `deliveryInstructions`, `isDefault` |
| DELETE | `/api/addresses/:id` | Delete my address | Signed in |  |
| GET | `/api/notifications` | List my notifications | Signed in |  |
| POST | `/api/notifications/read` | Mark my notifications read | Signed in |  |
| POST | `/api/uploads` | Upload images | Signed in |  |

### Support and reviews

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| POST | `/api/support/tickets` | Create ticket | Signed in | `subject`*, `message`*, `order`, `attachments`, `category` |
| GET | `/api/support/tickets` | List tickets | Signed in | ?`status`, ?`assignedTo`, ?`priority` |
| GET | `/api/support/tickets/:id` | Get ticket | Signed in |  |
| POST | `/api/support/tickets/:id/messages` | Reply to ticket | Signed in | `message`*, `attachments`, `isInternal` |
| PATCH | `/api/support/tickets/:id` | Update ticket | Super admin, Admin, Customer support | `status`, `assignedTo`, `priority` |
| GET | `/api/products/:id/reviews` | List product reviews | Public | ?`sort` |
| POST | `/api/products/:id/reviews` | Submit review | Signed in | `rating`*, `title`, `comment`, `images` |
| POST | `/api/reviews/:id/report` | Report review | Signed in |  |
| GET | `/api/admin/reviews` | List reviews for moderation | Super admin, Admin, Customer support | ?`status`, ?`reported` |
| PATCH | `/api/admin/reviews/:id` | Moderate review | Super admin, Admin, Customer support | `status`*, `note` |

### Administration and reports

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| GET | `/api/admin/sellers` | List sellers | Super admin, Admin | ?`status` |
| PATCH | `/api/admin/sellers/:id/decision` | Decide seller | Super admin, Admin | `decision`*, `note` |
| GET | `/api/admin/roles` | List roles | Super admin, Admin |  |
| GET | `/api/admin/users` | List users | Super admin, Admin | ?`role`, ?`accountStatus`, ?`q` |
| POST | `/api/admin/users` | Create staff account | Super admin, Admin | `firstName`*, `lastName`, `phone`, `email`*, `password`*, `roles`*, `employeeId`, `department` |
| PATCH | `/api/admin/users/:id` | Update user | Super admin, Admin | `roles`, `accountStatus`, `customerGroup`, `employeeId`, `department` |
| GET | `/api/admin/settings` | Get settings | Super admin |  |
| PATCH | `/api/admin/settings` | Update settings | Super admin | `storeName`, `supportEmail`, `supportPhone`, `taxRegistrationNumber`, `currency`, `timezone`, `pricesIncludeTax`, `codEnabled`, `codMaxOrderValue`, `maxQuantityPerItem`, `reservationMinutes`, `returnWindowDays`, `customerCancellableStatuses`, `requireVerifiedEmailToOrder`, `autoApproveReviews` |
| GET | `/api/admin/audit-logs` | List audit logs | Super admin | ?`action`, ?`resourceType`, ?`resourceId`, ?`actor`, ?`from`, ?`to` |
| GET | `/api/admin/banners` | List banners | Super admin, Admin, Marketing |  |
| POST | `/api/admin/banners` | Create banner | Super admin, Admin, Marketing | `title`*, `subtitle`, `imageUrl`*, `mobileImageUrl`, `linkUrl`, `position`, `sortOrder`, `startsAt`, `endsAt`, `isActive` |
| PATCH | `/api/admin/banners/:id` | Update banner | Super admin, Admin, Marketing | `title`, `subtitle`, `imageUrl`, `mobileImageUrl`, `linkUrl`, `position`, `sortOrder`, `startsAt`, `endsAt`, `isActive` |
| GET | `/api/admin/coupons` | List coupons | Super admin, Admin, Marketing |  |
| POST | `/api/admin/coupons` | Create coupon | Super admin, Admin, Marketing | `code`*, `description`, `discountType`*, `discountValue`*, `startsAt`*, `endsAt`*, `products`, `categories`, `customerGroups`, `isActive`, `minOrderValue`, `maxDiscount`, `usageLimit`, `perUserLimit`, `combinableWithPromotions` |
| PATCH | `/api/admin/coupons/:id` | Update coupon | Super admin, Admin, Marketing | `code`, `description`, `discountType`, `discountValue`, `startsAt`, `endsAt`, `products`, `categories`, `customerGroups`, `isActive`, `minOrderValue`, `maxDiscount`, `usageLimit`, `perUserLimit`, `combinableWithPromotions` |
| GET | `/api/admin/promotions` | List promotions | Super admin, Admin, Marketing |  |
| POST | `/api/admin/promotions` | Create promotion | Super admin, Admin, Marketing | `name`*, `description`, `discountType`*, `discountValue`*, `startsAt`*, `endsAt`*, `products`, `categories`, `customerGroups`, `isActive`, `bannerUrl` |
| PATCH | `/api/admin/promotions/:id` | Update promotion | Super admin, Admin, Marketing | `name`, `description`, `discountType`, `discountValue`, `startsAt`, `endsAt`, `products`, `categories`, `customerGroups`, `isActive`, `bannerUrl` |
| GET | `/api/admin/delivery-zones` | List delivery zones | Super admin, Admin, Order manager |  |
| POST | `/api/admin/delivery-zones` | Create delivery zone | Super admin, Admin, Order manager | `name`*, `country`*, `states`, `postalCodePrefixes`, `isActive` |
| PATCH | `/api/admin/delivery-zones/:id` | Update delivery zone | Super admin, Admin, Order manager | `name`, `country`, `states`, `postalCodePrefixes`, `isActive` |
| GET | `/api/admin/shipping-methods` | List shipping methods | Super admin, Admin, Order manager |  |
| POST | `/api/admin/shipping-methods` | Create shipping method | Super admin, Admin, Order manager | `name`*, `description`, `zones`*, `baseCharge`*, `chargePerKg`, `freeAbove`, `minDays`, `maxDays`, `codAvailable`, `isActive` |
| PATCH | `/api/admin/shipping-methods/:id` | Update shipping method | Super admin, Admin, Order manager | `name`, `description`, `zones`, `baseCharge`, `chargePerKg`, `freeAbove`, `minDays`, `maxDays`, `codAvailable`, `isActive` |
| GET | `/api/admin/dashboard` | Get dashboard summary | Super admin, Admin, Order manager, Finance staff |  |
| GET | `/api/admin/reports/sales` | Get sales report | Super admin, Admin, Finance staff | ?`from`, ?`to`, ?`product`, ?`category`, ?`status`, ?`format` |
| GET | `/api/admin/reports/orders` | Get order report | Super admin, Admin, Order manager, Finance staff | ?`from`, ?`to`, ?`product`, ?`category`, ?`status`, ?`format` |
| GET | `/api/admin/reports/payments` | Get payment report | Super admin, Admin, Finance staff | ?`from`, ?`to`, ?`product`, ?`category`, ?`status`, ?`format` |
| GET | `/api/admin/reports/returns` | Get return report | Super admin, Admin, Finance staff, Customer support | ?`from`, ?`to`, ?`product`, ?`category`, ?`status`, ?`format` |
| GET | `/api/admin/reports/inventory` | Get inventory report | Super admin, Admin, Inventory staff | ?`from`, ?`to`, ?`product`, ?`category`, ?`status`, ?`format` |

### Catalogue and search

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| GET | `/api/home` | Get home page | Public |  |
| GET | `/api/promotions` | List current promotions | Public |  |
| GET | `/api/categories` | List categories | Public |  |
| POST | `/api/categories` | Create category | Super admin, Admin, Product manager | `name`*, `slug`, `description`, `parent`, `imageUrl`, `sortOrder`, `status`, `metaTitle`, `metaDescription` |
| PATCH | `/api/categories/:id` | Update category | Super admin, Admin, Product manager | `name`, `slug`, `description`, `parent`, `imageUrl`, `sortOrder`, `status`, `metaTitle`, `metaDescription` |
| GET | `/api/brands` | List brands | Public |  |
| POST | `/api/brands` | Create brand | Super admin, Admin, Product manager | `name`*, `slug`, `description`, `logoUrl`, `websiteUrl`, `status` |
| PATCH | `/api/brands/:id` | Update brand | Super admin, Admin, Product manager | `name`, `slug`, `description`, `logoUrl`, `websiteUrl`, `status` |
| GET | `/api/products` | List products | Public | ?`q`, ?`category`, ?`brand`, ?`minPrice`, ?`maxPrice`, ?`minRating`, ?`inStock`, ?`featured`, ?`seller`, ?`attributes`, ?`status`, ?`sort` |
| GET | `/api/products/search` | List products | Public | ?`q`, ?`category`, ?`brand`, ?`minPrice`, ?`maxPrice`, ?`minRating`, ?`inStock`, ?`featured`, ?`seller`, ?`attributes`, ?`status`, ?`sort` |
| GET | `/api/products/:idOrSlug` | Get product | Public |  |
| POST | `/api/products` | Create product | Super admin, Admin, Seller, Product manager | `name`*, `slug`, `sku`*, `shortDescription`, `description`, `category`*, `brand`, `images`, `attributes`, `keywords`, `price`*, `compareAtPrice`, `costPrice`, `taxRate`, `hsnCode`, `weightGrams`, `dimensionsCm`, `warranty`, `isReturnable`, `returnWindowDays`, `isFeatured`, `status`, `metaTitle`, `metaDescription` |
| PATCH | `/api/products/:id` | Update product | Super admin, Admin, Seller, Product manager | `name`, `slug`, `sku`, `shortDescription`, `description`, `category`, `brand`, `images`, `attributes`, `keywords`, `price`, `compareAtPrice`, `costPrice`, `taxRate`, `hsnCode`, `weightGrams`, `dimensionsCm`, `warranty`, `isReturnable`, `returnWindowDays`, `isFeatured`, `status`, `metaTitle`, `metaDescription` |
| DELETE | `/api/products/:id` | Deactivate product | Super admin, Admin, Seller, Product manager |  |
| POST | `/api/products/:id/variants` | Create variant | Super admin, Admin, Seller, Product manager | `sku`*, `attributes`*, `price`, `compareAtPrice`, `barcode`, `imageUrl`, `weightGrams`, `status` |
| PATCH | `/api/products/:id/variants/:variantId` | Update variant | Super admin, Admin, Seller, Product manager | `sku`, `attributes`, `price`, `compareAtPrice`, `barcode`, `imageUrl`, `weightGrams`, `status` |
| GET | `/api/shops/:id` | Get shop | Public |  |
| GET | `/api/seller/shop` | Get my shop | Signed in |  |
| POST | `/api/seller/shop` | Apply to sell | Signed in | `shopName`*, `description`, `phone`*, `city`*, `taxNumber` |
| PATCH | `/api/seller/shop` | Update my shop | Seller | `description`, `phone`, `city`, `taxNumber` |
| GET | `/api/seller/summary` | Get my summary | Seller |  |
| GET | `/api/seller/products` | List my products | Seller | ?`q`, ?`category`, ?`brand`, ?`minPrice`, ?`maxPrice`, ?`minRating`, ?`inStock`, ?`featured`, ?`seller`, ?`attributes`, ?`status`, ?`sort` |
| GET | `/api/seller/orders` | List my sales | Seller | ?`status` |

### Cart and wishlist

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| GET | `/api/cart` | Get cart | Signed in |  |
| DELETE | `/api/cart` | Clear cart | Signed in |  |
| POST | `/api/cart/items` | Add cart item | Signed in | `product`*, `variant`, `quantity`* |
| PATCH | `/api/cart/items/:id` | Update cart item | Signed in | `quantity`, `variant` |
| DELETE | `/api/cart/items/:id` | Remove cart item | Signed in |  |
| POST | `/api/cart/merge` | Merge guest cart | Signed in | `items`* |
| POST | `/api/cart/coupon` | Apply coupon to cart | Signed in | `code`* |
| DELETE | `/api/cart/coupon` | Remove coupon from cart | Signed in |  |
| POST | `/api/coupons/validate` | Validate coupon | Signed in | `code`* |
| GET | `/api/wishlist` | Get wishlist | Signed in |  |
| POST | `/api/wishlist/items` | Add wishlist item | Signed in | `product`*, `variant` |
| DELETE | `/api/wishlist/items/:id` | Remove wishlist item | Signed in |  |
| POST | `/api/wishlist/items/:id/move-to-cart` | Move wishlist item to cart | Signed in | `variant`, `quantity` |
| GET | `/api/stock-alerts` | List stock alerts | Signed in |  |
| POST | `/api/stock-alerts` | Create stock alert | Signed in | `product`*, `variant` |
| DELETE | `/api/stock-alerts/:id` | Remove stock alert | Signed in |  |

### Checkout and orders

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| POST | `/api/checkout/validate` | Validate checkout | Signed in | `addressId`, `address`, `shippingMethodId` |
| POST | `/api/orders` | Place order | Signed in | `addressId`, `address`, `shippingMethodId`*, `paymentMethod`*, `expectedTotal`, `customerNote`, `isGift`, `giftMessage` |
| GET | `/api/orders` | List orders | Signed in | ?`status`, ?`paymentStatus`, ?`q`, ?`from`, ?`to` |
| GET | `/api/orders/:id` | Get order | Signed in |  |
| GET | `/api/orders/:id/invoice` | Get invoice | Signed in |  |
| POST | `/api/orders/:id/buy-again` | Buy again | Signed in |  |
| POST | `/api/orders/:id/cancel` | Cancel my order | Signed in | `reason`* |
| PATCH | `/api/orders/:id/status` | Update order status | Super admin, Admin, Order manager, Fulfilment staff | `status`*, `note` |

### Payments and refunds

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| POST | `/api/payments/initiate` | Initiate payment | Signed in | `orderId`* |
| POST | `/api/payments/webhook` | Receive payment webhook | Public |  |
| POST | `/api/payments/:id/simulate` | Simulate payment | Signed in | `outcome`* |
| GET | `/api/payments` | List payments | Signed in | ?`status`, ?`method`, ?`from`, ?`to` |
| GET | `/api/payments/:id` | Get payment | Signed in |  |
| POST | `/api/refunds` | Create refund | Super admin, Admin, Finance staff | `paymentId`*, `amount`*, `reason`*, `returnRequest` |
| GET | `/api/refunds` | List refunds | Super admin, Admin, Finance staff | ?`status`, ?`from`, ?`to` |
| PATCH | `/api/refunds/:id/decision` | Decide refund | Super admin, Admin, Finance staff | `decision`*, `note`, `reference` |

### Inventory, shipping and returns

| Method | Path | Purpose | Access | Fields |
|---|---|---|---|---|
| GET | `/api/inventory` | List inventory | Super admin, Admin, Seller, Inventory staff | ?`product`, ?`lowStock` |
| PATCH | `/api/inventory/:id` | Update inventory settings | Super admin, Admin, Seller, Inventory staff | `lowStockThreshold`, `warehouseLocation` |
| GET | `/api/stock-movements` | List stock movements | Super admin, Admin, Seller, Inventory staff | ?`product`, ?`type`, ?`from`, ?`to` |
| POST | `/api/stock-movements` | Record stock movement | Super admin, Admin, Seller, Inventory staff | `product`*, `variant`, `type`*, `quantity`*, `reason`*, `supplier`, `unitCost`, `referenceId` |
| GET | `/api/shipping/options` | Get shipping options | Public | ?`country`*, ?`state`*, ?`postalCode`* |
| GET | `/api/shipments` | List shipments | Super admin, Admin, Order manager, Fulfilment staff | ?`status`, ?`q` |
| POST | `/api/shipments` | Create shipment | Super admin, Admin, Order manager, Fulfilment staff | `orderId`*, `courier`*, `trackingNumber`, `trackingUrl`, `packageCount`, `weightGrams`, `estimatedDeliveryAt`, `deliveryPartner` |
| PATCH | `/api/shipments/:id` | Update shipment | Super admin, Admin, Order manager, Fulfilment staff | `courier`, `trackingNumber`, `trackingUrl`, `estimatedDeliveryAt` |
| PATCH | `/api/shipments/:id/status` | Update shipment status | Super admin, Admin, Order manager, Fulfilment staff | `status`*, `location`, `note` |
| GET | `/api/delivery-partners` | List delivery partners | Super admin, Admin, Order manager, Fulfilment staff |  |
| PATCH | `/api/shipments/:id/assign` | Assign shipment | Super admin, Admin, Order manager, Fulfilment staff | `deliveryPartner`* |
| GET | `/api/deliveries` | List my deliveries | Delivery partner | ?`view` |
| PATCH | `/api/deliveries/:id/status` | Update my delivery | Delivery partner | `status`*, `location`, `note` |
| POST | `/api/returns` | Request return | Signed in | `orderId`*, `type`*, `description`, `images`, `items`* |
| GET | `/api/returns` | List returns | Signed in | ?`status`, ?`order` |
| GET | `/api/returns/:id` | Get return | Signed in |  |
| POST | `/api/returns/:id/information` | Send return information | Signed in | `description`*, `images` |
| PATCH | `/api/returns/:id/decision` | Decide return | Super admin, Admin, Customer support | `decision`*, `note` |
| PATCH | `/api/returns/:id/received` | Mark return received | Super admin, Admin, Inventory staff, Customer support | `note` |
| PATCH | `/api/returns/:id/inspection` | Inspect return | Super admin, Admin, Inventory staff | `items`*, `note` |
| PATCH | `/api/returns/:id/replacement` | Complete replacement | Super admin, Admin, Order manager, Fulfilment staff | `courier`*, `trackingNumber`*, `note` |

<!-- endpoints:end -->

## Project structure

| Folder | Contents |
|---|---|
| `config/` | Environment, database, roles and status rules |
| `models/` | Database collections |
| `routes/` | Endpoints and their access rules |
| `validators/` | Checks on incoming data |
| `controllers/` | Request handling |
| `services/` | Business rules: pricing, stock, orders, payments, returns |
| `middleware/` | Authentication, roles, validation, errors, rate limits, uploads |
| `scripts/` | Sample data, temporary database, documentation |
| `tests/` | Automated tests |

All database fields, status rules and open decisions are in [docs/Backend_Additional_Details.pdf](docs/Backend_Additional_Details.pdf).

## Before going live

See [DEPLOYMENT.md](DEPLOYMENT.md) for the steps on Render, Vercel and MongoDB Atlas.

- Connect a real payment gateway in `services/paymentProvider.js`. The simulator is refused in production.
- Add an SMTP email account.
- Set up HTTPS, database backups and monitoring.
- SMS, courier integration and guest checkout are not included. Invoices use the order number and are not checked against any tax law.
