'use client';

import { useEffect, useState } from 'react';
import type { CatalogProduct } from '@/lib/storefrontCatalogServer';

interface Page {
  products: CatalogProduct[];
  totalCount: number;
  subcategoryCounts?: Record<string, number>;
}

const empty: Page = { products: [], totalCount: 0 };

export function useCatalogPage(filters: Record<string, string>, page: number, append = false) {
  const key = new URLSearchParams(filters).toString();
  const [result, setResult] = useState({ key: '', page: 0, data: empty });
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const requestKey = key + '&page=' + page;
  const current = result.key === key && result.page === page;
  const data = current || (append && result.key === key && result.page < page) ? result.data : empty;
  const error = failure === requestKey ? 'Could not load products. Please try again.' : '';

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    const start = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/storefront-catalog?scope=page&' + requestKey, {
          cache: 'no-store', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Catalog unavailable');
        const next: Page = await response.json();
        if (!Array.isArray(next.products) || !Number.isFinite(next.totalCount)) throw new Error('Invalid page');
        if (!active) return;
        setResult(previous => {
          if (append && previous.key === key && previous.page + 1 === page) {
            const seen = new Set(previous.data.products.map(item => item.id));
            return { key, page, data: { ...next, products: previous.data.products.concat(next.products.filter(item => !seen.has(item.id))) } };
          }
          return { key, page, data: next };
        });
        setFailure('');
      } catch {
        if (active) setFailure(requestKey);
      } finally {
        window.clearTimeout(timeout);
      }
    }, filters.search ? 200 : 0);
    return () => {
      active = false;
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [requestKey, key, page, attempt, append, filters.search, refresh]);

  useEffect(() => {
    const loadedAt = Date.now();
    const update = () => {
      if ((!append || page === 1) && Date.now() - loadedAt > 15000) setRefresh(value => value + 1);
    };
    window.addEventListener('focus', update);
    return () => window.removeEventListener('focus', update);
  }, [append, page, result]);

  return { ...data, error, isLoading: !current && !error, retry: () => {
    setFailure('');
    setAttempt(value => value + 1);
  } };
}
