'use client';

import { canAccessAdminSection, type AdminAccess } from '@/lib/adminPermissions';
import { useSectionBadge } from '@/hooks/useSectionBadge';
import { portalRead } from '@/lib/portalRead';
import React, { useState, useEffect, useRef } from 'react';
import { createPortalView, PanelLoading, PortalPanel } from '@/components/common/PortalPanel';
import { useRouter } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import { AdminSidebar, AdminTab, SettingsSubTab } from '@/components/admin/AdminSidebar';
import { watchAdminPaymentChanges } from '@/lib/adminPaymentChanges';
import { AdminHeader } from '@/components/admin/AdminHeader';
import type { SellerConfirmedOrder } from '@/components/admin/AdminConfirmSellerOrdersView';
import { fetchAdminConsignOrders } from '@/lib/adminConsignOrders';
import { EMPTY_ADMIN_TODO_COUNTS, fetchAdminTodoCounts, totalAdminTodoCount } from '@/lib/adminTodoCounts';
import type { AdminTodoCounts } from '@/lib/adminTodoCounts';
import { clearAdminSupportPreview } from '@/lib/adminSupportPreview';
import { installAdminAuditTracking, recordAdminActivity } from '@/lib/adminAuditClient';

function sameTodoCounts(left: AdminTodoCounts, right: AdminTodoCounts): boolean {
  return (Object.keys(left) as (keyof AdminTodoCounts)[]).every((key) => left[key] === right[key]);
}

function isSellerConfirmedOrder(order: SellerConfirmedOrder): boolean {
  const sellerStatus = String(order.sellerStatus || '').trim().toLowerCase().replace(/[ _-]+/g, ' ');
  const status = String(order.status || '').trim().toLowerCase();
  const pastConfirmation = /^(?:cancel+ed|refund|reject|exception|picked up|shipped|on the way|received|settled|delivered)/;
  if (pastConfirmation.test(status) || pastConfirmation.test(sellerStatus)) return false;
  if (sellerStatus === 'confirmed' || /^paid\b/.test(status)) return true;
  return Boolean(order.sellerPaidAt || order.paymentAdjustmentId);
}

function sellerConfirmationTime(order: SellerConfirmedOrder): number {
  return Date.parse(order.sellerPaidAt || order.updatedAt || order.createdAt || order.date || '') || 0;
}

function sameSellerConfirmations(left: SellerConfirmedOrder[], right: SellerConfirmedOrder[]): boolean {
  return left.length === right.length && left.every((order, index) =>
    JSON.stringify(order) === JSON.stringify(right[index])
  );
}

const AdminOrdersView = createPortalView(() => import('@/components/admin/AdminOrdersView').then((m) => m.AdminOrdersView));
const AdminDraftOrdersView = createPortalView(() => import('@/components/admin/AdminDraftOrdersView').then((m) => m.AdminDraftOrdersView));
const AdminProductsView = createPortalView(() => import('@/components/admin/AdminProductsView').then((m) => m.AdminProductsView));
const AdminProductFeedView = createPortalView(() => import('@/components/admin/AdminProductFeedView').then((m) => m.AdminProductFeedView));
const AdminStorehouseCatalogView = createPortalView(() => import('@/components/admin/AdminStorehouseCatalogView').then((m) => m.AdminStorehouseCatalogView));
const AdminCollectionsView = createPortalView(() => import('@/components/admin/AdminCollectionsView').then((m) => m.AdminCollectionsView));
const AdminCategoriesView = createPortalView(() => import('@/components/admin/AdminCategoriesView').then((m) => m.AdminCategoriesView));
const AdminInventoryView = createPortalView(() => import('@/components/admin/AdminInventoryView').then((m) => m.AdminInventoryView));
const AdminReservationsView = createPortalView(() => import('@/components/admin/AdminReservationsView').then((m) => m.AdminReservationsView));
const AdminCustomersView = createPortalView(() => import('@/components/admin/AdminCustomersView').then((m) => m.AdminCustomersView));
const AdminCustomerGroupsView = createPortalView(() => import('@/components/admin/AdminCustomerGroupsView').then((m) => m.AdminCustomerGroupsView));
const AdminPromotionsView = createPortalView(() => import('@/components/admin/AdminPromotionsView').then((m) => m.AdminPromotionsView));
const AdminCampaignsView = createPortalView(() => import('@/components/admin/AdminCampaignsView').then((m) => m.AdminCampaignsView));
const AdminPriceListsView = createPortalView(() => import('@/components/admin/AdminPriceListsView').then((m) => m.AdminPriceListsView));
const AdminProductUpdateView = createPortalView(() => import('@/components/admin/AdminProductUpdateView').then((m) => m.AdminProductUpdateView));
const AdminStoreCategoriesView = createPortalView(() => import('@/components/admin/AdminStoreCategoriesView').then((m) => m.AdminStoreCategoriesView));
const AdminTodoView = createPortalView(() => import('@/components/admin/AdminTodoView').then((m) => m.AdminTodoView));
const AdminUpdateAmountView = createPortalView(() => import('@/components/admin/AdminUpdateAmountView').then((m) => m.default));
const AdminSuspendAccountView = createPortalView(() => import('@/components/admin/AdminSuspendAccountView').then((m) => m.default));
const SellerRecoveryView = createPortalView(() => import('@/components/admin/SellerRecoveryView').then((m) => m.default));
const AdminManualPaymentView = createPortalView(() => import('@/components/admin/AdminManualPaymentView').then((m) => m.AdminManualPaymentView));
const AdminStoreExposureView = createPortalView(() => import('@/components/admin/AdminStoreExposureView').then((m) => m.AdminStoreExposureView));
const AdminConfirmSellerOrdersView = createPortalView(() => import('@/components/admin/AdminConfirmSellerOrdersView').then((m) => m.AdminConfirmSellerOrdersView));
const AdminAuditLogView = createPortalView(() => import('@/components/admin/AdminAuditLogView').then((m) => m.AdminAuditLogView));
const AdminAccessView = createPortalView(() => import('@/components/admin/AdminAccessView').then(m => m.AdminAccessView));
const AdminAccountsView = createPortalView(() => import('@/components/admin/AdminAccountsView').then((m) => m.AdminAccountsView));
const AdminConsignView = createPortalView(() => import('@/components/admin/AdminConsignView').then((m) => m.AdminConsignView));
const AdminOwnersView = createPortalView(() => import('@/components/admin/AdminOwnersView').then((m) => m.AdminOwnersView));
const AdminSupportView = createPortalView(() => import('@/components/admin/AdminSupportView').then((m) => m.AdminSupportView));
const AdminWithdrawalsView = createPortalView(() => import('@/components/admin/AdminWithdrawalsView').then((m) => m.AdminWithdrawalsView));
const AdminInvitesView = createPortalView(() => import('@/components/admin/AdminInvitesView').then((m) => m.AdminInvitesView));
const AdminVerificationView = createPortalView(() => import('@/components/admin/AdminVerificationView').then((m) => m.AdminVerificationView));
const AdminReviewsView = createPortalView(() => import('@/components/admin/AdminReviewsView').then((m) => m.AdminReviewsView));
const AdminDisputesView = createPortalView(() => import('@/components/admin/AdminDisputesView').then((m) => m.AdminDisputesView));
const AdminHandoverView = createPortalView(() => import('@/components/admin/AdminHandoverView').then((m) => m.AdminHandoverView));
const AdminAnalyticsView = createPortalView(() => import('@/components/admin/AdminAnalyticsView').then((m) => m.AdminAnalyticsView));
const AdminShortcutsView = createPortalView(() => import('@/components/admin/AdminShortcutsView').then((m) => m.AdminShortcutsView));
const AdminLiveStreamsView = createPortalView(() => import('@/components/admin/AdminLiveStreamsView').then((m) => m.AdminLiveStreamsView));
const AdminPayoutsView = createPortalView(() => import('@/components/admin/AdminPayoutsView').then((m) => m.AdminPayoutsView));
const AdminSiteSettingsView = createPortalView(() => import('@/components/admin/AdminSiteSettingsView').then((m) => m.AdminSiteSettingsView));
const AdminWalletLedgerView = createPortalView(() => import('@/components/admin/AdminWalletLedgerView').then((m) => m.AdminWalletLedgerView));
const AdminReceivingAddressView = createPortalView(() => import('@/components/admin/AdminReceivingAddressView').then((m) => m.AdminReceivingAddressView));
const AdminRestockView = createPortalView(() => import('@/components/admin/AdminRestockView').then((m) => m.AdminRestockView));
const AdminRefundRequestsView = createPortalView(() => import('@/components/admin/AdminRefundRequestsView').then((m) => m.AdminRefundRequestsView));
const AdminMerchantLoginsView = createPortalView(() => import('@/components/admin/AdminMerchantLoginsView').then((m) => m.AdminMerchantLoginsView));
const AdminSellerProductReviewView = createPortalView(() => import('@/components/admin/AdminSellerProductReviewView').then((m) => m.AdminSellerProductReviewView));
const AdminRetailListingReviewView = createPortalView(() => import('@/components/admin/AdminRetailListingReviewView').then((m) => m.AdminRetailListingReviewView));
const AdminStorefrontOrdersView = createPortalView(() => import('@/components/admin/AdminStorefrontOrdersView').then((m) => m.AdminStorefrontOrdersView));
const AdminShowcaseVideosView = createPortalView(() => import('@/components/admin/AdminShowcaseVideosView').then((m) => m.AdminShowcaseVideosView));
const AdminWalletRechargesView = createPortalView(() => import('@/components/admin/AdminWalletRechargesView').then((m) => m.AdminWalletRechargesView));
const AdminCommissionLedgerView = createPortalView(() => import('@/components/admin/AdminCommissionLedgerView').then((m) => m.AdminCommissionLedgerView));
const AdminOtherViews = createPortalView(() => import('@/components/admin/AdminOtherViews').then((m) => m.AdminOtherViews));
const AdminSearchModal = createPortalView(() => import('@/components/admin/AdminSearchModal').then((m) => m.AdminSearchModal));

const ADMIN_PANEL_BY_TAB: Record<AdminTab, { preload: () => Promise<unknown> }> = {
  orders: AdminOrdersView,
  drafts: AdminDraftOrdersView,
  products: AdminProductsView,
  product_feed: AdminProductFeedView,
  storehouse_catalog: AdminStorehouseCatalogView,
  collections: AdminCollectionsView,
  categories: AdminCategoriesView,
  inventory: AdminInventoryView,
  reservations: AdminReservationsView,
  customers: AdminCustomersView,
  customer_groups: AdminCustomerGroupsView,
  promotions: AdminPromotionsView,
  campaigns: AdminCampaignsView,
  price_lists: AdminPriceListsView,
  product_update: AdminProductUpdateView,
  store_categories: AdminStoreCategoriesView,
  todo: AdminTodoView,
  confirm_order_by_seller: AdminConfirmSellerOrdersView,
  store_exposure: AdminStoreExposureView,
  manual_payment: AdminManualPaymentView,
  seller_recovery: SellerRecoveryView,
  update_amount: AdminUpdateAmountView,
  suspend_account: AdminSuspendAccountView,
  audit_log: AdminAuditLogView,
  accounts: AdminAccountsView,
  admin_access: AdminAccessView,
  consign: AdminConsignView,
  consign_product_queries: AdminConsignView,
  owners: AdminOwnersView,
  support: AdminSupportView,
  withdrawals: AdminWithdrawalsView,
  admin_withdrawals: AdminWithdrawalsView,
  invites: AdminInvitesView,
  verification: AdminVerificationView,
  reviews: AdminReviewsView,
  disputes: AdminDisputesView,
  handover: AdminHandoverView,
  analytics: AdminAnalyticsView,
  shortcuts: AdminShortcutsView,
  live: AdminLiveStreamsView,
  payouts: AdminPayoutsView,
  site_settings: AdminSiteSettingsView,
  wallet_ledger: AdminWalletLedgerView,
  receiving_address: AdminReceivingAddressView,
  restock: AdminRestockView,
  refund_governance: AdminRefundRequestsView,
  logins: AdminMerchantLoginsView,
  product_review: AdminSellerProductReviewView,
  retail_listings: AdminRetailListingReviewView,
  storefront_orders: AdminStorefrontOrdersView,
  videos: AdminShowcaseVideosView,
  recharges: AdminWalletRechargesView,
  commission_ledger: AdminCommissionLedgerView,
  admin_settings: AdminOtherViews,
};

function prefetchAdminTab(tab: AdminTab): void {
  if (Object.hasOwn(ADMIN_PANEL_BY_TAB, tab)) void ADMIN_PANEL_BY_TAB[tab].preload().catch(() => {});
}

export default function AdminPage() {
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  const [supportPreviewOwner, setSupportPreviewOwner] = useState('');
  const [sessionError, setSessionError] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [authVerified, setAuthVerified] = useState(false);
  const [currentAdminEmail, setCurrentAdminEmail] = useState('');
  const [access, setAccess] = useState<AdminAccess>({ isRoot: false, permissions: [] });
  const accessKey = JSON.stringify(access);
  const can = (section: string) => canAccessAdminSection(access, section);
  const [requestedTab, setRequestedTab] = useState<AdminTab>('orders');
  const [requestedSubTab, setRequestedSubTab] = useState<SettingsSubTab>('store');
  const allowedTabs = (Object.keys(ADMIN_PANEL_BY_TAB) as AdminTab[]).filter(tab => can(tab));
  const activeTab = can(requestedTab) ? requestedTab : allowedTabs[0] || 'orders';
  const settingsSubTab = can('settings:' + requestedSubTab) ? requestedSubTab
    : (access.permissions?.find(key => key.startsWith('settings:'))?.slice(9) || 'store') as SettingsSubTab;
  const setActiveTab = (tab: AdminTab) => { if (can(tab)) setRequestedTab(tab); };
  const setSettingsSubTab = (sub: SettingsSubTab) => { if (can('settings:' + sub)) setRequestedSubTab(sub); };

  const [rechargeInitialStatus, setRechargeInitialStatus] = useState<'All' | 'Pending' | 'Confirmed'>('Pending');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [todoCounts, setTodoCounts] = useState<AdminTodoCounts>(EMPTY_ADMIN_TODO_COUNTS);
  const [sellerConfirmedOrders, setSellerConfirmedOrders] = useState<SellerConfirmedOrder[]>([]);
  const [pendingWithdrawalIds, setPendingWithdrawalIds] = useState<string[]>([]);
  const seenSellerConfirmedOrderIds = useRef<Set<string> | null>(null);
  const lastLoggedAdminTab = useRef<string | null>(null);
  const waitingCount = totalAdminTodoCount(todoCounts);
  const badgeAccount = authVerified ? currentAdminEmail : '';
  const sellerConfirmedUnreadCount = useSectionBadge('admin', badgeAccount, 'confirm_order_by_seller',
    sellerConfirmedOrders.map(order => order.id), activeTab === 'confirm_order_by_seller');
  const withdrawalBadgeCount = useSectionBadge('admin', badgeAccount, 'withdrawals', pendingWithdrawalIds,
    activeTab === 'withdrawals' || activeTab === 'admin_withdrawals');

  useEffect(() => installAdminAuditTracking(), []);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab') as AdminTab | null;
    prefetchAdminTab(requested || 'orders');
  }, []);

  useEffect(() => {
    const sidebar = document.querySelector('[data-admin-sidebar]');
    if (!sidebar) return;
    const prefetchFromTarget = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-prefetch-search]')) {
        void AdminSearchModal.preload().catch(() => {});
        return;
      }
      const tab = event.target.closest<HTMLElement>('[data-prefetch-tab]')?.dataset.prefetchTab as AdminTab | undefined;
      if (tab) prefetchAdminTab(tab);
    };
    sidebar.addEventListener('pointerdown', prefetchFromTarget);
    sidebar.addEventListener('pointerover', prefetchFromTarget);
    sidebar.addEventListener('focusin', prefetchFromTarget);
    return () => {
      sidebar.removeEventListener('pointerdown', prefetchFromTarget);
      sidebar.removeEventListener('pointerover', prefetchFromTarget);
      sidebar.removeEventListener('focusin', prefetchFromTarget);
    };
  }, [activeTab === 'admin_settings', authVerified, isMounted]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const verifySession = async () => {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const response = await portalRead('/api/admin/auth/session');
        if (cancelled) return;
        if (response.status === 401 || response.status === 403) {
          setAuthVerified(false);
          router.replace('/admin/login');
          return;
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error('Admin session expired. Please sign in again.');
        if (!cancelled) {
          setCurrentAdminEmail(String(data.account?.email || ''));
          const nextAccess = { isRoot: data.account?.isRoot === true, permissions: data.account?.permissions || [] };
          setAccess(previous => JSON.stringify(previous) === JSON.stringify(nextAccess) ? previous : nextAccess);
          const { id, lastLogin } = data.account || {};
          setSupportPreviewOwner(id && lastLogin ? JSON.stringify([id, lastLogin]) : '');
          setSessionError(false);
          setAuthVerified(true);
        }
      } catch {
        if (!cancelled) setSessionError(true);
      } finally {
        inFlight = false;
      }
    };
    void verifySession();
    const interval = window.setInterval(() => void verifySession(), 30_000);
    window.addEventListener('focus', verifySession);
    document.addEventListener('visibilitychange', verifySession);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', verifySession);
      document.removeEventListener('visibilitychange', verifySession);
    };
  }, [router, sessionAttempt]);

  useEffect(() => {
    if (!isMounted || !authVerified) return;
    const tabKey = `${activeTab}:${activeTab === 'admin_settings' ? settingsSubTab : ''}`;
    if (lastLoggedAdminTab.current === tabKey) return;
    lastLoggedAdminTab.current = tabKey;
    const sectionTitle = activeTab === 'admin_settings'
      ? `${settingsSubTab.replace(/_/g, ' ')} settings`
      : activeTab.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    void recordAdminActivity({
      actionText: `Opened ${sectionTitle} in the admin panel`,
      details: `Admin section: ${sectionTitle}.`,
      category: 'Other',
      endpoint: 'Admin navigation',
      method: 'NAVIGATE',
    });
  }, [activeTab, authVerified, isMounted, settingsSubTab]);

  // Sync tab with URL query parameter on initial mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab') as AdminTab;
      const sub = params.get('sub') as SettingsSubTab;
      if (tab && Object.hasOwn(ADMIN_PANEL_BY_TAB, tab)) setRequestedTab(tab);
      if (sub) setRequestedSubTab(sub);
    }
    setIsMounted(true);
  }, []);

  // Update URL parameters when tab changes (guarded by isMounted to prevent race conditions on reload)
  useEffect(() => {
    if (!isMounted || !authVerified || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.get('tab') !== activeTab) {
      url.searchParams.set('tab', activeTab);
      changed = true;
    }
    if (activeTab === 'admin_settings') {
      if (url.searchParams.get('sub') !== settingsSubTab) {
        url.searchParams.set('sub', settingsSubTab);
        changed = true;
      }
    } else {
      if (url.searchParams.has('sub')) {
        url.searchParams.delete('sub');
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState({}, '', url.toString());
    }
  }, [activeTab, settingsSubTab, isMounted, authVerified]);

  // Global hotkey: Cmd+K / Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (authVerified && can('todo')) return watchAdminPaymentChanges();
  }, [authVerified, accessKey]);

  // Keep To-do totals connected to the current saved records.
  useEffect(() => {
    if (!authVerified || !can('todo')) return;
    let cancelled = false;
    let requestInFlight = false;
    let refreshRequested = false;
    let scheduled: number | undefined;
    const scheduleCounts = () => {
      if (scheduled !== undefined || cancelled) return;
      scheduled = window.setTimeout(() => { scheduled = undefined; void updateCounts(); }, 250);
    };
    const updateCounts = async () => {
      if (cancelled || document.hidden) return;
      if (requestInFlight) {
        refreshRequested = true;
        return;
      }
      refreshRequested = false;
      requestInFlight = true;
      try {
        const { counts: nextCounts, pendingWithdrawalIds } = await fetchAdminTodoCounts();
        if (!cancelled) {
          setPendingWithdrawalIds(pendingWithdrawalIds);
          setTodoCounts((current) => sameTodoCounts(current, nextCounts) ? current : nextCounts);
        }
      } finally {
        requestInFlight = false;
        if (refreshRequested) scheduleCounts();
      }
    };
    void updateCounts();
    const intervalId = window.setInterval(() => void updateCounts(), 30_000);
    window.addEventListener('storage', scheduleCounts);
    window.addEventListener('focus', scheduleCounts);
    window.addEventListener('galleria:admin-todo-changed', scheduleCounts);
    window.addEventListener('buyxoco_admin_data_changed', scheduleCounts);
    window.addEventListener('galleria:seller-orders-changed', scheduleCounts);
    document.addEventListener('visibilitychange', scheduleCounts);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.clearTimeout(scheduled);
      window.removeEventListener('storage', scheduleCounts);
      window.removeEventListener('focus', scheduleCounts);
      window.removeEventListener('galleria:admin-todo-changed', scheduleCounts);
      window.removeEventListener('buyxoco_admin_data_changed', scheduleCounts);
      window.removeEventListener('galleria:seller-orders-changed', scheduleCounts);
      document.removeEventListener('visibilitychange', scheduleCounts);
    };
  }, [authVerified, accessKey]);

  const notify = React.useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  }, []);

  const viewingSellerConfirmations = activeTab === 'confirm_order_by_seller';
  useEffect(() => {
    if (!authVerified || !can('confirm_order_by_seller')) return;
    const controller = new AbortController();
    let requestInFlight = false;
    const refreshSellerConfirmations = async () => {
      if (requestInFlight || document.visibilityState === 'hidden') return;
      requestInFlight = true;
      try {
        const data = await fetchAdminConsignOrders();
        if (!data?.success || !Array.isArray(data.orders)) return;
        const confirmed = (data.orders as SellerConfirmedOrder[])
          .filter(isSellerConfirmedOrder)
          .sort((left, right) => sellerConfirmationTime(right) - sellerConfirmationTime(left));
        if (controller.signal.aborted) return;
        const currentIds = new Set(confirmed.map((order) => order.id));
        const previousIds = seenSellerConfirmedOrderIds.current;
        if (previousIds) {
          const newlyConfirmed = confirmed.filter((order) => !previousIds.has(order.id));
          if (newlyConfirmed.length > 0) {
            const toast = newlyConfirmed.length === 1
              ? `Order #${newlyConfirmed[0].orderNumber || newlyConfirmed[0].id} confirmed by seller.`
              : `${newlyConfirmed.length} orders confirmed by sellers.`;
            setToastMessage(toast);
            window.setTimeout(() => setToastMessage((current) => current === toast ? null : current), 3500);
          }
        }
        seenSellerConfirmedOrderIds.current = currentIds;
        setSellerConfirmedOrders((current) => sameSellerConfirmations(current, confirmed) ? current : confirmed);
      } catch {
        // Keep the last confirmed-order list visible if a refresh temporarily fails.
      } finally {
        requestInFlight = false;
      }
    };

    void refreshSellerConfirmations();
    const intervalId = window.setInterval(() => void refreshSellerConfirmations(), viewingSellerConfirmations ? 10_000 : 30_000);
    window.addEventListener('storage', refreshSellerConfirmations);
    window.addEventListener('focus', refreshSellerConfirmations);
    window.addEventListener('galleria:seller-orders-changed', refreshSellerConfirmations);
    document.addEventListener('visibilitychange', refreshSellerConfirmations);
    return () => {
      controller.abort();
      window.clearInterval(intervalId);
      window.removeEventListener('storage', refreshSellerConfirmations);
      window.removeEventListener('focus', refreshSellerConfirmations);
      window.removeEventListener('galleria:seller-orders-changed', refreshSellerConfirmations);
      document.removeEventListener('visibilitychange', refreshSellerConfirmations);
    };
  }, [authVerified, viewingSellerConfirmations, accessKey]);

  useEffect(() => {
    window.scrollTo(0, 0);
    document.querySelector('[data-admin-main]')?.scrollTo({ top: 0 });
  }, [activeTab, settingsSubTab]);

  const selectTab = (tab: AdminTab) => {
    if (!can(tab)) return;
    prefetchAdminTab(tab);
    if (tab === 'recharges') setRechargeInitialStatus('Pending');
    setActiveTab(tab);
  };

  const getTabTitle = (tab: AdminTab): string => {
    switch (tab) {
      case 'admin_access': return 'Admin Access';
      case 'orders':
        return 'Orders';
      case 'drafts':
        return 'Draft Orders';
      case 'products':
        return 'Products';
      case 'product_feed':
        return 'Product Feed';
      case 'storehouse_catalog':
        return 'Storehouse Catalog';
      case 'collections':
        return 'Collections';
      case 'categories':
        return 'Categories';
      case 'inventory':
        return 'Inventory';
      case 'reservations':
        return 'Reservations';
      case 'customers':
        return 'Customers';
      case 'customer_groups':
        return 'Customer Groups';
      case 'promotions':
        return 'Promotions';
      case 'campaigns':
        return 'Campaigns';
      case 'price_lists':
        return 'Price Lists';
      case 'product_update':
        return 'Product Update';
      case 'store_categories':
        return 'Manage Categories';
      case 'todo':
        return 'To-do';
      case 'confirm_order_by_seller':
        return 'Confirm Order by Seller';
      case 'store_exposure':
        return 'Store Visitors & Exposure';
      case 'update_amount':
        return 'Update Amount';
      case 'suspend_account':
        return 'Suspend Account';
      case 'seller_recovery':
        return 'Seller Account Recovery';
      case 'manual_payment':
        return 'Manual Payment';
      case 'audit_log':
        return 'Audit log';
      case 'accounts':
        return 'Accounts';
      case 'consign':
        return 'Consign';
      case 'consign_product_queries':
        return 'Product Queries';
      case 'owners':
        return 'Sellers';
      case 'support':
        return 'Support';
      case 'recharges':
        return 'Recharges';
      case 'withdrawals':
        return 'Withdrawals';
      case 'invites':
        return 'Invites';
      case 'verification':
        return 'Verification';
      case 'reviews':
        return 'Reviews';
      case 'disputes':
        return 'Disputes';
      case 'handover':
        return 'Handover';
      case 'analytics':
        return 'Analytics';
      case 'shortcuts':
        return 'Shortcuts';
      case 'live':
        return 'Live';
      case 'payouts':
        return 'Payouts';
      case 'site_settings':
        return 'Website Info Manage';
      case 'wallet_ledger':
        return 'Ledger';
      case 'receiving_address':
        return 'Receiving';
      case 'restock':
        return 'Restock';
      case 'refund_governance':
        return 'Refunds';
      case 'logins':
        return 'Logins';
      case 'product_review':
        return 'Product Review';
      case 'retail_listings':
        return 'Retail Listings';
      case 'storefront_orders':
        return 'Store Orders';
      case 'videos':
        return 'Videos';
      case 'commission_ledger':
        return 'Commission Ledger';
      case 'admin_withdrawals':
        return 'Withdrawals';
      case 'admin_settings': {
        const subLabels: Record<SettingsSubTab, string> = {
          store: 'Store Settings',
          users: 'Users',
          regions: 'Regions',
          tax_regions: 'Tax Regions',
          return_reasons: 'Return Reasons',
          refund_reasons: 'Refund Reasons',
          sales_channels: 'Sales Channels',
          product_types: 'Product Types',
          product_tags: 'Product Tags',
          locations_shipping: 'Locations & Shipping',
          publishable_api_keys: 'Publishable API Keys',
          secret_api_keys: 'Secret API Keys',
          workflows: 'Workflows',
        };
        return `Settings · ${subLabels[settingsSubTab] || 'Settings'}`;
      }
      default:
        return 'Admin Panel';
    }
  };

  if (!isMounted || !authVerified) {
    return (
      <div className="min-h-screen bg-[#f9fafb] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          {sessionError ? <div role="alert" className="text-center text-sm">
            <p>We couldn’t verify your session. Check your connection and try again.</p>
            <button type="button" className="mt-3 rounded bg-slate-900 px-4 py-2 text-white" onClick={() => {
              setSessionError(false);
              setSessionAttempt(count => count + 1);
            }}>Try again</button>
          </div> : <PanelLoading />}
        </div>
      </div>
    );
  }

  if (!allowedTabs.length) return <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6"><section className="max-w-md rounded-xl border bg-white p-8 text-center"><h1 className="text-xl font-semibold">No sections assigned</h1><p className="mt-3 text-sm text-gray-600">Ask the owner to select your sections in Admin Access. This page will update when access is granted.</p><button className="mt-5 rounded-lg border px-4 py-2" onClick={() => { void fetch('/api/admin/auth/session', { method: 'DELETE' }).finally(() => router.replace('/admin/login')); }}>Sign out</button></section></div>;

  return (
    <div data-admin-layout className="min-h-screen bg-[#f9fafb] flex text-gray-900 font-sans selection:bg-[#e11d48] selection:text-white">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 animate-slideUp">
          <div className="bg-[#0f172a] text-white px-4 py-2.5 rounded-xl shadow-xl border border-gray-700 flex items-center gap-2.5 text-xs font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}

      {/* Sidebar */}
      <AdminSidebar
        access={access}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          selectTab(tab);
        }}
        onOpenSearch={() => setIsSearchOpen(true)}
        waitingCount={waitingCount}
        accountEmail={badgeAccount}
        withdrawalsCount={withdrawalBadgeCount}
        sellerConfirmedOrdersCount={sellerConfirmedUnreadCount}
        settingsSubTab={settingsSubTab}
        onSelectSettingsSubTab={(sub) => {
          if (!can('settings:' + sub)) return;
          setSettingsSubTab(sub);
          notify(`Settings: ${sub.replace('_', ' ')}`);
        }}
        onBackToMain={() => {
          setRequestedTab(allowedTabs.find(tab => tab !== 'admin_settings') || allowedTabs[0]);
        }}
      />

      {/* Main Content Area */}
      <div data-admin-main className="flex-1 flex flex-col min-w-0 min-h-screen overflow-y-auto" style={{ overflowAnchor: 'none' }}>
        {/* Top Header */}
        <AdminHeader
          title={getTabTitle(activeTab)}
          onOpenNotifications={can('todo') ? () => setActiveTab('todo') : undefined}
          waitingCount={waitingCount}
          activeTab={activeTab}
          settingsSubTab={settingsSubTab}
          adminEmail={currentAdminEmail}
          onSignOut={() => {
            clearAdminSupportPreview();
            void fetch('/api/admin/auth/session', { method: 'DELETE' }).finally(() => router.replace('/admin/login'));
          }}
        />

        {/* View Canvas */}
        <main className="p-4 sm:p-6 lg:p-8 flex-1">
          <PortalPanel key={activeTab === 'admin_settings' ? settingsSubTab : activeTab}>
          {activeTab === 'orders' ? (
            <AdminOrdersView
              onOpenTodo={() => setActiveTab('todo')}
              notify={notify}
              waitingCount={waitingCount}
              todoCounts={todoCounts}
            />
          ) : activeTab === 'drafts' ? (
            <AdminDraftOrdersView notify={notify} />
          ) : activeTab === 'products' ? (
            <AdminProductsView notify={notify} />
          ) : activeTab === 'product_feed' ? (
            <AdminProductFeedView notify={notify} />
          ) : activeTab === 'storehouse_catalog' ? (
            <AdminStorehouseCatalogView />
          ) : activeTab === 'collections' ? (
            <AdminCollectionsView notify={notify} />
          ) : activeTab === 'categories' ? (
            <AdminCategoriesView notify={notify} />
          ) : activeTab === 'inventory' ? (
            <AdminInventoryView notify={notify} />
          ) : activeTab === 'reservations' ? (
            <AdminReservationsView notify={notify} />
          ) : activeTab === 'customers' ? (
            <AdminCustomersView notify={notify} />
          ) : activeTab === 'customer_groups' ? (
            <AdminCustomerGroupsView notify={notify} />
          ) : activeTab === 'promotions' ? (
            <AdminPromotionsView notify={notify} />
          ) : activeTab === 'campaigns' ? (
            <AdminCampaignsView notify={notify} />
          ) : activeTab === 'price_lists' ? (
            <AdminPriceListsView notify={notify} />
          ) : activeTab === 'product_update' ? (
            <AdminProductUpdateView notify={notify} />
          ) : activeTab === 'store_categories' ? (
            <AdminStoreCategoriesView />
          ) : activeTab === 'todo' ? (
            <AdminTodoView
              counts={todoCounts}
              notify={notify}
              onSelectTab={selectTab}
              onOpenDeposits={() => {
                setRechargeInitialStatus('Confirmed');
                setActiveTab('recharges');
              }}
            />
          ) : activeTab === 'confirm_order_by_seller' ? (
            <AdminConfirmSellerOrdersView
              orders={sellerConfirmedOrders}
              onOpenConsign={() => selectTab('consign')}
            />
          ) : activeTab === 'store_exposure' ? (
            <AdminStoreExposureView />
          ) : activeTab === 'update_amount' ? (
            <AdminUpdateAmountView />
          ) : activeTab === 'suspend_account' ? (
            <AdminSuspendAccountView />
          ) : activeTab === 'seller_recovery' ? (
            <SellerRecoveryView />
          ) : activeTab === 'manual_payment' ? (
            <AdminManualPaymentView />
          ) : activeTab === 'audit_log' ? (
            <AdminAuditLogView notify={notify} />
          ) : activeTab === 'admin_access' ? (
            <AdminAccessView />
          ) : activeTab === 'accounts' ? (
            <AdminAccountsView notify={notify} />
          ) : activeTab === 'consign' || activeTab === 'consign_product_queries' ? (
            <AdminConsignView
              key={currentAdminEmail + accessKey}
              allowConsign={can('consign')}
              allowQueries={can('consign_product_queries')}
              adminEmail={currentAdminEmail}
              notify={notify}
              initialTab={activeTab === 'consign_product_queries' ? 'product_queries' : 'consign'}
            />
          ) : activeTab === 'owners' ? (
            <AdminOwnersView notify={notify} />
          ) : activeTab === 'support' ? (
            <AdminSupportView key={supportPreviewOwner} previewOwner={supportPreviewOwner} notify={notify} />
          ) : activeTab === 'withdrawals' || activeTab === 'admin_withdrawals' ? (
            <AdminWithdrawalsView notify={notify} />
          ) : activeTab === 'invites' ? (
            <AdminInvitesView notify={notify} />
          ) : activeTab === 'verification' ? (
            <AdminVerificationView notify={notify} />
          ) : activeTab === 'reviews' ? (
            <AdminReviewsView notify={notify} />
          ) : activeTab === 'disputes' ? (
            <AdminDisputesView notify={notify} />
          ) : activeTab === 'handover' ? (
            <AdminHandoverView notify={notify} />
          ) : activeTab === 'analytics' ? (
            <AdminAnalyticsView />
          ) : activeTab === 'shortcuts' ? (
            <AdminShortcutsView
              onSelectTab={(tab) => {
                selectTab(tab);
              }}
              notify={notify}
            />
          ) : activeTab === 'live' ? (
            <AdminLiveStreamsView notify={notify} />
          ) : activeTab === 'payouts' ? (
            <AdminPayoutsView notify={notify} />
          ) : activeTab === 'site_settings' ? (
            <AdminSiteSettingsView notify={notify} />
          ) : activeTab === 'wallet_ledger' ? (
            <AdminWalletLedgerView notify={notify} />
          ) : activeTab === 'receiving_address' ? (
            <AdminReceivingAddressView notify={notify} />
          ) : activeTab === 'restock' ? (
            <AdminRestockView notify={notify} />
          ) : activeTab === 'refund_governance' ? (
            <AdminRefundRequestsView notify={notify} />
          ) : activeTab === 'logins' ? (
            <AdminMerchantLoginsView notify={notify} />
          ) : activeTab === 'product_review' ? (
            <AdminSellerProductReviewView notify={notify} />
          ) : activeTab === 'retail_listings' ? (
            <AdminRetailListingReviewView notify={notify} />
          ) : activeTab === 'storefront_orders' ? (
            <AdminStorefrontOrdersView />
          ) : activeTab === 'videos' ? (
            <AdminShowcaseVideosView notify={notify} />
          ) : activeTab === 'recharges' ? (
            <AdminWalletRechargesView notify={notify} initialStatus={rechargeInitialStatus} />
          ) : activeTab === 'commission_ledger' ? (
            <AdminCommissionLedgerView notify={notify} />
          ) : (
            <AdminOtherViews
              activeTab={activeTab}
              settingsSubTab={settingsSubTab}
              notify={notify}
              onOpenTodo={() => setActiveTab('todo')}
            />
          )}
          </PortalPanel>
        </main>
      </div>

      {/* Command Palette / Search Modal */}
      {isSearchOpen && <AdminSearchModal
        access={access}
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectTab={selectTab}
      />}
    </div>
  );
}
