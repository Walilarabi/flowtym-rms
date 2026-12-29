import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { revenueApiRequest } from '../services/revenueApiClient';

const query = (params?: Record<string, string | number | boolean | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
};

/** Client des modules : /hotels/{id}/{module}/… et /org/{module}/… (docs/API_CONTRACTS.md). */
export const hotelGet = <T,>(sb: SupabaseClient, hotelId: string, path: string, params?: Parameters<typeof query>[0]) =>
  revenueApiRequest<T & { ok: true }>(sb, `/hotels/${encodeURIComponent(hotelId)}/${path}${query(params)}`);
export const hotelPost = <T,>(sb: SupabaseClient, hotelId: string, path: string, body: unknown = {}) =>
  revenueApiRequest<T & { ok: true }>(sb, `/hotels/${encodeURIComponent(hotelId)}/${path}`, { method: 'POST', body });
export const orgGet = <T,>(sb: SupabaseClient, path: string, params?: Parameters<typeof query>[0]) =>
  revenueApiRequest<T & { ok: true }>(sb, `/org/${path}${query(params)}`);
export const orgPost = <T,>(sb: SupabaseClient, path: string, body: unknown = {}) =>
  revenueApiRequest<T & { ok: true }>(sb, `/org/${path}`, { method: 'POST', body });

export type Loadable<T> = { data: T | null; loading: boolean; error: string | null; reload: () => void };

/** Chargement avec états explicites ; une réponse périmée (changement d'hôtel) est ignorée. */
export function useLoad<T>(load: () => Promise<T>, deps: React.DependencyList): Loadable<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (data) => { if (live) setState({ data, loading: false, error: null }); },
      (e: unknown) => { if (live) setState({ data: null, loading: false, error: e instanceof Error ? e.message : 'Chargement impossible' }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
