// Only idempotent dashboard reads use this deadline. Keep upload and write semantics intact.
export function portalRead(url: string, options: Omit<RequestInit, 'method' | 'body'> = {}) {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(20_000) : undefined;
  const signal = options.signal && timeout && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([options.signal, timeout])
    : options.signal ?? timeout;
  return fetch(url, { cache: 'no-store', ...options, method: 'GET', signal });
}
