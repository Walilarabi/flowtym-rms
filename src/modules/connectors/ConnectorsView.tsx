import React, { useState } from 'react';
import { EmptyState, PageHeader, Panel, Skeleton, buttonClass, cx } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { FeedsPanel } from './FeedsPanel';
import { JobsPanel } from './JobsPanel';
import { ProvidersPanel } from './ProvidersPanel';
import { SimulationPanel } from './SimulationPanel';
import type { Overview } from './connectorsApi';

type Tab = 'providers' | 'feeds' | 'simulate' | 'jobs';
const TABS: Array<[Tab, string]> = [['providers', 'Fournisseurs'], ['feeds', 'Flux et fraîcheur'], ['simulate', 'Simuler'], ['jobs', 'Jobs']];

export default function ConnectorsView({ supabase, hotel, onNavigate, showToast }: ModuleViewProps) {
  const [tab, setTab] = useState<Tab>('providers');
  const o = useLoad(() => hotelGet<Overview>(supabase, hotel.id, 'connectors/overview'), [supabase, hotel.id]);
  const d = o.data;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Connecteurs PMS / CM" description="État vérifié de chaque fournisseur, essais sur données synthétiques et fraîcheur des flux."
        actions={<button className={buttonClass.secondary} disabled={o.loading} onClick={o.reload}>Actualiser</button>} />
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">Aucun PMS ni channel manager n'est connecté. Les échanges de cet écran sont des simulations : aucun appel externe, aucune donnée de l'hôtel modifiée.</p>
      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800" aria-label="Vues des connecteurs">
        {TABS.map(([id, label]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', tab === id ? 'border-violet-600 text-violet-700 dark:text-violet-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{label}</button>)}
      </nav>
      {o.error ? <Panel><EmptyState title="Connecteurs indisponibles" description={o.error} action={<button className={buttonClass.secondary} onClick={o.reload}>Réessayer</button>} /></Panel>
        : !d ? <div role="status" aria-label="Chargement"><Skeleton className="h-96" /></div> : (
          <div key={hotel.id}>
            {tab === 'providers' && <ProvidersPanel data={d} />}
            {tab === 'feeds' && <FeedsPanel data={d} onImport={() => onNavigate('sources')} />}
            {tab === 'simulate' && (d.canManage ? <SimulationPanel supabase={supabase} hotelId={hotel.id} data={d} onDone={() => { o.reload(); setTab('jobs'); }} showToast={showToast} /> : <Panel><EmptyState title="Lecture seule" description="Lancer une simulation demande un rôle revenue manager ou administrateur." /></Panel>)}
            {tab === 'jobs' && <JobsPanel supabase={supabase} hotelId={hotel.id} data={d} onDone={o.reload} showToast={showToast} />}
          </div>
        )}
    </div>
  );
}
