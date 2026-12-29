import React, { useRef, useState } from 'react';
import { PageHeader, cx } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import type { Overview } from './types';
import { Loaded } from './ui';
import { StrategiesTab } from './StrategiesTab';
import { SimulationTab } from './SimulationTab';
import { RestrictionsTab } from './RestrictionsTab';
import { OverbookingTab } from './OverbookingTab';

const TABS = [['strategies', 'Stratégies'], ['simulation', 'Recommandations simulées'], ['restrictions', 'Restrictions'], ['overbooking', 'Surréservation']] as const;
type Tab = typeof TABS[number][0];
export type TabProps = ModuleViewProps & { ov: Overview; reloadOverview: () => void };

function Content(props: ModuleViewProps) {
  const { supabase, hotel } = props;
  const [tab, setTab] = useState<Tab>('strategies');
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const overview = useLoad(() => hotelGet<Overview>(supabase, hotel.id, 'strategies'), [supabase, hotel.id]);
  const move = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex(([k]) => k === tab), n = TABS.length;
    const next = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (next === null) return;
    e.preventDefault(); setTab(TABS[next][0]); refs.current[TABS[next][0]]?.focus();
  };
  return (
    <div className="space-y-5 text-slate-900 dark:text-slate-100">
      <PageHeader eyebrow={hotel.name} title="Stratégies & restrictions"
        description="Objectifs tarifaires, restrictions de séjour et surréservation. Tout reste dans FLOWTYM : rien n'est transmis au PMS ni aux canaux." />
      <div role="tablist" aria-label="Sections du module" onKeyDown={move} className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
        {TABS.map(([k, label]) => (
          <button key={k} ref={(el) => { refs.current[k] = el; }} type="button" role="tab" id={`strat-tab-${k}`} aria-selected={tab === k} aria-controls="strat-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}
            className={cx('shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500',
              tab === k ? 'border-violet-600 text-violet-700 dark:border-violet-400 dark:text-violet-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white')}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="strat-panel" aria-labelledby={`strat-tab-${tab}`}>
        <Loaded state={overview} lines={8}>{(ov) => {
          const p: TabProps = { ...props, ov, reloadOverview: overview.reload };
          return tab === 'strategies' ? <StrategiesTab {...p} /> : tab === 'simulation' ? <SimulationTab {...p} /> : tab === 'restrictions' ? <RestrictionsTab {...p} /> : <OverbookingTab {...p} />;
        }}</Loaded>
      </div>
    </div>
  );
}

/** Changement d'hôtel : tout l'état saisi repart de zéro, aucune valeur ne passe d'un hôtel à l'autre. */
export default function StrategiesView(props: ModuleViewProps) {
  return <Content key={props.hotel.id} {...props} />;
}
