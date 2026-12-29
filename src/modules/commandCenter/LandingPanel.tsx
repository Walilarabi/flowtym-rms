import React from 'react';
import { ChevronRight } from 'lucide-react';
import { cx, Panel } from '../../components/ui/primitives';
import type { NavTab } from '../../components/layout/Sidebar';
import { capital, deltaTone, money, monthLong, num, pct, signed, signedPct } from './format';
import { Missing } from './kit';
import { KpiLabel } from './KpiInfo';
import type { Landing, LandingMonth, LandingVariance } from './types';

const Gap: React.FC<{ id: 'budgetVariance' | 'lastYearVariance'; label: string; month: LandingMonth; v: LandingVariance | null; currency: string }> = ({ id, label, month, v, currency }) => {
  const k = month.kpis[id];
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <dt className="text-[13px] text-slate-600 dark:text-slate-300"><KpiLabel id={id} value={k} label={label} /></dt>
      <dd className="text-right">{v ? <><span className={cx('whitespace-nowrap text-sm font-semibold tabular-nums', deltaTone(v.revenue))}>{signed(v.revenue, (n) => money(n, currency))}</span><span className="block whitespace-nowrap text-xs tabular-nums text-slate-500 dark:text-slate-400">{signedPct(v.revenuePct)}, soit {signed(v.rooms, (n) => num(n))} nuitées</span></> : <Missing compact reason={k?.reason} />}</dd>
    </div>
  );
};
/** Fin de mois : mêmes chiffres que l'écran Budget & atterrissage. */
export const LandingPanel: React.FC<{ data: Landing; hotelWide: boolean; onNavigate: (tab: NavTab) => void }> = ({ data, hotelWide, onNavigate }) => (
  <Panel title="Fin de mois" subtitle={`CA hébergement attendu, hors taxes${hotelWide ? ', hôtel entier' : ''}.`} bodyClassName="p-0">
    <div className="divide-y divide-slate-100 dark:divide-slate-800">
      {data.months.map((m) => {
        const k = m.kpis.monthLanding, known = k && k.value !== null, spread = m.low?.revenue != null && m.high?.revenue != null && m.high.revenue - m.low.revenue > 1;
        return (
          <section key={m.month} className="px-5 py-3.5" aria-label={monthLong(m.month)}>
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-[13px] font-medium text-slate-600 dark:text-slate-300"><KpiLabel id="monthLanding" value={k} label={capital(monthLong(m.month))} /></h3>
              {known && <p className="whitespace-nowrap text-xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">{money(k.value, data.currency)}</p>}
            </div>
            {known ? <p className="text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">{spread ? `Entre ${money(m.low!.revenue, data.currency)} et ${money(m.high!.revenue, data.currency)}` : 'Prévision'}, occupation {pct(m.landing.occupancyPct)}</p> : <div className="mt-1"><Missing reason={k?.reason} /></div>}
            <dl className="mt-1"><Gap id="budgetVariance" label="Face au budget" month={m} v={m.variances.budget} currency={data.currency} /><Gap id="lastYearVariance" label="Face à N-1" month={m} v={m.variances.lastYear} currency={data.currency} /></dl>
          </section>
        );
      })}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-2.5 dark:border-slate-800">
      <span className="text-xs text-slate-500 dark:text-slate-400">{data.budgetLabel ?? 'Aucun budget saisi'}</span>
      <button type="button" onClick={() => onNavigate('budgets')} className="-mr-1 inline-flex min-h-7 items-center gap-0.5 rounded px-1 text-[13px] font-semibold text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">Détail du budget<ChevronRight size={14} aria-hidden /></button>
    </div>
  </Panel>
);
