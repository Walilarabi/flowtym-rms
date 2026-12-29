import React, { useEffect, useState } from 'react';
import { CalendarPlus, ChevronRight } from 'lucide-react';
import { Badge, buttonClass, EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import { ErrorPanel, Field, fmtDate, inputClass, LoadingPanel, Modal, useAction } from '../alerts/ui';
import type { ModuleViewProps } from '../types';
import { MeetingDetailView } from './MeetingDetailView';
import { CADENCE, type Cadence, type MeetingsResponse } from './types';

const HORIZON: Record<Cadence, string> = { daily: 'Hier, ce soir, 7 et 30 prochaines nuits.', weekly: '7 dernières nuits, 7 et 30 prochaines, mois en cours et deux suivants.', monthly: 'Mois précédent, mois en cours et trois suivants.' };

const CreateMeeting: React.FC<ModuleViewProps & { today: string; onClose: () => void; onCreated: (id: string) => void }> = ({ supabase, hotel, showToast, today, onClose, onCreated }) => {
  const [cadence, setCadence] = useState<Cadence>('weekly'), [date, setDate] = useState(today), [title, setTitle] = useState(''), [participants, setParticipants] = useState(''), { busy, run, error } = useAction(showToast);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); let id = '';
    if (!await run(async () => { id = (await hotelPost<{ id: string }>(supabase, hotel.id, 'meetings', { cadence, date, title, participants })).id; })) return;
    // Un échec de préparation laisse la réunion créée : le bouton « Préparer » permet de reprendre.
    await run(() => hotelPost(supabase, hotel.id, `meetings/${id}/prepare`, { version: 1 }), 'Réunion créée, chiffres figés');
    onCreated(id);
  };
  return <Modal error={error} title="Nouvelle réunion" onClose={onClose} footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" form="create-meeting" disabled={busy} className={buttonClass.primary}>{busy ? 'Préparation…' : 'Créer et préparer'}</button></>}>
    <form id="create-meeting" onSubmit={create} className="space-y-4">
      <Field label="Rythme" hint={HORIZON[cadence]}>{(id, h) => <select id={id} aria-describedby={h} className={inputClass} value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>{(Object.keys(CADENCE) as Cadence[]).map((c) => <option key={c} value={c}>{CADENCE[c]}</option>)}</select>}</Field>
      <Field label="Date de la réunion">{(id) => <input id={id} type="date" required className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
      <Field label="Titre (facultatif)">{(id) => <input id={id} maxLength={160} className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
      <Field label="Participants (facultatif)">{(id) => <input id={id} maxLength={500} className={inputClass} value={participants} onChange={(e) => setParticipants(e.target.value)} />}</Field>
    </form></Modal>;
};

export default function MeetingsView(props: ModuleViewProps) {
  const { supabase, hotel } = props;
  const [selected, setSelected] = useState<string | null>(null), [creating, setCreating] = useState(false);
  const { data, error, reload } = useLoad(() => hotelGet<MeetingsResponse>(supabase, hotel.id, 'meetings'), [hotel.id]);
  useEffect(() => { setSelected(null); setCreating(false); }, [hotel.id]);
  if (selected) return <MeetingDetailView key={selected} {...props} meetingId={selected} onBack={() => { setSelected(null); reload(); }} />;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={hotel.name} title="Revenue Meeting" description={data ? `${data.openActions ?? 'n. d.'} action(s) ouverte(s) sur l'ensemble des réunions.` : undefined}
        actions={data?.canManage && <button type="button" className={buttonClass.primary} onClick={() => setCreating(true)}><CalendarPlus size={15} />Nouvelle réunion</button>} />
      {error ? <ErrorPanel message={error} onRetry={reload} /> : !data ? <LoadingPanel label="Chargement des réunions" /> : (
        <Panel bodyClassName="p-0">{data.meetings.length ? <ul className="divide-y divide-slate-100 dark:divide-slate-800">{data.meetings.map((m) => (
          <li key={m.id}><button type="button" onClick={() => setSelected(m.id)} className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800/50">
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-900 dark:text-white">{m.title}</span><span className="text-xs text-slate-600 dark:text-slate-400">{fmtDate(m.meeting_date)}, {CADENCE[m.cadence].toLowerCase()}</span></span>
            <Badge tone={m.status === 'closed' ? 'neutral' : 'accent'}>{m.status === 'closed' ? 'Clôturée' : m.status === 'prepared' ? 'Préparée' : 'À préparer'}</Badge><ChevronRight size={16} aria-hidden className="shrink-0 text-slate-400" /></button></li>))}</ul>
          : <EmptyState title="Aucune réunion" description={data.canManage ? 'Créez la première : les chiffres et les sujets à traiter sont relevés automatiquement.' : 'Un revenue manager ou un administrateur peut créer une réunion.'} />}</Panel>)}
      {creating && data && <CreateMeeting {...props} today={data.today} onClose={() => { setCreating(false); reload(); }} onCreated={(id) => { setCreating(false); setSelected(id); }} />}
    </div>
  );
}
