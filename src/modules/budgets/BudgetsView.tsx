import React, { useState } from 'react';
import { PageHeader } from '../../components/ui/primitives';
import type { ModuleViewProps } from '../types';
import { inputClass, Segmented } from '../commercial/ui';
import { BudgetEditor } from './BudgetEditor';
import { LandingPanel } from './LandingPanel';

type Tab = 'landing' | 'budget';
type View = 'year' | 'rolling';
export default function BudgetsView({ supabase, hotel, showToast }: ModuleViewProps) {
  const current = new Date().getFullYear();
  const [tab, setTab] = useState<Tab>('landing');
  const [view, setView] = useState<View>('year');
  const [year, setYear] = useState(current);
  const [dirty, setDirty] = useState(false);
  const leave = () => !dirty || window.confirm('Des modifications du budget ne sont pas enregistrées. Continuer ?');
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Budget et atterrissage" description="Où finira chaque mois, face au budget, à la dernière reprévision et aux années passées."
        actions={<>
          {tab === 'landing' && <Segmented<View> label="Période" value={view} onChange={setView} options={[{ id: 'year', label: 'Exercice' }, { id: 'rolling', label: '12 mois glissants' }]} />}
          {(tab === 'budget' || view === 'year') && <select aria-label="Exercice" className={`${inputClass} !w-24`} value={year} onChange={(e) => { if (leave()) { setDirty(false); setYear(Number(e.target.value)); } }}>
            {[-2, -1, 0, 1, 2].map((d) => <option key={d} value={current + d}>{current + d}</option>)}</select>}
        </>} />
      <Segmented<Tab> label="Vue" value={tab} onChange={(t) => { if (leave()) { setDirty(false); setTab(t); } }} options={[{ id: 'landing', label: 'Atterrissage' }, { id: 'budget', label: 'Budget et reprévisions' }]} />
      {tab === 'landing' ? <LandingPanel key={`${hotel.id}-${view}-${year}`} supabase={supabase} hotelId={hotel.id} view={view} year={year} onOpenBudget={() => setTab('budget')} />
        : <BudgetEditor key={`${hotel.id}-${year}`} supabase={supabase} hotelId={hotel.id} year={year} showToast={showToast} onDirty={setDirty} />}
    </div>
  );
}
