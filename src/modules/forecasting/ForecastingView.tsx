import React, { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw, Stamp } from 'lucide-react';
import { EmptyState, KpiTile, PageHeader, Panel, Skeleton, buttonClass, cx } from '../../components/ui/primitives';
import { daysBetween, shiftDate } from '../../../supabase/functions/revenue-api/_shared/demandForecast.ts';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { AccuracyPanel } from './AccuracyPanel';
import { downloadCsv, forecastCsv } from './csvExport';
import { DriftPanel } from './DriftPanel';
import { ForecastChart } from './ForecastChart';
import { IssuedPanel } from './IssuedPanel';
import { MonthTable, NightTable } from './Tables';
import type { Drift, IssueHeader, LatestBacktest, LiveForecast } from './types';
import { dateTime, fullDay, money, pct, rooms, signed } from './format';

const HORIZONS = [7, 30, 90, 180, 365] as const;
const inputClass = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-800 focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export default function ForecastingView({ supabase, hotel, showToast, onNavigate }: ModuleViewProps) {
  const [horizon, setHorizon] = useState<number | 'custom'>(90);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [custom, setCustom] = useState(draft);
  const params = horizon === 'custom' ? custom : { days: horizon }, key = `${hotel.id} ${JSON.stringify(params)}`;

  const live = useLoad(async () => ({ key, value: await hotelGet<LiveForecast>(supabase, hotel.id, 'forecasting', params) }), [supabase, key]);
  // La date du jour est celle de l'hôtel, donnée par le serveur.
  const [today, setToday] = useState('');
  useEffect(() => { if (live.data) setToday(live.data.value.today); }, [live.data]);
  const max = today ? shiftDate(today, 365) : '';
  const draftError = !draft.from || !draft.to ? 'Renseignez les deux dates.' : draft.from > draft.to ? 'La fin précède le début.' : draft.from < today || draft.to > max ? `Dates possibles : du ${fullDay(today)} au ${fullDay(max)}.` : null;
  const saved = useLoad(() => hotelGet<LatestBacktest>(supabase, hotel.id, 'forecasting/backtests/latest'), [supabase, hotel.id]);
  const drift = useLoad(() => hotelGet<Drift>(supabase, hotel.id, 'forecasting/drift'), [supabase, hotel.id]);
  const issues = useLoad(() => hotelGet<{ issues: IssueHeader[]; nextBefore: string | null }>(supabase, hotel.id, 'forecasting/issues'), [supabase, hotel.id]);
  const [busy, setBusy] = useState<'issue' | 'backtest' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const act = async (kind: 'issue' | 'backtest') => {
    setBusy(kind); setActionError(null);
    try {
      if (kind === 'issue') {
        const r = await hotelPost<{ created: boolean }>(supabase, hotel.id, 'forecasting/issues');
        showToast(r.created ? 'Prévision du jour émise et conservée.' : 'La prévision du jour était déjà émise : elle est inchangée.');
        issues.reload();
      } else {
        await hotelPost(supabase, hotel.id, 'forecasting/backtests');
        showToast('Backtest enregistré.');
        saved.reload();
      }
      drift.reload();
    } catch (e) { setActionError(e instanceof Error ? e.message : 'Action impossible'); } finally { setBusy(null); }
  };
  // Pendant un rechargement, l'ancien résultat n'est gardé que s'il est du même hôtel et de la même période.
  const d = live.data?.key === key ? live.data.value : null;
  const t = d?.total, currency = d?.currency ?? hotel.currency ?? 'EUR';
  const issuedToday = issues.data?.issues.some((i) => i.originDate === today && i.modelVersion === d?.modelVersion);
  const reason = d?.nights.find((n) => n.reason)?.reason ?? undefined;
  const versus = (v: number | null | undefined, unit: string) => v === null || v === undefined ? null : { text: `${signed(v, unit)} / N-1`, tone: 'neutral' as const };

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader eyebrow={hotel.name} title="Prévision 365 jours" description="Chambres, prix et recette attendus par nuit, avec la précision mesurée sur le passé de l’hôtel."
        actions={<>
          <button type="button" className={buttonClass.secondary} disabled={live.loading} onClick={live.reload}><RefreshCw size={15} className={live.loading ? 'animate-spin' : ''} />Actualiser</button>
          <button type="button" className={buttonClass.secondary} disabled={!d?.nights.length} onClick={() => d && downloadCsv(`prevision_${d.from}_${d.to}.csv`, forecastCsv(d, hotel.name))}><Download size={15} />Exporter en CSV</button>
          {d?.canManage && <button type="button" className={buttonClass.primary} disabled={busy !== null || issuedToday} onClick={() => void act('issue')} title="Fige la prévision des 366 prochaines nuits dans FLOWTYM pour la comparer au réalisé. Rien n’est envoyé à l’extérieur.">
            {busy === 'issue' ? <Loader2 size={15} className="animate-spin" /> : <Stamp size={15} />}{issuedToday ? 'Prévision du jour émise' : 'Émettre la prévision'}</button>}
        </>} />

      <div className="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Horizon de prévision" className="flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {[...HORIZONS, 'custom' as const].map((h) => (
            <button key={h} type="button" aria-pressed={horizon === h} onClick={() => { if (h === 'custom' && today && !custom.from) { const c = { from: today, to: shiftDate(today, 59) }; setDraft(c); setCustom(c); } setHorizon(h); }} disabled={h === 'custom' && !today}
              className={cx('rounded-lg px-3 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-violet-500', horizon === h ? 'bg-violet-600 text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800')}>
              {h === 'custom' ? 'Dates' : `${h} j`}</button>
          ))}
        </div>
        {horizon === 'custom' && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!draftError) setCustom(draft); }}>
            <label className="text-xs text-slate-600 dark:text-slate-300">Du<input type="date" min={today} max={max} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className={cx(inputClass, 'ml-1.5')} /></label>
            <label className="text-xs text-slate-600 dark:text-slate-300">au<input type="date" min={today} max={max} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={cx(inputClass, 'ml-1.5')} /></label>
            <button type="submit" disabled={!!draftError} className={buttonClass.secondary}>Appliquer</button>
            {draftError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{draftError}</p>}
          </form>
        )}
      </div>
      {actionError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">{actionError}</p>}

      {live.error ? <Panel><EmptyState title="Prévision indisponible" description={live.error} action={<button type="button" className={buttonClass.secondary} onClick={live.reload}>Réessayer</button>} /></Panel>
        : !d || !t ? <div className="space-y-5" role="status" aria-label="Calcul de la prévision en cours"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-80" /><Skeleton className="h-60" /></div>
        : <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile label="Nuitées attendues" value={t.roomNights === null ? null : rooms(t.roomNights)} unavailableReason={reason} delta={versus(t.roomNightsVariationPct, '%')} hint={t.onTheBooks === null ? 'Carnet inconnu' : `dont ${rooms(t.onTheBooks)} au carnet`} />
            <KpiTile label="Occupation attendue" value={t.occupancyPct === null ? null : pct(t.occupancyPct)} unavailableReason={reason} delta={versus(t.occupancyVariationPoints, 'pts')} hint={`${t.forecastNights} nuit(s) prévue(s) sur ${daysBetween(d.from, d.to) + 1}`} />
            <KpiTile label="ADR attendu" value={t.adr === null ? null : money(t.adr, currency)} unavailableReason={reason ?? 'Recettes passées non importées'} delta={versus(t.adrVariationPct, '%')} hint="Prix du carnet, complété par la référence saisonnière" />
            <KpiTile label="Recette hébergement" value={t.revenue === null ? null : money(t.revenue, currency)} unavailableReason={reason ?? 'Recettes passées non importées'} delta={versus(t.revenueVariationPct, '%')} hint="Hors taxes, valeur centrale" />
          </div>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Calculé le {dateTime(d.asOf)}. Carnet : {d.sources.reservations ?? 'aucune source complète'}{d.sources.reservationsAsOf && `, export du ${dateTime(d.sources.reservationsAsOf)}`}. Historique : {rooms(d.sources.historyNights)} nuits{d.sources.historyThrough && `, jusqu’au ${fullDay(d.sources.historyThrough)}`}{d.sources.censoredNights > 0 && `, dont ${d.sources.censoredNights} complètes (demande réelle estimée)`}. Les événements à venir ne sont pas pris en compte.
          </p>
          {d.unavailable.length > 0 && <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">{d.unavailable.map((u) => <li key={u.field}><span className="font-semibold">{u.field} :</span> {u.reason}</li>)}</ul>}
          {t.forecastNights === 0 && <Panel><EmptyState title="Aucune nuit prévisible sur cette période" description={reason} action={<button type="button" className={buttonClass.primary} onClick={() => onNavigate('sources')}>Importer l’historique</button>} /></Panel>}
          <ForecastChart nights={d.nights} />
          <MonthTable months={d.months} total={t} currency={currency} />
          <NightTable nights={d.nights} currency={currency} />
          <AccuracyPanel buckets={d.diagnostics?.buckets ?? null} evidence={d.evidence} saved={saved.data} savedError={saved.error} canManage={d.canManage} running={busy !== null} onRun={() => void act('backtest')} />
        </>}
      <DriftPanel drift={drift} />
      <IssuedPanel supabase={supabase} hotelId={hotel.id} issues={issues} />
    </div>
  );
}
