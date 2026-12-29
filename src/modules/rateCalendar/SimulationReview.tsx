import React, { useState } from 'react';
import { Badge, buttonClass, cx, EmptyState } from '../../components/ui/primitives';
import { formatDateLong } from '../../components/planning/planningUi';
import type { Config, SimLine, SimSummary } from './types';
import { money, muted, restrictionTags, span, td, th } from './calendarUi';

const KIND = { direct: 'Demandé', derived_plan: 'Plan dérivé', derived_category: 'Écart de typologie' };
const tagsText = (x: SimLine['after']) => restrictionTags(x).map((t) => t.text).join(', ') || 'aucune';
const PAGE = 100;

/** Lignes avant / après d'un lot, simulé ou déjà appliqué. */
export const LinesTable: React.FC<{ lines: SimLine[]; config: Pick<Config, 'roomTypes' | 'plans'>; currency: string }> = ({ lines, config, currency }) => {
  const [filter, setFilter] = useState<'all' | 'changed' | 'blocked' | 'derived'>('all'), [limit, setLimit] = useState(PAGE);
  const room = new Map(config.roomTypes.map((r) => [r.id, r.code])), plan = new Map(config.plans.map((p) => [p.id, p.code]));
  const counts = { all: lines.length, changed: lines.filter((l) => !l.blocked).length, blocked: lines.filter((l) => l.blocked).length, derived: lines.filter((l) => l.kind !== 'direct').length };
  const shown = lines.filter((l) => filter === 'all' || (filter === 'blocked' ? l.blocked : filter === 'changed' ? !l.blocked : l.kind !== 'direct'));
  const right = cx(td, 'whitespace-nowrap text-right tabular-nums');
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Filtrer les lignes" className="flex flex-wrap gap-1">{([['all', 'Toutes'], ['changed', 'Modifiées'], ['blocked', 'Bloquées'], ['derived', 'Effet dérivé']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setLimit(PAGE); }} className={cx('rounded-lg px-2.5 py-1.5 text-xs font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-violet-500', filter === k ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}>{l} {counts[k]}</button>)}</div>
      {!shown.length ? <EmptyState compact title="Aucune ligne dans ce filtre" /> : <div className="relative max-h-[24rem] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800"><table className="w-full min-w-[44rem]">
        <caption className="sr-only">Tarifs et restrictions avant et après</caption>
        <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="border-b border-slate-200 dark:border-slate-800"><th scope="col" className={th}>Nuit</th><th scope="col" className={th}>Typologie</th><th scope="col" className={th}>Plan</th><th scope="col" className={cx(th, 'text-right')}>Avant</th><th scope="col" className={cx(th, 'text-right')}>Après</th><th scope="col" className={cx(th, 'text-right')}>Écart</th><th scope="col" className={th}>Restrictions après</th><th scope="col" className={th}>Résultat</th></tr></thead>
        <tbody>{shown.slice(0, limit).map((l) => { const delta = l.before.rate !== null && l.after.rate !== null ? l.after.rate - l.before.rate : null, restr = tagsText(l.after); return (
          <tr key={`${l.roomTypeId}${l.ratePlanId}${l.stayDate}`} className={cx('border-b border-slate-100 last:border-0 dark:border-slate-800', l.blocked && 'bg-rose-50/60 dark:bg-rose-950/20')}>
            <th scope="row" className={cx(td, 'whitespace-nowrap text-left font-medium')}>{formatDateLong(l.stayDate)}</th><td className={td}>{room.get(l.roomTypeId) ?? '—'}</td><td className={td}>{plan.get(l.ratePlanId) ?? '—'}</td>
            <td className={right}>{money(l.before.rate, currency)}</td><td className={cx(right, 'font-semibold', l.blocked && 'line-through')}>{money(l.after.rate, currency)}</td><td className={right}>{delta === null ? '—' : `${delta > 0 ? '+' : ''}${money(delta, currency)}`}</td>
            <td className={cx(td, 'text-xs')}>{restr}{restr !== tagsText(l.before) && <span className="block text-slate-500">avant : {tagsText(l.before)}</span>}</td>
            <td className={cx(td, 'max-w-60 text-xs')}>{l.blocked ? <><Badge tone="negative">Bloquée</Badge><span className="mt-0.5 block">{l.blocked.message}</span></> : <>{KIND[l.kind] ?? '—'}{l.warning && <span className="mt-0.5 block text-amber-800 dark:text-amber-200">{l.warning}</span>}</>}</td>
          </tr>); })}</tbody>
      </table></div>}
      {shown.length > limit && <button type="button" className={buttonClass.link} onClick={() => setLimit(limit + 500)}>Afficher plus ({(shown.length - limit).toLocaleString('fr-FR')} lignes restantes)</button>}
    </div>
  );
};

export const SummaryLine: React.FC<{ summary: SimSummary; currency: string; applied?: boolean }> = ({ summary: s, currency, applied }) => (
  <div className="space-y-2">
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([[applied ? 'Modifiées' : 'À modifier', s.changed], ['Bloquées', s.blocked ?? 0], ['Déjà à ce niveau', s.unchanged ?? 0], ['Dont plans et typologies dérivés', s.derived ?? 0]] as const).map(([l, v]) => <div key={l}><dt className={muted}>{l}</dt><dd className="text-xl font-semibold tabular-nums">{v.toLocaleString('fr-FR')}</dd></div>)}</dl>
    {s.from && <p className={muted}>Nuits : {span(s.from, s.to)}.</p>}
    {s.hypothesis?.amount != null && <p className="text-sm">Hypothèse de revenu : <strong className="tabular-nums">{s.hypothesis.amount > 0 ? '+' : ''}{money(Math.round(s.hypothesis.amount), currency)}</strong> si la demande restante prévue se réalise sans changer avec le prix. Ce n'est pas une prévision.</p>}
  </div>
);
