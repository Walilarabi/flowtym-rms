import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, buttonClass, cx, EmptyState, KpiTile, PageHeader, Panel } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { dateFr, LoadError, LoadingBlock, money, num, ScrollTable, Segmented, table } from '../commercial/ui';
import { GroupEditor } from './GroupEditor';
import { OPEN, PROPOSAL, STATUS, type ListResponse, type ListRow } from './model';

const FILTERS = { open: 'En cours', confirmed: 'Confirmés', closed: 'Clos', all: 'Tous' } as const;
type Filter = keyof typeof FILTERS;
const matches = (r: ListRow, f: Filter) => f === 'all' || (f === 'open' ? OPEN.includes(r.status) : f === 'confirmed' ? r.status === 'confirmed' : !OPEN.includes(r.status) && r.status !== 'confirmed');
const DEADLINE = { option: "Fin d'option", cutoff: 'Liste des chambres', release: 'Rétrocession' };
const deadlineText = (days: number) => days < 0 ? `dépassée de ${-days} j` : days === 0 ? "aujourd'hui" : `dans ${days} j`;

export default function GroupsView({ supabase, hotel, showToast }: ModuleViewProps) {
  const { data, loading, error, reload } = useLoad(() => hotelGet<ListResponse>(supabase, hotel.id, 'groups'), [supabase, hotel.id]);
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const [filter, setFilter] = useState<Filter>('open');
  const requests = data?.requests ?? [];
  const pending = requests.filter((r) => OPEN.includes(r.status));
  const urgent = requests.flatMap((r) => r.deadlines.filter((d) => d.days <= 7 && (d.kind === 'option' || d.days >= 0)).map((d) => ({ ...d, request: r }))).sort((a, b) => a.days - b.days);
  const rows = requests.filter((r) => matches(r, filter));
  const nights = (list: ListRow[]) => list.reduce((s, r) => s + r.room_nights, 0);
  const upcoming = requests.filter((r) => r.status === 'confirmed' && r.departure > (data?.today ?? ''));
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Groupes et déplacement" description="Ce qu'un groupe rapporte vraiment, une fois déduits les clients individuels qu'il empêche de loger."
        actions={!open && data && <button type="button" className={buttonClass.primary} onClick={() => setOpen({ id: null })}><Plus size={16} aria-hidden /> Nouvelle demande</button>} />
      {error ? <LoadError message={error} onRetry={reload} /> : !data ? <LoadingBlock label="Chargement des groupes" /> : open ? (
        <GroupEditor supabase={supabase} hotel={hotel} showToast={showToast} id={open.id} list={data} onClose={() => { setOpen(null); reload(); }} onSaved={(id) => setOpen({ id })} />
      ) : <>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <KpiTile label="Dossiers en cours" value={num(pending.length)} hint={`${num(nights(pending))} nuitées demandées`} />
          <KpiTile label="En option" value={num(pending.filter((r) => r.status === 'option').length)} hint={`${num(nights(pending.filter((r) => r.status === 'option')))} nuitées bloquées`} />
          <KpiTile label="Échéances sous 7 jours" value={num(urgent.length)} hint="Options expirées comprises" />
          <KpiTile label="Confirmés à venir" value={num(upcoming.length)} hint={`${num(nights(upcoming))} nuitées`} />
        </div>
        {urgent.length > 0 && <Panel title="Échéances proches" bodyClassName="px-5 py-2"><ul className="divide-y divide-slate-100 dark:divide-slate-800">{urgent.map((u) => (
          <li key={`${u.request.id}${u.kind}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <button type="button" className="min-w-0 text-left font-medium text-violet-700 hover:underline dark:text-violet-300" onClick={() => setOpen({ id: u.request.id })}>{u.request.name}</button>
            <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">{DEADLINE[u.kind]} le {dateFr(u.date)} <Badge tone={u.days < 0 ? 'negative' : 'warning'}>{deadlineText(u.days)}</Badge></span>
          </li>))}</ul></Panel>}
        <Panel title="Dossiers" subtitle={loading ? 'Actualisation…' : `${num(rows.length)} affiché(s)`} bodyClassName="p-0"
          actions={<Segmented label="Filtrer les dossiers" value={filter} onChange={setFilter} options={(Object.keys(FILTERS) as Filter[]).map((id) => ({ id, label: FILTERS[id] }))} />}>
          {rows.length === 0 ? <EmptyState title={requests.length ? 'Aucun dossier dans ce filtre' : 'Aucune demande de groupe'} description={requests.length ? undefined : 'Saisissez une demande : l’analyse compare le groupe aux clients individuels attendus nuit par nuit.'}
            action={requests.length ? undefined : <button type="button" className={buttonClass.secondary} onClick={() => setOpen({ id: null })}>Saisir une demande</button>} /> : (
            <ScrollTable label="Dossiers de groupes">
              <thead><tr>{['Dossier', 'Statut', 'Séjour', 'Nuitées', 'Max / nuit', 'Tarif', "Fin d'option", 'Dernière analyse', 'Décision'].map((h, i) => <th key={h} scope="col" className={i > 2 && i < 6 ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
              <tbody>{rows.map((r) => <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <th scope="row" className={table.rowHead}><button type="button" className="text-left font-medium text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300" onClick={() => setOpen({ id: r.id })}>{r.name}</button>{r.reference && <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{r.reference}</span>}</th>
                <td className={cx(table.td, '!text-left')}><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>{r.in_pms && <span className="ml-1 text-xs text-slate-500">au PMS</span>}</td>
                <td className={cx(table.td, '!text-left')}>{dateFr(r.arrival)} au {dateFr(r.departure)}</td>
                <td className={table.td}>{num(r.room_nights)}</td><td className={table.td}>{num(r.peak_rooms)}</td>
                <td className={table.td}>{money(r.decided_rate ?? r.proposed_rate, r.currency, 2)}</td>
                <td className={cx(table.td, '!text-left')}>{dateFr(r.option_date)}</td>
                <td className={cx(table.td, '!text-left')}>{r.analysis ? <>{PROPOSAL[r.analysis.proposal].label}{r.analysis.targetRate !== null && ` à ${money(r.analysis.targetRate, r.currency)}`}<span className="block text-xs text-slate-500 dark:text-slate-400">{r.analysis.current ? dateFr(r.analysis.createdAt) : 'à relancer, le dossier a changé'}</span></> : 'Non analysé'}</td>
                <td className={cx(table.td, '!text-left')}>{r.decision ? { accept: 'Acceptée', negotiate: 'Renégociation', decline: 'Refusée' }[r.decision] : 'En attente'}</td></tr>)}</tbody>
            </ScrollTable>)}
        </Panel>
      </>}
    </div>
  );
}
