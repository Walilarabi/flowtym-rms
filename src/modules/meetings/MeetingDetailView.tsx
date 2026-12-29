import React, { useEffect, useState } from 'react';
import { ArrowLeft, FileDown, Lock, RefreshCw } from 'lucide-react';
import { buttonClass, cx, EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import { ErrorPanel, Field, fmtDate, fmtStamp, inputClass, LoadingPanel, Modal, Notice, useAction } from '../alerts/ui';
import type { ModuleViewProps } from '../types';
import { ActionList, DecisionsAndActions } from './ActionPlan';
import { SnapshotSections } from './SnapshotSections';
import { CADENCE, type MeetingDetail } from './types';

export const MeetingDetailView: React.FC<ModuleViewProps & { meetingId: string; onBack: () => void }> = ({ meetingId, onBack, ...props }) => {
  const { supabase, hotel, showToast, onNavigate } = props;
  const { data, error, reload } = useLoad(() => hotelGet<MeetingDetail>(supabase, hotel.id, `meetings/${meetingId}`), [hotel.id, meetingId]);
  const [notes, setNotes] = useState(''), [participants, setParticipants] = useState(''), [loaded, setLoaded] = useState(false), [closing, setClosing] = useState(false), [addendum, setAddendum] = useState(''), { busy, run, error: actionError, clearError } = useAction(showToast);
  const m = data?.meeting;
  // Premier chargement seulement : une relecture n'écrase pas une saisie en cours.
  useEffect(() => { if (m && !loaded) { setNotes(m.notes ?? ''); setParticipants(m.participants ?? ''); setLoaded(true); } }, [m, loaded]);
  const back = <button type="button" className={buttonClass.secondary} onClick={onBack}><ArrowLeft size={15} />Toutes les réunions</button>;
  if (error) return <div className="space-y-5">{back}<ErrorPanel message={error} onRetry={reload} /></div>;
  if (!data || !m) return <div className="space-y-5">{back}<LoadingPanel label="Chargement de la réunion" /></div>;
  const closed = m.status === 'closed', edit = data.canManage && !closed, dirty = loaded && (notes !== (m.notes ?? '') || participants !== (m.participants ?? ''));
  const post = async (path: string, body: Record<string, unknown>, done: string) => { const okay = await run(() => hotelPost(supabase, hotel.id, `meetings/${meetingId}/${path}`, { version: m.version, ...body }), done); if (okay) reload(); return okay; };
  const pdf = () => run(async () => { const { buildMinutesPdf } = await import('./minutesPdf'); buildMinutesPdf(data, hotel.name, new Date().toISOString()).save(`compte-rendu-${m.meeting_date}-${m.cadence}.pdf`); }, 'Compte rendu généré');
  const common = { supabase, hotel, showToast, team: data.team, onChanged: reload };
  return (
    <div className="space-y-5">
      {back}
      <PageHeader eyebrow={hotel.name} title={m.title} description={<>{CADENCE[m.cadence]}, {fmtDate(m.meeting_date)}. {closed ? `Clôturée le ${fmtStamp(m.closed_at)}${m.closedByName ? ` par ${m.closedByName}` : ''}.` : m.status === 'prepared' ? 'Préparée, non clôturée.' : 'À préparer.'}</>}
        actions={<><button type="button" disabled={busy || dirty} className={buttonClass.secondary} onClick={pdf}><FileDown size={15} />PDF</button>
          {edit && <><button type="button" disabled={busy} className={data.snapshot ? buttonClass.secondary : buttonClass.primary} onClick={() => post('prepare', {}, 'Chiffres figés')}><RefreshCw size={15} className={cx(busy && 'animate-spin motion-reduce:animate-none')} />{data.snapshot ? 'Recalculer' : 'Préparer l\'ordre du jour'}</button>
            <button type="button" disabled={busy || dirty || !data.snapshot} className={buttonClass.primary} onClick={() => { clearError(); setClosing(true); }}><Lock size={15} />Clôturer</button></>}</>} />
      {dirty && <Notice tone="warning">Notes non enregistrées : enregistrez-les avant d'éditer le PDF ou de clôturer.</Notice>}
      {closed && <Notice>Réunion clôturée : chiffres, notes et décisions sont figés. Une correction s'ajoute en addendum ; le statut des actions reste modifiable.</Notice>}
      {data.snapshot ? <SnapshotSections snapshot={data.snapshot} onNavigate={onNavigate} /> : <Panel><EmptyState title="Ordre du jour à préparer" description={edit ? 'La préparation relève les positions, le pickup, l\'avance sur N-1, les alertes, les recommandations, le budget et les événements, puis fige ces chiffres.' : 'Aucun chiffre figé pour cette réunion.'} /></Panel>}
      <Panel title="Suivi des réunions précédentes" subtitle="Actions ouvertes, ou mises à jour depuis moins de 45 jours"><ActionList {...common} actions={data.followUp} canManage={data.canManage} empty="Aucune action à suivre." /></Panel>
      <DecisionsAndActions {...common} meetingId={meetingId} decisions={data.closing?.decisions ?? data.decisions} actions={data.actions} closingActions={data.closing?.actions} closed={closed} canManage={data.canManage} />
      <Panel title="Participants et notes" actions={edit && <button type="button" disabled={busy || !dirty} className={buttonClass.primary} onClick={() => post('notes', { notes, participants }, 'Notes enregistrées')}>Enregistrer</button>}>
        {edit ? <div className="space-y-3"><Field label="Participants">{(id) => <input id={id} maxLength={500} className={inputClass} value={participants} onChange={(e) => setParticipants(e.target.value)} />}</Field><Field label="Notes">{(id) => <textarea id={id} rows={6} maxLength={20000} className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field></div>
          : <div className="space-y-2 text-sm text-slate-800 dark:text-slate-200"><p><span className="font-medium">Participants</span> : {m.participants || 'non renseignés'}</p><p className="whitespace-pre-wrap">{m.notes || 'Aucune note.'}</p></div>}
      </Panel>
      {closed && <Panel title="Addenda" subtitle="Datés et signés, non modifiables">
        {data.addenda.length ? <ul className="space-y-3">{data.addenda.map((a) => <li key={a.id} className="text-sm text-slate-800 dark:text-slate-200"><p className="whitespace-pre-wrap">{a.body}</p><p className="text-xs text-slate-500 dark:text-slate-400">{fmtStamp(a.created_at)}{a.authorName ? `, ${a.authorName}` : ''}</p></li>)}</ul> : <p className="text-sm text-slate-600 dark:text-slate-400">Aucun addendum.</p>}
        {data.canManage && <form className="mt-4 max-w-2xl space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await post('addenda', { body: addendum }, 'Addendum ajouté')) setAddendum(''); }}><Field label="Nouvel addendum">{(id) => <textarea id={id} required rows={3} maxLength={5000} className={inputClass} value={addendum} onChange={(e) => setAddendum(e.target.value)} />}</Field><button type="submit" disabled={busy || !addendum.trim()} className={buttonClass.secondary}>Ajouter l'addendum</button></form>}
      </Panel>}
      {closing && <Modal error={actionError} title="Clôturer la réunion" onClose={() => setClosing(false)} footer={<><button type="button" className={buttonClass.secondary} onClick={() => setClosing(false)}>Annuler</button><button type="button" disabled={busy} className={buttonClass.primary} onClick={async () => { if (await post('close', {}, 'Réunion clôturée')) setClosing(false); }}>Clôturer définitivement</button></>}>
        <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">Les chiffres, {data.decisions.length} décision(s), {data.actions.length} action(s) et les notes seront figés. La clôture est irréversible ; vous pourrez ajouter des addenda et suivre les actions.</p></Modal>}
    </div>
  );
};
