import React from 'react';
import { cx, Panel, Skeleton } from '../../components/ui/primitives';
import { COMPARISONS, HORIZONS } from '../../../supabase/functions/revenue-api/_shared/commandCenter.ts';
import { CapacityGauge } from './CapacityGauge';
import { dayFull, dayLong, deltaTone, kpiText, num, pct, points, signedNum, signedPct } from './format';
import { chartVars, Missing } from './kit';
import { KpiLabel } from './KpiInfo';
import type { Figures, KpiKey, Overview } from './types';

const HEAD: Record<string, string> = { today: 'Ce soir', tomorrow: 'Demain soir', month: 'Ce mois', quarter: 'Ce trimestre', year: 'Cette année', custom: 'Période choisie' };
const title = (o: Overview) => HEAD[o.period.horizon] ?? `Les ${HORIZONS[o.period.horizon].replace(' jours', '')} prochaines nuits`;
type RowKey = 'roomNights' | 'adr' | 'revpar' | 'roomRevenue';
const ROWS: Array<{ id: RowKey; field: keyof Figures; delta: 'roomsPct' | 'adrPct' | 'revparPct' | 'revenuePct' }> = [
  { id: 'roomNights', field: 'rooms', delta: 'roomsPct' }, { id: 'adr', field: 'adr', delta: 'adrPct' }, { id: 'revpar', field: 'revpar', delta: 'revparPct' }, { id: 'roomRevenue', field: 'revenue', delta: 'revenuePct' },
];

export const PositionPanel: React.FC<{ data: Overview; stale: boolean; forecastPending: boolean; className?: string }> = ({ data: o, stale, forecastPending, className }) => {
  const p = o.position, c = o.comparison, land = o.landing, cur = o.currency, occ = o.kpis.occupancy, vs = COMPARISONS[c.key];
  const text = (id: KpiKey, v: number | null) => kpiText(id, v, cur), all = c.comparedNights === c.nights, onLanding = c.basis === 'landing';
  const wait = c.pending && forecastPending, hasFuture = p.futureNights > 0;
  const headline = occ?.value !== null && occ?.value !== undefined;
  const reference = c.reference.rooms !== null && all && p.capacity && c.key !== 'forecast' ? { rooms: c.reference.rooms, label: `${c.key === 'budget' ? 'Budget' : c.key === 'pace' ? 'N-1 même date' : 'N-1 final'}, ${num(c.reference.rooms)}` } : null;
  return (
    <Panel className={className} bodyClassName="p-0">
      <div className={cx(chartVars, 'transition-opacity', stale && 'opacity-50')} aria-busy={stale}>
        <div className="px-5 pt-5 sm:px-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title(o)}</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{o.period.nights === 1 ? `Nuit du ${dayLong(o.period.from)}` : `Du ${dayFull(o.period.from)} au ${dayFull(o.period.to)}${p.pastNights && p.futureNights ? `, dont ${num(p.pastNights)} déjà réalisées` : ''}`}</p>
          <div className="mt-4 flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              {headline
                ? <><p className="text-5xl font-semibold leading-none tracking-tight tabular-nums text-slate-900 sm:text-6xl dark:text-white">{text('occupancy', occ.value)}</p><p className="mt-2 text-sm"><KpiLabel id="occupancy" value={occ} label={hasFuture ? 'd’occupation déjà vendue' : 'd’occupation réalisée'} className="text-slate-600 dark:text-slate-300" /></p></>
                : p.rooms !== null
                  ? <><p className="text-5xl font-semibold leading-none tracking-tight tabular-nums text-slate-900 sm:text-6xl dark:text-white">{num(p.rooms)}</p><p className="mt-2 text-sm"><KpiLabel id="roomNights" value={o.kpis.roomNights} label="nuitées vendues" className="text-slate-600 dark:text-slate-300" /></p></>
                  : <><KpiLabel id="occupancy" value={occ} className="mb-1 text-sm text-slate-600 dark:text-slate-300" /><Missing reason={occ?.reason} /></>}
            </div>
            {(headline || p.rooms !== null) && <div className="min-w-0 flex-1 basis-64 pb-0.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {wait ? <Skeleton className="h-10 max-w-sm" /> : c.reason ? <p><span className="font-medium">Pas de comparaison.</span> {c.reason}</p> : (
                <p><span className={cx('text-lg font-semibold tabular-nums', deltaTone(c.variation.occupancyPoints ?? c.variation.roomsPct, c.key === 'forecast' ? null : true))}>{c.variation.occupancyPoints !== null ? points(c.variation.occupancyPoints) : signedPct(c.variation.roomsPct)}</span>{' '}
                  {onLanding ? 'pour l’atterrissage prévu ' : ''}face {c.key === 'budget' ? 'au budget' : c.key === 'forecast' ? 'à la prévision' : c.key === 'pace' ? 'à N-1, même date de réservation' : 'au résultat final N-1'}, soit {signedNum(c.variation.rooms)} {Math.abs(c.variation.rooms ?? 0) >= 2 ? 'nuitées' : 'nuitée'}{all ? '.' : ` sur les ${num(c.comparedNights)} nuits comparables (${num(c.nights)} dans la période).`}</p>)}
              {hasFuture && !o.filtered && (land?.figures.rooms !== null && land ? <p className="mt-1">Atterrissage prévu : <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{text('occupancy', land.figures.occupancyPct)}</span>{land.low?.occupancyPct != null && land.high?.occupancyPct != null && land.high.occupancyPct - land.low.occupancyPct >= 1 ? `, probablement entre ${num(land.low.occupancyPct)} et ${pct(land.high.occupancyPct, 0)}` : ''}.</p>
                : land ? <p className="mt-1">Atterrissage indisponible : {land.missing.join(', ')}.</p> : forecastPending ? <Skeleton className="mt-2 h-4 max-w-xs" /> : null)}
              {!headline && !o.filtered && occ?.reason && <p className="mt-1 text-slate-500 dark:text-slate-400">Occupation indisponible : {occ.reason}</p>}
            </div>}
          </div>
          {p.capacity !== null && p.capacity > 0 && p.rooms !== null && <div className="mt-5"><CapacityGauge capacity={p.capacity} sold={p.rooms} expected={hasFuture ? land?.figures.rooms ?? null : null} low={land?.low?.rooms ?? null} high={land?.high?.rooms ?? null} reference={reference} /></div>}
        </div>
        <div className="mt-5 overflow-x-auto border-t border-slate-100 dark:border-slate-800">
          <table className="w-full border-collapse text-sm tabular-nums">
            <caption className="sr-only">Position, atterrissage et écart : {c.label}</caption>
            <thead><tr className="text-xs text-slate-500 dark:text-slate-400">
              <th scope="col" className="py-2 pl-5 pr-2 text-left font-medium sm:pl-6"><span className="sr-only">Indicateur</span></th>
              <th scope="col" className="px-2 py-2 text-right font-medium">{hasFuture ? 'À ce jour' : 'Réalisé'}</th>
              {hasFuture && !o.filtered && <th scope="col" className="hidden px-2 py-2 text-right font-medium sm:table-cell">Atterrissage prévu</th>}
              <th scope="col" className="py-2 pl-2 pr-5 text-right font-medium sm:pr-6">Écart {vs.short}{onLanding && hasFuture && <span className="block font-normal">sur l’atterrissage</span>}</th>
            </tr></thead>
            <tbody>{ROWS.map((r) => { const k = o.kpis[r.id], d = c.variation[r.delta], known = k && k.value !== null; return (
              <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800">
                <th scope="row" className="py-2.5 pl-5 pr-2 text-left align-top font-medium text-slate-700 sm:pl-6 dark:text-slate-200"><KpiLabel id={r.id} value={k} label={r.id === 'adr' ? 'ADR' : undefined} /></th>
                <td className="px-2 py-2.5 text-right align-top text-base font-semibold text-slate-900 dark:text-white">{known ? <span className="whitespace-nowrap">{text(r.id, k.value)}</span> : <span title={k?.reason ?? ''} className="text-sm font-medium text-slate-500 dark:text-slate-400">Indisponible<span className="sr-only"> : {k?.reason}</span></span>}</td>
                {hasFuture && !o.filtered && <td className="hidden px-2 py-2.5 text-right align-top text-slate-700 sm:table-cell dark:text-slate-300">{land ? text(r.id, land.figures[r.field]) : forecastPending ? <Skeleton className="ml-auto h-5 w-20" /> : text(r.id, null)}</td>}
                <td className="py-2.5 pl-2 pr-5 text-right align-top sm:pr-6">{wait ? <Skeleton className="ml-auto h-5 w-20" /> : <><span className={cx('font-semibold', deltaTone(d, c.key === 'forecast' ? null : true))}>{signedPct(d)}</span>
                  {d !== null && <span className="block text-xs text-slate-500 dark:text-slate-400"><span className={cx('whitespace-nowrap', all && !onLanding && 'hidden sm:inline')}>{text(r.id, c.current[r.field])}</span>{' '}<span className="whitespace-nowrap">contre {text(r.id, c.reference[r.field])}</span></span>}</>}</td>
              </tr>); })}</tbody>
          </table>
        </div>
        {!all && !c.reason && !wait && <p className="border-t border-slate-100 px-5 py-2 text-xs text-slate-500 sm:px-6 dark:border-slate-800 dark:text-slate-400">Écarts calculés sur les {num(c.comparedNights)} nuits connues des deux côtés. Les autres sont retirées des deux.</p>}
      </div>
    </Panel>
  );
};
