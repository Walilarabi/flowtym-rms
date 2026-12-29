import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buttonClass, cx, PageHeader } from '../../components/ui/primitives';
import { COMPARISONS, HORIZONS, isComparison, type HorizonKey } from '../../../supabase/functions/revenue-api/_shared/commandCenter.ts';
import { hotelGet, hotelPost } from '../api';
import type { ModuleViewProps } from '../types';
import { capital, dayFull, dayLong } from './format';
import { FreshnessStrip } from './FreshnessStrip';
import { IndicatorsPanel } from './IndicatorsPanel';
import { BlockError, BlockGate, BlockLoading } from './kit';
import { LandingPanel } from './LandingPanel';
import { MixPanel } from './MixPanel';
import { MonthHeatmap } from './MonthHeatmap';
import { NightChart } from './NightChart';
import { PickupChart } from './PickupChart';
import { PositionPanel } from './PositionPanel';
import { PrioritiesPanel } from './PrioritiesPanel';
import { NO_FILTER, Toolbar, type View } from './Toolbar';
import type { Detail, Filter, Freshness, Landing, Overview, Priorities } from './types';
import { useBlock } from './useBlock';

const STORE = 'flowtym.command.view', DEFAULT: View = { horizon: 'd30', from: '', to: '', compare: 'pace' };
/** Horizon et comparaison retenus d'une visite à l'autre ; les dates personnalisées et les filtres, non. */
function remembered(): View {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<View>;
    return { ...DEFAULT, horizon: v.horizon && Object.hasOwn(HORIZONS, v.horizon) && v.horizon !== 'custom' ? v.horizon as HorizonKey : DEFAULT.horizon, compare: isComparison(v.compare) ? v.compare : DEFAULT.compare };
  } catch { return DEFAULT; }
}
export default function CommandCenterView(props: ModuleViewProps) { return <Screen key={props.hotel.id} {...props} />; }

function Screen({ supabase, hotel, onNavigate }: ModuleViewProps) {
  const [view, setView] = useState<View>(remembered), [filter, setFilter] = useState<Filter>(NO_FILTER);
  const get = <T,>(path: string, params?: Record<string, string>) => hotelGet<T>(supabase, hotel.id, `command-center/${path}`, params);
  const params = { horizon: view.horizon, from: view.from, to: view.to, ...filter }, scope = JSON.stringify(params), key = `${scope}|${view.compare}`;
  const filtered = Object.values(filter).some(Boolean);
  // Le carnet d'abord (rapide), puis la prévision ; les autres blocs attendent le premier affichage.
  const quick = useBlock(key, () => get<Overview>('overview', { ...params, compare: view.compare, stage: 'position' }));
  const full = useBlock(key, () => get<Overview>('overview', { ...params, compare: view.compare }));
  const fresh = useBlock('fresh', () => get<Freshness>('freshness'));
  const ready = quick.data !== null || full.data !== null || quick.error !== null;
  const priorities = useBlock('priorities', () => get<Priorities>('priorities'), ready), landing = useBlock('landing', () => get<Landing>('landing'), ready);
  const detail = useBlock(scope, () => get<Detail>('detail', params), ready);
  const own = !full.stale && full.data ? full : !quick.stale && quick.data ? quick : full.data ? full : quick, data = own.data, stale = own.stale;
  const forecastPending = full.loading && !full.error, error = full.error && quick.error ? full.error : null;

  const [checking, setChecking] = useState(false), [checkError, setCheckError] = useState<string | null>(null), canManage = priorities.data?.canManage ?? false, reloadPriorities = priorities.reload;
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    setChecking(true); setCheckError(null);
    hotelPost<{ evaluated: boolean }>(supabase, hotel.id, 'alerts/evaluate', { ifOlderThanMinutes: 15 })
      .then((r) => { if (live && r.evaluated) reloadPriorities(); }, (e: unknown) => { if (live) setCheckError(e instanceof Error ? e.message : 'erreur inconnue'); })
      .finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [canManage, hotel.id, supabase, reloadPriorities]);

  const change = (v: View) => { setView(v); try { localStorage.setItem(STORE, JSON.stringify({ horizon: v.horizon, compare: v.compare })); } catch { /* stockage refusé : sans effet sur l'écran */ } };
  const all = [quick, full, fresh, priorities, landing, detail], busy = all.some((b) => b.loading);
  const refresh = useCallback(() => all.forEach((b) => b.reload()), all.map((b) => b.reload)); // eslint-disable-line react-hooks/exhaustive-deps
  const today = data?.today ?? fresh.data?.today ?? new Date().toISOString().slice(0, 10);
  const scopeText = [detail.data?.options.roomTypes.find((r) => r.id === filter.roomTypeId)?.name, filter.segment, filter.channel].filter(Boolean).join(', ');
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={hotel.name} title="Centre de commande" description={data || fresh.data ? `${capital(dayLong(today))} ${today.slice(0, 4)}` : undefined}
        actions={<button type="button" className={cx(buttonClass.secondary, 'focus-visible:outline-2 focus-visible:outline-violet-500')} disabled={busy} onClick={refresh}><RefreshCw size={15} aria-hidden className={cx(busy && 'animate-spin motion-reduce:animate-none')} />Actualiser</button>} />
      <FreshnessStrip block={fresh} onNavigate={onNavigate} />
      <Toolbar view={view} today={today} filter={filter} options={detail.data?.options ?? null} onView={change} onFilter={setFilter} />
      {filtered && <p role="status" className="max-w-[90ch] rounded-lg border border-violet-200 bg-violet-50 px-4 py-2.5 text-sm leading-relaxed text-violet-950 dark:border-violet-900 dark:bg-violet-950/50 dark:text-violet-100">
        <span className="font-semibold">Périmètre : {scopeText || 'filtré'}.</span> Chiffres lus dans les réservations. {filter.segment || filter.channel ? 'Un segment ou un canal n’a pas de capacité propre : occupation, RevPAR et chambres restantes ne sont pas calculables. ' : 'La capacité est celle de la typologie. '}Prévision, atterrissage et budget n’existent qu’à l’échelle de l’hôtel.</p>}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="contents xl:block xl:min-w-0 xl:space-y-5">
          {error ? <BlockError className="order-1" title="Position" message={error} onRetry={() => { quick.reload(); full.reload(); }} /> : !data ? <BlockLoading className="order-1" title="Position" height="h-96" /> : <>
            <PositionPanel className="order-1" data={data} stale={stale} forecastPending={forecastPending} />
            {full.error && <p role="alert" className="order-1 text-sm text-rose-800 dark:text-rose-200">Prévision et atterrissage non chargés : {full.error} <button type="button" onClick={full.reload} className="font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet-500">Réessayer</button></p>}
            <NightChart className="order-4" data={data} stale={stale} />
            <IndicatorsPanel className="order-5" overview={data} detail={detail.error ? null : detail.data} detailError={detail.error} onRetry={detail.reload} stale={stale || detail.stale} />
            <PickupChart className="order-6" data={data} detail={detail.stale || detail.error ? null : detail.data} stale={stale} /></>}
        </div>
        <div className="contents xl:block xl:min-w-0 xl:space-y-5">
          <div className="order-2 min-w-0"><BlockGate block={priorities} title="À traiter aujourd’hui" lines={5}>{(d) => <PrioritiesPanel data={d} checking={checking} checkError={checkError} hotelWide={filtered} onNavigate={onNavigate} />}</BlockGate></div>
          <div className="order-3 min-w-0"><BlockGate block={landing} title="Fin de mois" lines={4}>{(d) => <LandingPanel data={d} hotelWide={filtered} onNavigate={onNavigate} />}</BlockGate></div>
          <MonthHeatmap className="order-7" supabase={supabase} hotelId={hotel.id} today={today} filter={filter} enabled={ready} />
        </div>
      </div>
      <BlockGate block={detail} title="D’où viennent les ventes" lines={4}>{(d, s) => <MixPanel data={d} stale={s} />}</BlockGate>
      {data && <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">Comparaison : {COMPARISONS[view.compare].label}. Réservations {data.meta.sources.reservations ? `de ${data.meta.sources.reservations}` : 'sans source de référence'}{data.meta.sources.reservationsAsOf ? `, export du ${dayFull(data.meta.sources.reservationsAsOf)}` : ''}. Calculé le {dayFull(data.meta.computedAt)}{data.meta.forecastModel ? ', prévision FLOWTYM vérifiée sur le passé de l’hôtel' : ''}.</p>}
    </div>
  );
}
