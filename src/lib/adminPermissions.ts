// Shared permission catalog. Only the root owner can delegate access.
export const ADMIN_PERMISSIONS = [
  { id: 'orders', label: 'Orders', group: 'Sections' },
  { id: 'drafts', label: 'Drafts', group: 'Sections' },
  { id: 'products', label: 'Products', group: 'Sections' },
  { id: 'product_feed', label: 'Product Feed', group: 'Sections' },
  { id: 'storehouse_catalog', label: 'Storehouse Catalog', group: 'Sections' },
  { id: 'collections', label: 'Collections', group: 'Sections' },
  { id: 'categories', label: 'Categories', group: 'Sections' },
  { id: 'inventory', label: 'Inventory', group: 'Sections' },
  { id: 'reservations', label: 'Reservations', group: 'Sections' },
  { id: 'customers', label: 'Customers', group: 'Sections' },
  { id: 'customer_groups', label: 'Customer Groups', group: 'Sections' },
  { id: 'promotions', label: 'Promotions', group: 'Sections' },
  { id: 'campaigns', label: 'Campaigns', group: 'Sections' },
  { id: 'price_lists', label: 'Price Lists', group: 'Sections' },
  { id: 'product_update', label: 'Product Update', group: 'Sections' },
  { id: 'store_categories', label: 'Store Categories', group: 'Sections' },
  { id: 'todo', label: 'To-do', group: 'Sections' },
  { id: 'confirm_order_by_seller', label: 'Confirm Order by Seller', group: 'Sections' },
  { id: 'store_exposure', label: 'Store Visitors & Exposure', group: 'Sections' },
  { id: 'manual_payment', label: 'Manual Payment', group: 'Sections' },
  { id: 'seller_recovery', label: 'Seller Account Recovery', group: 'Sections' },
  { id: 'update_amount', label: 'Update Amount', group: 'Sections' },
  { id: 'suspend_account', label: 'Suspend Account', group: 'Sections' },
  { id: 'audit_log', label: 'Audit log', group: 'Sections' },
  { id: 'consign', label: 'Consign', group: 'Sections' },
  { id: 'consign_product_queries', label: 'Product Queries', group: 'Sections' },
  { id: 'owners', label: 'Owners', group: 'Sections' },
  { id: 'support', label: 'Support', group: 'Sections' },
  { id: 'recharges', label: 'Recharges', group: 'Sections' },
  { id: 'withdrawals', label: 'Withdrawals', group: 'Sections' },
  { id: 'invites', label: 'Invites', group: 'Sections' },
  { id: 'verification', label: 'Verification', group: 'Sections' },
  { id: 'reviews', label: 'Reviews', group: 'Sections' },
  { id: 'disputes', label: 'Disputes', group: 'Sections' },
  { id: 'handover', label: 'Handover', group: 'Sections' },
  { id: 'analytics', label: 'Analytics', group: 'Sections' },
  { id: 'shortcuts', label: 'Shortcuts', group: 'Sections' },
  { id: 'live', label: 'Live', group: 'Sections' },
  { id: 'payouts', label: 'Payouts', group: 'Sections' },
  { id: 'site_settings', label: 'Website Settings', group: 'Sections' },
  { id: 'wallet_ledger', label: 'Ledger', group: 'Sections' },
  { id: 'receiving_address', label: 'Receiving', group: 'Sections' },
  { id: 'restock', label: 'Restock', group: 'Sections' },
  { id: 'refund_governance', label: 'Refunds', group: 'Sections' },
  { id: 'logins', label: 'Logins', group: 'Sections' },
  { id: 'product_review', label: 'Seller Product Review', group: 'Sections' },
  { id: 'retail_listings', label: 'Retail Listings', group: 'Sections' },
  { id: 'storefront_orders', label: 'Store Orders', group: 'Sections' },
  { id: 'videos', label: 'Videos', group: 'Sections' },
  { id: 'commission_ledger', label: 'Commission Ledger', group: 'Sections' },
  { id: 'admin_withdrawals', label: 'Withdrawal Management', group: 'Sections' },
  { id: 'settings:store', label: 'Store', group: 'Settings' },
  { id: 'settings:users', label: 'Users', group: 'Settings' },
  { id: 'settings:regions', label: 'Regions', group: 'Settings' },
  { id: 'settings:tax_regions', label: 'Tax Regions', group: 'Settings' },
  { id: 'settings:return_reasons', label: 'Return Reasons', group: 'Settings' },
  { id: 'settings:refund_reasons', label: 'Refund Reasons', group: 'Settings' },
  { id: 'settings:sales_channels', label: 'Sales Channels', group: 'Settings' },
  { id: 'settings:product_types', label: 'Product Types', group: 'Settings' },
  { id: 'settings:product_tags', label: 'Product Tags', group: 'Settings' },
  { id: 'settings:locations_shipping', label: 'Locations & Shipping', group: 'Settings' },
  { id: 'settings:publishable_api_keys', label: 'Publishable API Keys', group: 'Settings' },
  { id: 'settings:secret_api_keys', label: 'Secret API Keys', group: 'Settings' },
  { id: 'settings:workflows', label: 'Workflows', group: 'Settings' },
 ] as const;
export type AdminPermission = typeof ADMIN_PERMISSIONS[number]['id'];
export type AdminAccess = { isRoot: boolean; permissions?: readonly string[] };
const validPermissions = new Set<string>(ADMIN_PERMISSIONS.map(item => item.id));

export function validateAdminPermissions(value: unknown): AdminPermission[] {
  if (!Array.isArray(value) || value.length > ADMIN_PERMISSIONS.length ||
      value.some(key => typeof key !== 'string' || !validPermissions.has(key))) {
    throw new Error('Choose valid sections from the permissions list.');
  }
  return [...new Set(value)] as AdminPermission[];
}

export function canAccessAdminSection(account: AdminAccess | null | undefined, section: string): boolean {
  if (!account) return false;
  if (account.isRoot) return true;
  if (section === 'accounts' || section === 'admin_access') return false;
  if (section === 'admin_settings') return Boolean(account.permissions?.some(key => key.startsWith('settings:')));
  return validPermissions.has(section) && Boolean(account.permissions?.includes(section));
}

/** Server-side allowlist. Unmapped admin capabilities are owner-only by default.
 * Read dependencies do not grant write access to their source section.
 */
export function canAccessAdminRequest(account: AdminAccess, request: Pick<Request, 'url' | 'method'>): boolean {
  if (account.isRoot) return true;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const read = request.method === 'GET' || request.method === 'HEAD';
  const any = (...keys: string[]) => keys.some(key => canAccessAdminSection(account, key));
  if (path === '/api/admin/auth/session' || path === '/api/portal/badge-reads') return true;
  // Account PATCH checks the action and root ownership in the handler.
  if (path === '/api/admin/accounts') return request.method === 'PATCH';
  if (path === '/api/admin/audit-log') return read ? any('audit_log') : request.method === 'POST';
  if (path === '/api/admin/store-settings') return any('settings:store');
  if (path === '/api/admin/owners') return read
    ? (any('owners','wallet_ledger','logins','analytics','commission_ledger') || (['summary','merchants'].includes(url.searchParams.get('view') || '') && any('consign','consign_product_queries','update_amount','withdrawals','admin_withdrawals','product_review','restock','payouts','receiving_address')))
    : any('owners');
  if (path === '/api/consign/orders') return read
    ? any('consign','consign_product_queries','confirm_order_by_seller','wallet_ledger','commission_ledger','analytics','orders','handover','payouts')
    : any('consign','confirm_order_by_seller');
  if (path === '/api/seller/products') return read
    ? any('consign','consign_product_queries','product_review','restock','owners') : any('product_review','restock');
  if (path === '/api/recharges') return read ? any('recharges','wallet_ledger','payouts','receiving_address') : any('recharges');
  if (path === '/api/consign/refunds') return read ? any('refund_governance','consign','wallet_ledger','disputes') : any('refund_governance','consign','disputes');
  if (path === '/api/consign/disputes') return read ? any('disputes','consign','orders','refund_governance') : any('disputes','consign');
  if (path === '/api/kyc') return any('verification','owners');
  if (path === '/api/retail-listings') return read ? any('retail_listings','product_update') : any('retail_listings');
  if (path === '/api/support' || path === '/api/support/stream') return any('support');
  if (path === '/api/admin/withdrawals') return any('withdrawals','admin_withdrawals');
  if (path === '/api/admin/wallet-adjustments') return any('withdrawals','admin_withdrawals','commission_ledger','update_amount','owners');
  if (path === '/api/admin/payment-changes') return any('todo','recharges','withdrawals','admin_withdrawals','update_amount','manual_payment','wallet_ledger');
  if (path === '/api/admin/todo-counts') return any('todo');
  if (path === '/api/consign/catalog') return any('consign');
  if (path === '/api/seller/notifications') return any('owners');
  const routes: Record<string, string> = {
    '/api/admin/update-amount': 'update_amount',
    '/api/admin/manual-payment': 'manual_payment',
    '/api/admin/seller-recovery': 'seller_recovery',
    '/api/admin/suspend-account': 'suspend_account',
    '/api/admin/store-exposure': 'store_exposure',
    '/api/admin/handover': 'handover',
    '/api/admin/storehouse/import': 'storehouse_catalog',
    '/api/admin/product-feed': 'product_feed',
    '/api/admin/product-feed/categories': 'product_feed',
    '/api/admin/product-feed/pdf-worker': 'product_feed',
    '/api/admin/product-updates': 'product_update',
    '/api/admin/product-updates/image': 'product_update',
    '/api/consign/product-queries': 'consign_product_queries',
    '/api/kyc': 'verification',
    '/api/invites': 'invites',
    '/api/receiving-addresses': 'receiving_address',
    '/api/store-categories': 'store_categories',
    '/api/storefront-promotions': 'promotions',
    '/api/storefront-orders': 'storefront_orders',
    '/api/product-reviews': 'reviews',
    '/api/retail-listings': 'retail_listings',
    '/api/website-info': 'site_settings',
    '/api/admin/website-info/assets': 'site_settings',
  };
  return Object.hasOwn(routes, path) && any(routes[path]);
}
