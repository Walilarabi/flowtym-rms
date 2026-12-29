import React from 'react';
import { cx, Panel, Skeleton } from '../../components/ui/primitives';
import { KPIS } from '../../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts';
import { deltaTone, kpiText, money, signed, signedNum } from './format';
import { Missing } from './kit';
import { KpiLabel, NatureBadge } from './KpiInfo';
import type { Detail, KpiKey, Overview } from './types';

const GROUPS: Array<{ title: string; keys: KpiKey[] }> = [
  { title: 'Rythme de vente', keys: ['pickup1', 'pickup7', 'pickup30', 'pace', 'remaining'] },
  { title: 'Revenu net et total', keys: ['distributionCost', 'netRevpar', 'directShare', 'trevpar', 'goppar'] },
  { title: 'Comportement des clients', keys: ['leadTime', 'los', 'cancellation', 'noShow'] },
];
const SIGNED: KpiKey[] = ['pickup1', 'pickup7', 'pickup30', 'pace'];
/** Indicateurs secondaires : trois colonnes de lignes, pas une grille de tuiles. */
export const IndicatorsPanel: React.FC<{ overview: Overview; detail: Detail | null; detailError: string | null; onRetry: () => void; stale: boolean; className?: string }> = ({ overview, detail, detailError, onRetry, stale, className }) => {
  const cur = overview.currency, values = { ...overview.kpis, ...detail?.kpis };
  const extra = (k: KpiKey) => {
    if (k === 'pickup1' || k === 'pickup7' || k === 'pickup30') { const v = detail?.pickupRevenue[k.slice(6) as '1' | '7' | '30']; return v === null || v === undefined ? null : `${signed(v, (n) => money(n, cur))} de CA`; }
    return null;
  };
  return (
    <Panel className={className} title="Indicateurs de la période" subtitle="Touchez un nom pour voir la définition, le calcul et la source." bodyClassName="p-0">
      {detailError && <p role="alert" className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-2 text-sm text-rose-800 dark:border-slate-800 dark:text-rose-200">Une partie des indicateurs n’a pas pu être lue : {detailError}<button type="button" onClick={onRetry} className="font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet-500">Réessayer</button></p>}
      <div className={cx('grid divide-y divide-slate-100 transition-opacity md:grid-cols-3 md:divide-x md:divide-y-0 dark:divide-slate-800', stale && 'opacity-50')} aria-busy={stale}>
        {GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title} className="min-w-0 px-5 py-4 md:px-4 md:first:pl-5">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">{g.title}</h3>
            <dl className="mt-1.5">{g.keys.map((k) => { const v = values[k], sub = extra(k); return (
              <div key={k} className="flex flex-wrap items-start justify-between gap-x-3 py-1.5">
                <dt className="min-w-0 text-[13px] text-slate-600 dark:text-slate-300"><KpiLabel id={k} value={v} /></dt>
                <dd className={cx('text-right', v?.value === null && 'contents')}>{!v ? detailError ? <Missing compact reason={null} /> : <Skeleton className="h-5 w-16" /> : v.value === null ? <><span className="text-[13px] font-medium text-slate-500 dark:text-slate-400">Indisponible</span><span className="w-full text-left text-xs leading-snug text-slate-500 dark:text-slate-400">{v.reason}</span></> : <>
                  <span className={cx('text-sm font-semibold tabular-nums', SIGNED.includes(k) ? deltaTone(v.value, KPIS[k].higherIsBetter) : 'text-slate-900 dark:text-white')}>{SIGNED.includes(k) ? signedNum(v.value) : kpiText(k, v.value, cur)}</span>
                  {sub && <span className="block text-xs tabular-nums text-slate-500 dark:text-slate-400">{sub}</span>}
                  {k === 'pace' && overview.position.nights > 1 && v.note && <span className="block text-xs text-slate-500 dark:text-slate-400">{v.note.replace('nuits comparables sur', 'nuits sur')}</span>}
                  {v.nature !== 'observed' && <span className="mt-0.5 block"><NatureBadge value={v} /></span>}</>}</dd>
              </div>); })}</dl>
          </section>
        ))}
      </div>
    </Panel>
  );
};
