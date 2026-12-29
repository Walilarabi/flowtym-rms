import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { FxRate, HotelSummary } from '../../../supabase/functions/revenue-api/_shared/portfolio';
import { orgGet, useLoad } from '../api';
import { errorText } from '../commercial/ui';

export type Period = 'month' | 'next_month' | 'next30' | 'next90';
export type Rate = FxRate & { id: string; author: string | null };
export type HotelRef = { id: string; name: string; city: string | null; currency: string; roomCount: number | null };
export type HotelsResponse = { asOf: string; canManageRates: boolean; maxHotelsPerCall: number; hotels: HotelRef[]; rates: Rate[] };
export type Summary = HotelSummary & { period: { from: string; to: string }; ms: number };
const PARALLEL_CALLS = 2;

/** Liste des hôtels, puis leurs chiffres par petits lots : chaque hôtel s'affiche dès qu'il est calculé. */
export function usePortfolio(supabase: SupabaseClient, period: Period) {
  const list = useLoad(() => orgGet<HotelsResponse>(supabase, 'portfolio/hotels'), [supabase]);
  const [summaries, setSummaries] = useState<Map<string, Summary>>(new Map());
  const [failed, setFailed] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(false);
  const run = useRef(0);
  const ids = list.data?.hotels.map((h) => h.id).join(',') ?? '', size = list.data?.maxHotelsPerCall ?? 1;
  const load = useCallback(async (targets: string[]) => {
    const mine = ++run.current, queue: string[][] = [];
    for (let i = 0; i < targets.length; i += size) queue.push(targets.slice(i, i + size));
    setLoading(true); setFailed(new Map());
    await Promise.all(Array.from({ length: PARALLEL_CALLS }, async () => {
      for (let batch = queue.shift(); batch && run.current === mine; batch = queue.shift()) {
        const b = batch;
        try {
          const r = await orgGet<{ hotels: Summary[] }>(supabase, 'portfolio/summary', { period, ids: b.join(',') });
          if (run.current === mine) setSummaries((m) => new Map([...m, ...r.hotels.map((h) => [h.hotelId, h] as const)]));
        } catch (e) { if (run.current === mine) setFailed((m) => new Map([...m, ...b.map((id) => [id, errorText(e)] as const)])); }
      }
    }));
    if (run.current === mine) setLoading(false);
  }, [supabase, period, size]);
  useEffect(() => {
    setSummaries(new Map());
    if (ids) load(ids.split(','));
    return () => { run.current++; };
  }, [ids, load]);
  return { list, summaries, failed, loading, refresh: () => load(ids.split(',').filter(Boolean)), retry: () => load([...failed.keys()]) };
}
