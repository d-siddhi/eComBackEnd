/**
 * Role-based access control, in one place.
 * A role is a named set of permissions. Endpoints ask for a permission, never for a role, and the
 * website receives the signed-in person's permissions, so menus and buttons follow this file too.
 */
const ROLES = {
  SUPER_ADMIN: 'super_admin',
  ADMIN: 'admin',
  SELLER: 'seller',
  USER: 'user',
  BUYER: 'buyer',
  DELIVERY: 'delivery',
  PRODUCT: 'product_manager',
  ORDER: 'order_manager',
  INVENTORY: 'inventory_staff',
  FINANCE: 'finance_staff',
  SUPPORT: 'customer_support',
  FULFILMENT: 'fulfilment_staff',
  MARKETING: 'marketing',
};
const R = ROLES;

const ROLE_INFO = {
  [R.SUPER_ADMIN]: { label: 'Super admin', description: 'Full control, including administrators, store settings and the audit log' },
  [R.ADMIN]: { label: 'Admin', description: 'Runs the store day to day and manages everyone except administrators' },
  [R.SELLER]: { label: 'Seller', description: 'Sells their own products. Given when a seller application is approved' },
  [R.USER]: { label: 'User', description: 'Every new account. Browses, saves a wishlist and fills a cart' },
  [R.BUYER]: { label: 'Buyer', description: 'Places orders. Given automatically at the first checkout' },
  [R.DELIVERY]: { label: 'Delivery partner', description: 'Delivers the shipments assigned to them' },
  [R.PRODUCT]: { label: 'Product manager', description: 'Products, categories and brands' },
  [R.ORDER]: { label: 'Order manager', description: 'Orders, shipments and delivery options' },
  [R.INVENTORY]: { label: 'Inventory staff', description: 'Stock and return inspections' },
  [R.FINANCE]: { label: 'Finance staff', description: 'Payments, refunds and sales reports' },
  [R.SUPPORT]: { label: 'Customer support', description: 'Tickets, reviews and return decisions' },
  [R.FULFILMENT]: { label: 'Fulfilment staff', description: 'Packs and ships orders' },
  [R.MARKETING]: { label: 'Marketing', description: 'Coupons, promotions and banners' },
};
const CUSTOMER_ROLES = [R.USER, R.BUYER, R.SELLER];
/** Only a super admin may give, change or remove these. */
const ADMINISTRATOR_ROLES = [R.SUPER_ADMIN, R.ADMIN];
/** Work inside the admin area. */
const STAFF_ROLES = [R.SUPER_ADMIN, R.ADMIN, R.PRODUCT, R.ORDER, R.INVENTORY, R.FINANCE, R.SUPPORT, R.FULFILMENT, R.MARKETING];
/** Accounts an administrator creates; everyone else registers. */
const CREATABLE_ROLES = [...STAFF_ROLES, R.DELIVERY];

const superAdmins = [R.SUPER_ADMIN];
/** The named roles plus both administrators. */
const staff = (...roles) => [R.SUPER_ADMIN, R.ADMIN, ...roles];

// permission: [group, description, roles]
const RULES = {
  'orders.place': ['Shopping', 'Place orders', [R.BUYER]],
  'products.own': ['Selling', 'Manage their own products and stock', [R.SELLER]],
  'sales.own': ['Selling', 'See orders for their own products', [R.SELLER]],
  'deliveries.own': ['Delivering', 'See and update deliveries assigned to them', [R.DELIVERY]],

  'admin.access': ['Store', 'Open the admin area', STAFF_ROLES],
  'dashboard.view': ['Store', 'See the store overview', staff(R.ORDER, R.FINANCE)],
  'orders.view': ['Sales', 'See every order', staff(R.ORDER, R.FULFILMENT, R.FINANCE, R.SUPPORT)],
  'orders.process': ['Sales', 'Confirm, pack and cancel orders', staff(R.ORDER, R.FULFILMENT)],
  'shipments.manage': ['Sales', 'Create shipments and assign delivery partners', staff(R.ORDER, R.FULFILMENT)],
  'payments.manage': ['Sales', 'See payments and approve refunds', staff(R.FINANCE)],
  'returns.view': ['Sales', 'See every return', staff(R.SUPPORT, R.ORDER, R.INVENTORY, R.FINANCE)],
  'returns.decide': ['Sales', 'Approve or reject returns', staff(R.SUPPORT)],
  'returns.receive': ['Sales', 'Mark returned items as received', staff(R.SUPPORT, R.INVENTORY)],
  'returns.inspect': ['Sales', 'Inspect returned items', staff(R.INVENTORY)],
  'returns.replace': ['Sales', 'Send replacements', staff(R.ORDER, R.FULFILMENT)],
  'products.view': ['Catalogue', 'See every product, including drafts', staff(R.PRODUCT, R.INVENTORY)],
  'products.manage': ['Catalogue', 'Change every product', staff(R.PRODUCT)],
  'catalogue.manage': ['Catalogue', 'Change categories and brands', staff(R.PRODUCT)],
  'inventory.manage': ['Catalogue', 'Manage all stock', staff(R.INVENTORY)],
  'marketing.manage': ['Marketing', 'Manage coupons, promotions and banners', staff(R.MARKETING)],
  'support.manage': ['People', 'Answer tickets and moderate reviews', staff(R.SUPPORT)],
  'sellers.manage': ['People', 'Approve and suspend sellers', staff()],
  'users.manage': ['People', 'Manage users, staff and their roles', staff()],
  'admins.manage': ['People', 'Manage administrators', superAdmins],
  'reports.sales': ['Reports', 'Sales report', staff(R.FINANCE)],
  'reports.orders': ['Reports', 'Orders report', staff(R.ORDER, R.FINANCE)],
  'reports.payments': ['Reports', 'Payments report', staff(R.FINANCE)],
  'reports.returns': ['Reports', 'Returns report', staff(R.FINANCE, R.SUPPORT)],
  'reports.inventory': ['Reports', 'Inventory report', staff(R.INVENTORY)],
  'delivery.manage': ['Store', 'Manage delivery zones and methods', staff(R.ORDER)],
  'settings.manage': ['Store', 'Change store settings', superAdmins],
  'audit.view': ['Store', 'See the audit log', superAdmins],
};

const PERMISSIONS = Object.fromEntries(Object.entries(RULES).map(([key, [group, label, roles]]) => [key, { group, label, roles }]));

/** A misspelt permission stops the server from starting instead of silently locking everyone out. */
function rolesWith(...permissions) {
  for (const p of permissions) if (!PERMISSIONS[p]) throw new Error(`Unknown permission "${p}"`);
  return Object.values(ROLES).filter((role) => permissions.some((p) => PERMISSIONS[p].roles.includes(role)));
}
const permissionsOf = (roles = []) => Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].roles.some((r) => roles.includes(r)));
/** True if the user holds at least one of the permissions. */
const can = (user, ...permissions) => !!user && rolesWith(...permissions).some((r) => user.roles.includes(r));

module.exports = { ROLES, ROLE_INFO, CUSTOMER_ROLES, ADMINISTRATOR_ROLES, STAFF_ROLES, CREATABLE_ROLES, PERMISSIONS, rolesWith, permissionsOf, can };
