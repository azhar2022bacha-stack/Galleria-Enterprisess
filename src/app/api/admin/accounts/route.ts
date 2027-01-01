import { recordAdminAuditEvent } from '@/lib/adminAuditServer';
import { NextResponse } from 'next/server';
import {
  AdminAccountStorageError,
  AdminCredentialsChangedError,
  createAdminAccount,
  getAdminAccountById,
  setAdminPermissions,
  getAdminAccounts,
  removeAdminAccount,
  setAdminStatus,
  toPublicAdminAccount,
  updateAdminPassword,
  verifyAdminPassword,
} from '@/lib/adminAccountsServer';
import { getRequestAdmin } from '@/lib/adminSession';

export const dynamic = 'force-dynamic';

async function logAccessChange(request: Request, actor: string, targetId: string, action: string, details = '') {
  try {
    await recordAdminAuditEvent(request, {
      actor, targetId, actionText: action, details, category: 'Sensitive',
      endpoint: 'Admin Access', method: request.method, status: 200, success: true,
    });
  } catch (error) { console.error('Unable to record administrator access change:', error); }
}

export async function GET(request: Request) {
  try {
    const admin = await getRequestAdmin(request);
    if (!admin) return NextResponse.json({ success: false, error: 'Please sign in again.' }, { status: 401 });
    if (!admin.isRoot) return NextResponse.json({ success: false, error: 'Only admin·root can manage administrator accounts.' }, { status: 403 });
    const accounts = await getAdminAccounts();
    return NextResponse.json({ success: true, accounts: accounts.map(toPublicAdminAccount) });
  } catch {
    return NextResponse.json({ success: false, error: 'Unable to load admin accounts.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const admin = await getRequestAdmin(request);
    if (!admin) return NextResponse.json({ success: false, error: 'Please sign in again.' }, { status: 401 });
    if (!admin.isRoot) return NextResponse.json({ success: false, error: 'Only admin·root can add administrators.' }, { status: 403 });

    const body = await request.json();
    if (String(body.password || '') !== String(body.confirmPassword || '')) {
      return NextResponse.json({ success: false, error: 'Password and confirmation do not match.' }, { status: 400 });
    }
    const account = await createAdminAccount(String(body.email || ''), String(body.password || ''), body.permissions ?? [], String(body.displayName || ''));
    await logAccessChange(request, admin.email, account.id, 'Created delegated administrator', JSON.stringify(account.permissions));
    return NextResponse.json({ success: true, account: toPublicAdminAccount(account) }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'Unable to create the admin account.' }, { status: error instanceof AdminAccountStorageError ? 503 : error instanceof AdminCredentialsChangedError ? 409 : 400 });
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await getRequestAdmin(request);
    if (!admin) return NextResponse.json({ success: false, error: 'Please sign in again.' }, { status: 401 });
    const body = await request.json();

    if (body.action === 'change-password') {
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (!currentPassword || !newPassword) return NextResponse.json({ success: false, error: 'Enter your current password and a new password.' }, { status: 400 });
      if (newPassword !== String(body.confirmPassword || '')) return NextResponse.json({ success: false, error: 'New password and confirmation do not match.' }, { status: 400 });
      if (currentPassword === newPassword) return NextResponse.json({ success: false, error: 'Choose a new password different from your current password.' }, { status: 400 });
      if (!(await verifyAdminPassword(admin, currentPassword))) return NextResponse.json({ success: false, error: 'Your current password is incorrect.' }, { status: 400 });
      const updated = await updateAdminPassword(admin.id, newPassword);
      if (!updated) return NextResponse.json({ success: false, error: 'Could not update your password. Please try again.' }, { status: 500 });
      await logAccessChange(request, admin.email, admin.id, 'Changed own administrator password');
      return NextResponse.json({ success: true, message: 'Password updated. Please sign in again.' });
    }

    if (!admin.isRoot) return NextResponse.json({ success: false, error: 'Only admin·root can manage administrator accounts.' }, { status: 403 });
    const id = String(body.id || '');
    if (!id) return NextResponse.json({ success: false, error: 'Choose an admin account first.' }, { status: 400 });
    if (body.action === 'permissions') {
      const updated = await setAdminPermissions(id, body.permissions, String(body.displayName || ''));
      if (!updated) return NextResponse.json({ success: false, error: 'This account cannot be changed.' }, { status: 400 });
      await logAccessChange(request, admin.email, id, 'Updated administrator permissions', JSON.stringify(body.permissions));
      return NextResponse.json({ success: true });
    }
    if (body.action === 'reset-password') {
      const target = await getAdminAccountById(id);
      if (!target || target.isRoot) return NextResponse.json({ success: false, error: 'Choose a delegated admin account.' }, { status: 400 });
      if (body.newPassword !== body.confirmPassword) return NextResponse.json({ success: false, error: 'Passwords do not match.' }, { status: 400 });
      const updated = await updateAdminPassword(id, String(body.newPassword || ''));
      if (updated) await logAccessChange(request, admin.email, id, 'Reset administrator password');
      return NextResponse.json({ success: updated, ...(updated ? { account: toPublicAdminAccount(target) } : { error: 'This administrator could not be updated. Reload and try again.' }) }, { status: updated ? 200 : 400 });
    }
    if (id === admin.id) return NextResponse.json({ success: false, error: 'You cannot suspend your own account.' }, { status: 400 });
    const status = body.status === 'Suspended' ? 'Suspended' : body.status === 'Active' ? 'Active' : null;
    if (!status) return NextResponse.json({ success: false, error: 'Choose a valid account status.' }, { status: 400 });
    const updated = await setAdminStatus(id, status);
    if (!updated) return NextResponse.json({ success: false, error: 'The protected main account cannot be changed.' }, { status: 400 });
    await logAccessChange(request, admin.email, id, 'Changed administrator status', status);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'Unable to update the admin account.' }, { status: error instanceof AdminAccountStorageError ? 503 : error instanceof AdminCredentialsChangedError ? 409 : 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    const admin = await getRequestAdmin(request);
    if (!admin) return NextResponse.json({ success: false, error: 'Please sign in again.' }, { status: 401 });
    if (!admin.isRoot) return NextResponse.json({ success: false, error: 'Only admin·root can remove administrators.' }, { status: 403 });
    const body = await request.json();
    const id = String(body.id || '');
    if (!id) return NextResponse.json({ success: false, error: 'Choose an admin account first.' }, { status: 400 });
    if (id === admin.id) return NextResponse.json({ success: false, error: 'You cannot remove your own account.' }, { status: 400 });
    const removed = await removeAdminAccount(id);
    if (!removed) return NextResponse.json({ success: false, error: 'The protected main account cannot be removed.' }, { status: 400 });
    await logAccessChange(request, admin.email, id, 'Removed delegated administrator');
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: 'Unable to remove the admin account.' }, { status: 400 });
  }
}
