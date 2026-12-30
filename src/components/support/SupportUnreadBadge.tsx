'use client';
import { useSectionBadge } from '@/hooks/useSectionBadge';
import { portalRead } from '@/lib/portalRead';
import { useEffect, useRef, useState } from 'react';

export function useSupportBadgeCount(admin: boolean, email: string, open: boolean) {
  const [unreadIds, setUnreadIds] = useState<string[]>([]);
  const count = useSectionBadge(admin ? 'admin' : 'seller', email, 'support', unreadIds, open);
  const seen = useRef<Set<string> | null>(null);
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    const unlock = () => {
      if (!audio.current && typeof AudioContext !== 'undefined') audio.current = new AudioContext();
      audio.current?.resume().catch(() => {});
    };
    document.addEventListener('pointerdown', unlock);
    let stopped = false;
    let requestInFlight = false;
    const poll = async () => {
      if (stopped || requestInFlight || document.visibilityState === 'hidden') return;
      requestInFlight = true;
      try {
        if (!email) return;
        const query = new URLSearchParams({ summary: '1', role: admin ? 'admin' : 'seller' });
        if (!admin) query.set('email', email);
        const response = await portalRead(`/api/support?${query}`);
        if (!response.ok) return;
        const data = await response.json();
        if (stopped) return;
        const ids = new Set<string>(Array.isArray(data.incomingIds) ? data.incomingIds : []);
        const hasNewMessage = seen.current !== null && Array.from(ids).some((id) => !seen.current?.has(id));
        setUnreadIds(Array.isArray(data.unreadIds) ? data.unreadIds : []);
        if (hasNewMessage && audio.current?.state === 'running') {
          const context = audio.current;
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.frequency.setValueAtTime(880, context.currentTime);
          oscillator.frequency.setValueAtTime(1175, context.currentTime + 0.1);
          gain.gain.setValueAtTime(0.08, context.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
          oscillator.start();
          oscillator.stop(context.currentTime + 0.35);
        }
        seen.current = ids;
      } catch {
        // Keep the last known count while support is temporarily unavailable.
      } finally {
        requestInFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 15_000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
      document.removeEventListener('pointerdown', unlock);
      audio.current?.close().catch(() => {});
      audio.current = null;
      seen.current = null;
    };
  }, [admin, email]);

  return count;
}
