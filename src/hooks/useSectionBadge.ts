'use client';

import { useEffect, useRef, useState } from 'react';

function storedIds(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter(id => typeof id === 'string') : [];
  } catch { return []; }
}

// A menu visit acknowledges individual items without changing the orders, payments or conversations.
export function useSectionBadge(role: 'admin' | 'seller', email: string, section: string, ids: string[], open: boolean) {
  const account = email.trim().toLowerCase();
  const key = JSON.stringify(['galleria-section-read-v1', role, account, section]);
  const itemsJson = JSON.stringify([...new Set(ids.filter(Boolean))].sort());
  const [snapshot, setSnapshot] = useState<{ key: string; viewed: Set<string> }>();
  const cache = useRef<{ key: string; viewed: Set<string>; synced: Set<string> }>();

  useEffect(() => {
    if (!account) return;
    if (cache.current?.key !== key) {
      cache.current = { key, viewed: new Set(storedIds(key)), synced: new Set() };
    }
    const state = cache.current;
    const items: string[] = JSON.parse(itemsJson);
    let active = true;
    let busy = false;
    const remember = (seen: string[]) => {
      const before = state.viewed.size;
      for (const id of seen) state.viewed.add(id);
      if (state.viewed.size !== before) {
        for (const id of storedIds(key)) state.viewed.add(id);
        try { localStorage.setItem(key, JSON.stringify([...state.viewed])); } catch {}
      }
      if (active) setSnapshot(previous => previous?.key === key && previous.viewed.size === state.viewed.size
        ? previous : { key, viewed: new Set(state.viewed) });
    };
    const refresh = async () => {
      if (!active || document.hidden) return;
      remember(open ? items : []);
      if (busy) return;
      busy = true;
      try {
        const pending = items.filter(id => !state.synced.has(id));
        for (let offset = 0; offset < pending.length; offset += 500) {
          const batch = pending.slice(offset, offset + 500);
          const response = await fetch('/api/portal/badge-reads', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role, account, section, items: batch, viewed: batch.filter(id => state.viewed.has(id)) }),
            signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) return;
          const result: { viewed: string[] } = await response.json();
          result.viewed.forEach(id => state.synced.add(id));
          remember(result.viewed);
          if (!active) return;
        }
      } catch { /* Local receipts remain available until the next sync. */ }
      finally { busy = false; }
    };
    const onStorage = (event: StorageEvent) => { if (event.key === key) remember(storedIds(key)); };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [role, account, section, key, itemsJson, open]);

  if (open || !account || snapshot?.key !== key) return 0;
  return ids.filter(id => id && !snapshot.viewed.has(id)).length;
}
