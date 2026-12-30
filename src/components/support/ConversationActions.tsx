'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

export function ConversationActions({ name, archived, children, onManage }: {
  name: string;
  archived: boolean;
  children: ReactNode;
  onManage: (action: 'archiveChat' | 'restoreChat' | 'deleteChat') => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const start = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  function cancelHold() { clearTimeout(timer.current); }
  function showMenu() { setError(''); setConfirmDelete(false); setOpen(true); }
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  async function manage(action: 'archiveChat' | 'restoreChat' | 'deleteChat') {
    if (saving) return;
    setSaving(true);
    setError('');
    try { await onManage(action); setOpen(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Please retry.'); }
    finally { setSaving(false); }
  }

  return <div className="relative"
    onContextMenu={event => { event.preventDefault(); cancelHold(); showMenu(); }}
    onPointerDown={event => {
      if (event.pointerType === 'mouse') return;
      held.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => { held.current = true; showMenu(); }, 550);
    }}
    onPointerMove={event => {
      if (Math.abs(event.clientX - start.current.x) + Math.abs(event.clientY - start.current.y) > 12) cancelHold();
    }}
    onPointerUp={cancelHold} onPointerCancel={cancelHold}
    onClickCapture={event => { if (held.current) { held.current = false; if (!dialog.current?.contains(event.target as Node)) { event.preventDefault(); event.stopPropagation(); } } }}>
    {children}
    <button type="button" aria-label={'Options for ' + name} className="absolute right-2 top-2 rounded-lg bg-white px-2 py-1 text-lg text-gray-600 hover:bg-gray-100"
      onClick={showMenu}>⋮</button>
    <dialog ref={dialog} aria-label={'Conversation options for ' + name}
      onCancel={event => { if (saving) event.preventDefault(); else setOpen(false); }}
      onClose={() => setOpen(false)}
      className="m-auto w-[min(90vw,380px)] rounded-xl border bg-white p-5 shadow-xl backdrop:bg-black/40">
      <h2 className="mb-3 break-words font-semibold">{name}</h2>
      {confirmDelete ? <>
        <p className="mb-4 text-sm text-gray-700">Permanently delete this entire conversation, including messages and attachments, for both admin and seller? This cannot be undone.</p>
        <button type="button" disabled={saving} onClick={() => void manage('deleteChat')} className="w-full rounded-lg bg-red-700 p-3 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? 'Deleting…' : 'Delete entire chat'}
        </button>
      </> : <div className="space-y-2">
        <button type="button" disabled={saving} onClick={() => void manage(archived ? 'restoreChat' : 'archiveChat')} className="w-full rounded-lg bg-emerald-50 p-3 text-left text-sm text-emerald-800 disabled:opacity-50">
          {saving ? 'Saving…' : archived ? 'Restore to inbox' : 'Archive chat'}
        </button>
        <button type="button" disabled={saving} onClick={() => setConfirmDelete(true)} className="w-full rounded-lg p-3 text-left text-sm text-red-700 hover:bg-red-50">Delete chat</button>
      </div>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <button type="button" disabled={saving} onClick={() => setOpen(false)} className="mt-3 w-full rounded-lg border p-2 text-sm">Cancel</button>
    </dialog>
  </div>;
}
