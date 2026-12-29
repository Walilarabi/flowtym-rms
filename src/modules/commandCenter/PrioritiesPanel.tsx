import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx, EmptyState, Panel } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';
import { asNavTab, navLabel, PriorityBadge, smallButton } from '../alerts/ui';
import { NATURE_LABELS } from '../../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts';
import { stamp } from './format';
import type { PriorityItem, Priorities } from './types';

const KIND: Record<PriorityItem['kind'], string> = { alert: 'Alerte', raise: 'Occasion de hausse', soft: 'Nuit à stimuler', recommendation: 'Recommandation', group: 'Groupe' };
const FIRST = 3;

const Item: React.FC<{ item: PriorityItem; onNavigate: ModuleViewProps['onNavigate'] }> = ({ item: i, onNavigate }) => {
  const tab = asNavTab(i.tab);
  return (
    <li className="px-5 py-3.5">
      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"><PriorityBadge value={i.priority} /><span>{KIND[i.kind]}</span></div>
      <h3 className="mt-1.5 text-sm font-semibold leading-snug text-slate-900 dark:text-white">{i.title}</h3>
      <p className="mt-1 text-[13px] leading-snug text-slate-600 dark:text-slate-300">{i.reason}</p>
      {i.figures.length > 0 && <dl className="mt-2 space-y-0.5 text-xs">{i.figures.slice(0, 4).map((f) => (
        <div key={f.label} className={cx('flex justify-between gap-x-3', f.value.length > 24 && 'flex-col')}><dt className="text-slate-500 dark:text-slate-400">{f.label}</dt><dd className="font-medium tabular-nums text-slate-800 dark:text-slate-100">{f.value}</dd></div>))}</dl>}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {tab && <button type="button" onClick={() => onNavigate(tab, i.from ? { from: i.from, to: i.to ?? i.from } : undefined)} aria-label={`Ouvrir ${navLabel(tab)} : ${i.title}`} className="-ml-1 inline-flex min-h-7 items-center gap-0.5 rounded px-1 text-[13px] font-semibold text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">Ouvrir {navLabel(tab)}<ChevronRight size={14} aria-hidden /></button>}
        <span className="text-xs text-slate-500 dark:text-slate-400" title={`${i.source}. ${NATURE_LABELS[i.nature]}.`}>{i.nature !== 'observed' && `${NATURE_LABELS[i.nature]}, `}{i.asOf ? stamp(i.asOf) : i.source}</span>
      </div>
    </li>
  );
};
export const PrioritiesPanel: React.FC<{ data: Priorities; checking: boolean; checkError: string | null; hotelWide: boolean; onNavigate: ModuleViewProps['onNavigate'] }> = ({ data, checking, checkError, hotelWide, onNavigate }) => {
  const [more, setMore] = useState(false), shown = more ? data.items : data.items.slice(0, FIRST), rest = data.items.length - FIRST;
  return (
    <Panel title="À traiter aujourd’hui" bodyClassName="p-0"
      subtitle={checking ? 'Vérification des alertes en cours.' : `${data.evaluatedAt ? `Alertes vérifiées le ${stamp(data.evaluatedAt)}` : 'Alertes jamais vérifiées pour cet hôtel'}, ${data.horizonDays} jours à venir${hotelWide ? ', hôtel entier' : ''}.`}>
      {checkError && <p role="alert" className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">La vérification n’a pas abouti : {checkError}. La liste date de la dernière réussie.</p>}
      {data.items.length === 0
        ? <EmptyState compact title="Rien à traiter" description={data.evaluatedAt ? 'Aucune alerte ouverte, aucune occasion de prix, aucune option à échéance.' : 'Aucune alerte n’a encore été calculée pour cet hôtel.'} action={<button type="button" className={smallButton} onClick={() => onNavigate('alerts')}>Ouvrir Alertes</button>} />
        : <ol className="divide-y divide-slate-100 dark:divide-slate-800">{shown.map((i) => <Item key={i.key} item={i} onNavigate={onNavigate} />)}</ol>}
      {(rest > 0 || data.total > data.items.length || data.opportunitiesUnavailable) && <div className="space-y-2 border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        {rest > 0 && <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className={cx(smallButton, 'w-full justify-center')}>{more ? 'Réduire la liste' : `Voir ${rest === 1 ? 'la suivante' : `les ${rest} suivantes`}`}</button>}
        {data.total > data.items.length && <p>{data.total - data.items.length === 1 ? 'Un autre point, moins urgent, se trouve dans son écran.' : `${data.total - data.items.length} autres points, moins urgents, se trouvent dans leurs écrans.`}</p>}
        {data.opportunitiesUnavailable && <p>Occasions de prix non calculées : {data.opportunitiesUnavailable}</p>}
      </div>}
    </Panel>
  );
};
