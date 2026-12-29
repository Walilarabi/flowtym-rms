import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, buttonClass, Panel } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { TeamMember } from '../alerts/types';
import { Field, fmtDate, inputClass, Modal, selectClass, smallButton, useAction } from '../alerts/ui';
import type { ModuleViewProps } from '../types';
import { ACTION_STATUS, type ActionStatus, type Decision, type MeetingAction } from './types';

type Common = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { team: TeamMember[]; onChanged: () => void };
const OwnerDue: React.FC<{ team: TeamMember[]; owner: string; due: string; onOwner: (v: string) => void; onDue: (v: string) => void }> = ({ team, owner, due, onOwner, onDue }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <Field label="Responsable">{(id) => <select id={id} className={inputClass} value={owner} onChange={(e) => onOwner(e.target.value)}><option value="">À désigner</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}</Field>
    <Field label="Échéance">{(id) => <input id={id} type="date" className={inputClass} value={due} onChange={(e) => onDue(e.target.value)} />}</Field>
  </div>
);
const Meta: React.FC<{ owner: string | null; due: string | null; late?: boolean }> = ({ owner, due, late }) => (
  <span className="text-xs text-slate-600 dark:text-slate-400">{owner ?? 'Sans responsable'} · {due ? `échéance ${fmtDate(due)}` : 'sans échéance'}{late && <span className="font-semibold text-rose-700 dark:text-rose-300"> · en retard</span>}</span>
);

const EditAction: React.FC<Common & { action: MeetingAction; onClose: () => void }> = ({ action: a, team, supabase, hotel, showToast, onChanged, onClose }) => {
  const [owner, setOwner] = useState(a.owner_user_id ?? ''), [due, setDue] = useState(a.due_date ?? ''), [note, setNote] = useState(a.progress_note ?? ''), { busy, run, error } = useAction(showToast);
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await run(() => hotelPost(supabase, hotel.id, `meetings/actions/${a.id}`, { version: a.version, ownerId: owner || null, dueDate: due || null, note }), 'Action mise à jour')) { onClose(); onChanged(); } };
  return <Modal error={error} title={a.title} onClose={onClose} footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button><button type="submit" form="edit-action" disabled={busy} className={buttonClass.primary}>Enregistrer</button></>}>
    <form id="edit-action" onSubmit={save} className="space-y-3"><OwnerDue team={team} owner={owner} due={due} onOwner={setOwner} onDue={setDue} /><Field label="Avancement">{(id) => <textarea id={id} rows={3} maxLength={1000} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />}</Field></form></Modal>;
};

export const ActionList: React.FC<Common & { actions: MeetingAction[]; canManage: boolean; empty: string; atClosing?: MeetingAction[] }> = ({ actions, canManage, empty, atClosing, ...c }) => {
  const [editing, setEditing] = useState<MeetingAction | null>(null), { busy, run } = useAction(c.showToast);
  const setStatus = async (a: MeetingAction, status: string) => { if (await run(() => hotelPost(c.supabase, c.hotel.id, `meetings/actions/${a.id}`, { version: a.version, status }), 'Statut enregistré')) c.onChanged(); };
  if (!actions.length) return <p className="text-sm text-slate-600 dark:text-slate-400">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">{actions.map((a) => { const frozen = atClosing?.find((x) => x.id === a.id); return (
        <li key={a.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0"><p className="text-sm font-medium text-slate-900 dark:text-white">{a.title}</p><Meta owner={a.ownerName} due={a.due_date} late={a.late} />
            {a.meetingTitle && <p className="text-xs text-slate-500 dark:text-slate-400">Issue de : {a.meetingTitle}</p>}{a.progress_note && <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">{a.progress_note}</p>}
            {frozen && <p className="text-xs text-slate-500 dark:text-slate-400">À la clôture : {ACTION_STATUS[frozen.status].label.toLowerCase()}</p>}</div>
          <div className="flex shrink-0 items-center gap-2">{canManage ? <>
            <select aria-label={`Statut de « ${a.title} »`} disabled={busy} className={selectClass} value={a.status} onChange={(e) => setStatus(a, e.target.value)}>{(Object.keys(ACTION_STATUS) as ActionStatus[]).map((s) => <option key={s} value={s}>{ACTION_STATUS[s].label}</option>)}</select>
            <button type="button" className={smallButton} aria-label={`Modifier « ${a.title} »`} onClick={() => setEditing(a)}><Pencil size={13} /></button></> : <Badge tone={ACTION_STATUS[a.status].tone}>{ACTION_STATUS[a.status].label}</Badge>}</div>
        </li>); })}</ul>
      {editing && <EditAction {...c} action={editing} onClose={() => setEditing(null)} />}
    </>);
};

const AddForm: React.FC<Common & { meetingId: string; kind: 'decisions' | 'actions'; onClose: () => void }> = ({ meetingId, kind, team, supabase, hotel, showToast, onChanged, onClose }) => {
  const [f, setF] = useState({ title: '', detail: '', expectedImpact: '', ownerId: '', dueDate: '' }), { busy, run, error } = useAction(showToast), decision = kind === 'decisions';
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await run(() => hotelPost(supabase, hotel.id, `meetings/${meetingId}/${kind}`, { ...f, ownerId: f.ownerId || null, dueDate: f.dueDate || null }), decision ? 'Décision enregistrée' : 'Action ajoutée')) { onClose(); onChanged(); } };
  return <Modal error={error} title={decision ? 'Nouvelle décision' : 'Nouvelle action'} onClose={onClose} footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" form="add-item" disabled={busy} className={buttonClass.primary}>Ajouter</button></>}>
    <form id="add-item" onSubmit={save} className="space-y-3">
      <Field label={decision ? 'Décision' : 'Action à mener'}>{(id) => <input id={id} autoFocus required maxLength={300} className={inputClass} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
      {decision && <Field label="Précisions (facultatif)">{(id) => <textarea id={id} rows={2} maxLength={2000} className={inputClass} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} />}</Field>}
      <OwnerDue team={team} owner={f.ownerId} due={f.dueDate} onOwner={(v) => setF({ ...f, ownerId: v })} onDue={(v) => setF({ ...f, dueDate: v })} />
      {decision && <Field label="Impact attendu (facultatif)" hint="Votre hypothèse : elle est présentée comme telle, jamais comme un résultat mesuré.">{(id, h) => <input id={id} aria-describedby={h} maxLength={500} className={inputClass} value={f.expectedImpact} onChange={(e) => setF({ ...f, expectedImpact: e.target.value })} />}</Field>}
    </form></Modal>;
};

export const DecisionsAndActions: React.FC<Common & { meetingId: string; decisions: Decision[]; actions: MeetingAction[]; closingActions?: MeetingAction[]; closed: boolean; canManage: boolean }> = ({ meetingId, decisions, actions, closingActions, closed, canManage, ...c }) => {
  const [adding, setAdding] = useState<'decisions' | 'actions' | null>(null), { busy, run } = useAction(c.showToast), edit = canManage && !closed;
  const remove = async (d: Decision) => { if (await run(() => hotelPost(c.supabase, c.hotel.id, `meetings/${meetingId}/remove-decision`, { decisionId: d.id }), 'Décision retirée')) c.onChanged(); };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Décisions" actions={edit && <button type="button" className={smallButton} onClick={() => setAdding('decisions')}><Plus size={14} />Ajouter une décision</button>}>
        {decisions.length ? <ul className="divide-y divide-slate-100 dark:divide-slate-800">{decisions.map((d) => (
          <li key={d.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"><div className="min-w-0"><p className="text-sm font-medium text-slate-900 dark:text-white">{d.title}</p>{d.detail && <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">{d.detail}</p>}
            <Meta owner={d.ownerName} due={d.due_date} />{d.expected_impact && <p className="text-xs text-slate-600 dark:text-slate-400">Impact attendu (hypothèse) : {d.expected_impact}</p>}</div>
            {edit && <button type="button" disabled={busy} aria-label={`Retirer « ${d.title} »`} className={smallButton} onClick={() => remove(d)}><Trash2 size={13} /></button>}</li>))}</ul>
          : <p className="text-sm text-slate-600 dark:text-slate-400">Aucune décision enregistrée.</p>}
      </Panel>
      <Panel title="Plan d'actions" subtitle={closed ? 'Le suivi continue après la clôture.' : undefined} actions={edit && <button type="button" className={smallButton} onClick={() => setAdding('actions')}><Plus size={14} />Ajouter une action</button>}>
        <ActionList {...c} actions={actions} canManage={canManage} atClosing={closingActions} empty="Aucune action enregistrée." /></Panel>
      {adding && <AddForm {...c} meetingId={meetingId} kind={adding} onClose={() => setAdding(null)} />}
    </div>);
};
