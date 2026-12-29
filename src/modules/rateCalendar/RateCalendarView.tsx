import React, { useState } from 'react';
import { cx, PageHeader } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';
import CalendarTab from './CalendarTab';
import HistoryTab from './HistoryTab';
import PlansTab from './PlansTab';
import PublicationTab from './PublicationTab';

const TABS = [['calendar', 'Calendrier'], ['plans', 'Plans tarifaires'], ['history', 'Historique'], ['publication', 'Préparation publication']] as const;
type Tab = (typeof TABS)[number][0];

export default function RateCalendarView(props: ModuleViewProps) {
  const [tab, setTab] = useState<Tab>('calendar');
  const move = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const next = TABS[(TABS.findIndex(([t]) => t === tab) + step + TABS.length) % TABS.length][0];
    setTab(next);
    document.getElementById(`rc-tab-${next}`)?.focus();
  };
  const View = { calendar: CalendarTab, plans: PlansTab, history: HistoryTab, publication: PublicationTab }[tab];
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={props.hotel.name} title="Calendrier tarifaire" description="Tarifs, restrictions et plans décidés dans Flowtym. Aucun canal n'est connecté : rien n'est envoyé." />
      <div role="tablist" aria-label="Sections du calendrier tarifaire" onKeyDown={move} className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
        {TABS.map(([id, label]) => (
          <button key={id} id={`rc-tab-${id}`} role="tab" type="button" aria-selected={tab === id} aria-controls="rc-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', tab === id ? 'border-violet-600 text-violet-700 dark:text-violet-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{label}</button>
        ))}
      </div>
      <div id="rc-panel" role="tabpanel" aria-labelledby={`rc-tab-${tab}`}><View key={props.hotel.id} {...props} /></div>
    </div>
  );
}
