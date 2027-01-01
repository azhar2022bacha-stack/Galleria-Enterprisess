'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Search, Plus, KeyRound, UserRound, Check } from 'lucide-react';
import { ADMIN_PERMISSIONS, type AdminPermission } from '@/lib/adminPermissions';
import type { PublicAdminAccount } from '@/lib/adminAccountsServer';

const field = 'w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500';
const button = 'rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50';

export function AdminAccessView() {
  const [accounts, setAccounts] = useState<PublicAdminAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [search, setSearch] = useState('');
  const [accountSearch, setAccountSearch] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const saving = useRef(false);
  // Keep the exact successful submission only in this component's memory.
  // Never persist credentials to browser storage or send them to the audit log.
  const [savedLogin, setSavedLogin] = useState<{ email: string; password: string; url: string } | null>(null);
  const account = accounts.find(item => item.id === selected);

  async function load() {
    const response = await fetch('/api/admin/accounts', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || 'Unable to load administrators.');
    setAccounts(data.accounts);
  }

  useEffect(() => {
    load().catch(err => setError(err.message)).finally(() => setLoading(false));
  }, []);

  function edit(item?: PublicAdminAccount) {
    if (saving.current) return;
    setSavedLogin(null);
    setSelected(item?.id ?? null);
    setName(item?.displayName || '');
    setEmail(item?.email || '');
    setPermissions(item?.permissions || []);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setResetOpen(false);
    setError('');
    setMessage('');
  }

  async function save(method: string, body: { password?: string; newPassword?: string; [key: string]: unknown }, success: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/accounts', {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'The change could not be saved.');
      if (method === 'POST' && data.account) {
        setSelected(data.account.id);
        setName(data.account.displayName || '');
        setEmail(data.account.email);
        setPermissions(data.account.permissions || []);
      }
      const submittedPassword = body.newPassword ?? body.password;
      if (submittedPassword && data.account?.email) {
        setSavedLogin({ email: data.account.email, password: submittedPassword, url: window.location.origin + '/admin/login' });
      }
      setPassword('');
      setConfirmPassword('');
      setResetOpen(false);
      setMessage(success);
      try { await load(); } catch { setError('Change saved. Refresh the account list to see the latest details.'); }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally { saving.current = false; setBusy(false); }
  }

  async function copyLogin(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setMessage(`${label} copied.`); }
    catch { setError('Copy was blocked by your browser. Allow clipboard access or copy the value before saving.'); }
  }

  function generatePassword() {
    const values = crypto.getRandomValues(new Uint8Array(18));
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
    const value = 'Aa9!' + Array.from(values, byte => alphabet[byte % alphabet.length]).join('');
    setPassword(value);
    setConfirmPassword(value);
    setShowPassword(true);
  }

  const visible = ADMIN_PERMISSIONS.filter(item => `${item.label} ${item.group}`.toLowerCase().includes(search.toLowerCase()));

  return <div className="mx-auto max-w-7xl space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><div className="flex items-center gap-2"><ShieldCheck className="h-6 w-6 text-blue-600" /><h1 className="text-2xl font-semibold text-gray-900">Admin Access</h1></div>
        <p className="mt-2 max-w-2xl text-sm text-gray-500">Create a team account and choose the sections it can use. You remain the owner with full control.</p></div>
      <button className={button + ' flex items-center gap-2'} disabled={busy} onClick={() => edit()}><Plus size={16} /> New administrator</button>
    </header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800"><Check size={16} />{message}</p>}
    {savedLogin && <section aria-label="Saved administrator login" className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <h2 className="font-semibold text-blue-950">Administrator login saved and verified</h2>
      <p className="break-all text-sm text-blue-900">Email: <strong>{savedLogin.email}</strong></p>
      <p className="break-all text-sm text-blue-900">Login: {savedLogin.url}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => void copyLogin(savedLogin.email, 'Email')}>Copy email</button><button type="button" className={button} onClick={() => void copyLogin(savedLogin.password, 'Saved password')}>Copy saved password</button><button type="button" className={button} onClick={() => void copyLogin(savedLogin.url, 'Login link')}>Copy login link</button><button type="button" className={button} onClick={() => setSavedLogin(null)}>Dismiss</button></div>
      <p className="text-xs text-blue-900">Share these details privately. Test the new account in a private window. The password can only be copied here until you leave this page or choose another account.</p>
    </section>}
    <div className="grid items-start gap-6 xl:grid-cols-[320px_1fr]">
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="font-semibold text-gray-900">Your team <span className="text-sm font-normal text-gray-400">({accounts.length})</span></h2>
        <label className="mt-4 block"><span className="sr-only">Find an administrator</span><input className={field} placeholder="Search name or email" value={accountSearch} onChange={event => setAccountSearch(event.target.value)} /></label>
        {loading ? <p role="status" className="py-6 text-sm text-gray-500">Loading administrators…</p> : <div className="mt-3 space-y-2">
          {accounts.filter(item => `${item.email} ${item.displayName}`.toLowerCase().includes(accountSearch.toLowerCase())).map(item =>
            <button key={item.id} disabled={item.isRoot || busy} onClick={() => edit(item)} className={`w-full rounded-lg border p-3 text-left ${selected === item.id ? 'border-blue-500 bg-blue-50' : 'border-gray-100 hover:bg-gray-50'} disabled:cursor-default`}>
              <div className="flex items-center gap-2"><UserRound size={16} className="shrink-0 text-gray-400" /><span className="truncate text-sm font-medium">{item.displayName || item.email}</span></div>
              {item.displayName && <p className="mt-1 break-all text-xs text-gray-500">{item.email}</p>}
              <div className="mt-2 flex flex-wrap gap-2 text-xs"><span className={item.status === 'Active' ? 'text-green-700' : 'text-red-700'}>{item.status}</span><span className="text-gray-500">{item.isRoot ? 'Owner · Full access' : `${item.permissions.length} sections`}</span></div>
            </button>)}
          {!accounts.length && <button className={button} onClick={() => { setLoading(true); load().catch(err => setError(err.message)).finally(() => setLoading(false)); }}>Reload accounts</button>}
        </div>}
      </section>
      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <form onSubmit={event => {
          event.preventDefault();
          void save(selected ? 'PATCH' : 'POST', selected
            ? { id: selected, action: 'permissions', permissions, displayName: name }
            : { email, password, confirmPassword, permissions, displayName: name },
          selected ? 'Permissions saved. They apply to the next request.' : 'Administrator created. The saved login details are shown above.');
        }}>
          <fieldset disabled={busy || loading} className="min-w-0">
            <div className="space-y-5 p-5 sm:p-6">
              <div><h2 className="text-lg font-semibold">{selected ? 'Edit administrator' : 'Create administrator'}</h2><p className="mt-1 text-sm text-gray-500">Sign in at <span className="font-medium">/admin/login</span> using the email and password you set here. No email subscription is required.</p></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium">Name<input className={field} maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder="Team member name" /></label>
                <label className="space-y-1.5 text-sm font-medium">Email<input className={field} type="email" required maxLength={255} value={email} disabled={!!selected} onChange={event => setEmail(event.target.value)} autoComplete="off" placeholder="name@gmail.com" /></label>
              </div>
              {!selected && <><div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium">Password<input className={field} type={showPassword ? 'text' : 'password'} required minLength={12} maxLength={256} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
                <label className="space-y-1.5 text-sm font-medium">Confirm password<input className={field} type={showPassword ? 'text' : 'password'} required minLength={12} maxLength={256} autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></label>
              </div><div className="flex flex-wrap items-center gap-4 text-sm"><button type="button" className={button} onClick={generatePassword}>Generate password</button><label className="flex items-center gap-2"><input type="checkbox" checked={showPassword} onChange={event => setShowPassword(event.target.checked)} />Show password</label></div><p className="text-xs text-gray-500">Use at least 12 characters with uppercase, lowercase, a number and a symbol. Save the password before creating the account. Saved passwords cannot be displayed.</p></>}
            </div>
            <div className="border-y border-gray-200 bg-gray-50/60 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Allowed sections</h3><p className="mt-1 text-sm text-gray-500">{permissions.length} of {ADMIN_PERMISSIONS.length} selected · Includes viewing and actions within each section.</p></div><div className="flex gap-3 text-sm"><button type="button" className="text-blue-700" onClick={() => setPermissions(ADMIN_PERMISSIONS.map(item => item.id))}>Select all</button><button type="button" className="text-gray-600" onClick={() => setPermissions([])}>Clear</button></div></div>
              <label className="relative mt-4 block"><Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" /><span className="sr-only">Search sections</span><input className={field + ' pl-9'} placeholder="Find a section…" value={search} onChange={event => setSearch(event.target.value)} /></label>
              <div className="mt-4 max-h-[460px] overflow-y-auto space-y-5 pr-1">
                {['Sections', 'Settings'].map(group => <div key={group}><h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{group}</h4><div className="grid gap-2 sm:grid-cols-2">
                  {visible.filter(item => item.group === group).map(item => <label key={item.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${permissions.includes(item.id) ? 'border-blue-200 bg-blue-50' : 'border-gray-200 bg-white'}`}><input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={permissions.includes(item.id)} onChange={event => setPermissions(previous => event.target.checked ? [...previous, item.id] : previous.filter(key => key !== item.id))} /><span>{item.label}</span></label>)}
                </div></div>)}
                {!visible.length && <p className="text-sm text-gray-500">No sections match this search.</p>}
              </div>
              <p className="mt-4 text-xs text-gray-500">Administrator management stays owner-only. Some sections include shared records needed for their work, such as seller details in Consign. With no sections selected, this account has no panel access.</p>
            </div>
            <div className="flex justify-end p-5"><button type="submit" className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Saving…' : selected ? 'Save permissions' : 'Create administrator'}</button></div>
          </fieldset>
        </form>
        {account && <div className="space-y-4 border-t border-gray-200 p-5 sm:p-6">
          <div className="flex flex-wrap gap-3"><button className={button + ' flex items-center gap-2'} disabled={busy} onClick={() => { setResetOpen(!resetOpen); setSavedLogin(null); setPassword(''); setConfirmPassword(''); setShowPassword(false); }}><KeyRound size={16} />Reset password</button>
            <button className={button} disabled={busy} onClick={() => {
              const status = account.status === 'Active' ? 'Suspended' : 'Active';
              if (window.confirm(`${status === 'Suspended' ? 'Suspend' : 'Reactivate'} access for ${account.email}? Existing sign-ins will be ended.`)) void save('PATCH', { id: account.id, status }, `Account ${status.toLowerCase()}.`);
            }}>{account.status === 'Active' ? 'Suspend access' : 'Reactivate access'}</button></div>
          {resetOpen && <form className="space-y-3 rounded-lg bg-gray-50 p-4" onSubmit={event => { event.preventDefault(); void save('PATCH', { id: account.id, action: 'reset-password', newPassword: password, confirmPassword }, 'Password reset. Previous sign-ins are no longer valid.'); }}>
            <fieldset disabled={busy} className="space-y-3 min-w-0">
            <p className="break-all text-sm text-gray-600">Set a new password for <strong>{account.email}</strong> and share it privately.</p>
            <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">New password<input className={field} type={showPassword ? 'text' : 'password'} required minLength={12} maxLength={256} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label><label className="text-sm">Confirm password<input className={field} type={showPassword ? 'text' : 'password'} required minLength={12} maxLength={256} autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></label></div>
            <div className="flex flex-wrap gap-3"><button type="button" disabled={busy} className={button} onClick={generatePassword}>Generate password</button><button type="button" className={button} onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'} password</button><button disabled={busy} className={button} type="submit">Save new password</button></div>
            </fieldset>
          </form>}
        </div>}
      </section>
    </div>
  </div>;
}
