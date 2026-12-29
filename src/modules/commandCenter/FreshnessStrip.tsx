import React from 'react';
import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import { cx, Skeleton } from '../../components/ui/primitives';
import { asNavTab, navLabel, smallButton } from '../alerts/ui';
import type { NavTab } from '../../components/layout/Sidebar';
import { age, dayTick } from './format';
import type { Freshness, FreshSource } from './types';
import type { Block } from './useBlock';

const STATE = {
  fresh: { icon: CircleCheck, text: 'À jour', tone: 'text-emerald-600 dark:text-emerald-400' },
  stale: { icon: CircleAlert, text: 'Ancien', tone: 'text-amber-600 dark:text-amber-400' },
  missing: { icon: CircleX, text: 'Absent', tone: 'text-rose-600 dark:text-rose-400' },
} as const;
const when = (s: FreshSource) => s.state === 'missing' ? 'absent' : s.key === 'budget' ? 'mois en cours' : s.key === 'history' ? `au ${dayTick(s.through as string)}` : age(s.ageHours as number);

/** Une ligne, quatre sources : état en toutes lettres, âge, et l'écran où corriger. */
export const FreshnessStrip: React.FC<{ block: Block<Freshness>; onNavigate: (tab: NavTab) => void }> = ({ block, onNavigate }) => {
  if (block.error) return <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-slate-600 dark:text-slate-300">Fraîcheur des données illisible : {block.error}<button type="button" className={smallButton} onClick={block.reload}>Réessayer</button></p>;
  if (!block.data) return <div role="status"><span className="sr-only">Lecture de la fraîcheur des données</span><Skeleton className="h-9 w-full max-w-3xl" /></div>;
  return (
    <ul aria-label="Fraîcheur des données" className="grid grid-cols-2 gap-x-1 xl:-mx-2.5 xl:flex xl:flex-wrap">
      {block.data.sources.map((s) => {
        const st = STATE[s.state], Icon = st.icon, tab = asNavTab(s.tab);
        const body = <><Icon size={15} aria-hidden className={cx('shrink-0', st.tone)} /><span className="font-medium text-slate-800 dark:text-slate-100">{s.label}</span><span className="sr-only">{st.text},</span><span className="truncate text-slate-600 dark:text-slate-300">{when(s)}</span>
          {s.state !== 'fresh' && <span className="ml-auto shrink-0 font-semibold text-violet-700 underline-offset-2 group-hover:underline xl:ml-1 dark:text-violet-300">{s.key === 'budget' ? 'Saisir' : s.key === 'compset' ? 'Relever' : 'Importer'}</span>}</>;
        const cls = 'group flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-lg px-1 text-left text-[13px] xl:px-2.5';
        return <li key={s.key} className="min-w-0">{tab
          ? <button type="button" onClick={() => onNavigate(tab)} title={`${s.detail} Ouvrir ${navLabel(tab)}.`} aria-describedby={`fresh-${s.key}`} className={cx(cls, 'hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800')}>{body}<span id={`fresh-${s.key}`} className="sr-only">{s.detail} Ouvre {navLabel(tab)}.</span></button>
          : <span className={cls} title={s.detail}>{body}</span>}</li>;
      })}
    </ul>
  );
};
