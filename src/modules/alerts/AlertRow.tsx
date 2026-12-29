import React, { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Clock, MessageSquare, RotateCcw, UserRound } from 'lucide-react';
import { Badge, buttonClass, cx, Skeleton } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { NATURE, STATUS, type AlertEvent, type AlertItem, type TeamMember } from './types';
import { asNavTab, Field, fmtRange, fmtStamp, inputClass, navLabel, PRIORITIES, PriorityBadge, smallButton, useAction, type Priority } from './ui';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'onNavigate' | 'showToast'> & { alert: AlertItem; team: TeamMember[]; canManage: boolean; onChanged: () => void };
const EVENT: Record<string, string> = { created: 'Alerte détectée', reopened: 'Revenue à traiter', acknowledged: 'Prise en compte', assigned: 'Assignée', unassigned: 'Désassignée', snoozed: 'Mise en pause', resolved: 'Résolue', auto_resolved: 'Résolue automatiquement', priority_changed: 'Priorité modifiée', note: 'Note' };

const History: React.FC<Pick<Props, 'supabase' | 'hotel'> & { alertId: string }> = ({ supabase, hotel, alertId }) => {
  const { data, error, loading, reload } = useLoad(() => hotelGet<{ events: AlertEvent[] }>(supabase, hotel.id, `alerts/${alertId}/history`), [hotel.id, alertId]);
  if (error) return <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error} <button type="button" className={buttonClass.link} onClick={reload}>Réessayer</button></p>;
  if (loading && !data) return <Skeleton className="h-12" />;
  return (
    <ol className="space-y-1.5">
      {data?.events.map((e) => (
        <li key={e.id} className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          <span className="tabular-nums">{fmtStamp(e.at)}</span> · <span className="font-medium text-slate-800 dark:text-slate-200">{EVENT[e.action] ?? e.action}{e.assignee ? ` à ${e.assignee}` : ''}{e.action === 'priority_changed' ? ` : ${String(e.detail.from)} vers ${String(e.detail.to)}` : ''}</span>
          {' · '}{e.origin === 'evaluation' ? 'évaluation' : e.actor ?? 'utilisateur'}
          {e.note && <span className="block text-slate-700 dark:text-slate-300">{e.note}</span>}
        </li>
      ))}
    </ol>
  );
};

type Panel = 'assign' | 'snooze' | 'resolve' | 'note';
export const AlertRow: React.FC<Props> = ({ alert: a, team, canManage, supabase, hotel, onNavigate, showToast, onChanged }) => {
  const [open, setOpen] = useState(false), [panel, setPanel] = useState<Panel | null>(null), [note, setNote] = useState(''), [assignee, setAssignee] = useState(a.assigned_to ?? ''), [days, setDays] = useState('1');
  const { busy, run } = useAction(showToast);
  const act = async (action: string, body: Record<string, unknown>, done: string) => {
    if (await run(() => hotelPost(supabase, hotel.id, `alerts/${a.id}/${action}`, { version: a.version, ...body }), done)) { setPanel(null); setNote(''); onChanged(); }
  };
  const tab = asNavTab(a.target_tab), done = a.status === 'resolved';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (panel === 'assign') void act('assign', { assigneeId: assignee || null, note }, assignee ? 'Alerte assignée' : 'Alerte désassignée');
    if (panel === 'snooze') void act('snooze', { until: new Date(Date.now() + Number(days) * 86_400_000).toISOString(), note }, 'Alerte mise en pause');
    if (panel === 'resolve') void act('resolve', { note }, 'Alerte résolue');
    if (panel === 'note') void act('note', { note }, 'Note ajoutée');
  };
  return (
    <li className="border-b border-slate-100 last:border-b-0 dark:border-slate-800">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800/50 sm:px-5">
        <span aria-hidden className={cx('mt-0.5 w-1 self-stretch rounded-full', (PRIORITIES[a.priority as Priority] ?? PRIORITIES.information).bar)} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><PriorityBadge value={a.priority} />{a.status !== 'open' && <Badge>{STATUS[a.status]}{a.status === 'snoozed' ? ` jusqu'au ${fmtStamp(a.snoozed_until)}` : ''}</Badge>}
            {a.assigneeName && <span className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400"><UserRound size={12} />{a.assigneeName}</span>}</span>
          <span className="mt-1 block text-sm font-semibold text-slate-900 dark:text-white">{a.title}</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-600 dark:text-slate-400">{a.summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5"><span className="text-right"><span className="block text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{a.score}</span><span className="block text-[11px] text-slate-500 dark:text-slate-400">sur 100</span></span>
          <ChevronDown size={16} aria-hidden className={cx('text-slate-400 transition-transform', open && 'rotate-180')} /></span>
      </button>
      {open && (
        <div className="space-y-4 bg-slate-50/70 px-4 pb-5 pt-3 dark:bg-slate-950/30 sm:px-9">
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Faits constatés</h3>
              {a.facts.length ? <dl className="mt-1.5 divide-y divide-slate-200/70 dark:divide-slate-800">{a.facts.map((f, i) => (
                <div key={i} className="flex flex-col gap-0.5 py-1.5 text-xs sm:flex-row sm:gap-3"><dt className="w-40 shrink-0 text-slate-500 dark:text-slate-400">{f.label}</dt><dd className="tabular-nums text-slate-800 dark:text-slate-200">{f.value}</dd></div>))}</dl>
                : <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">{a.summary}</p>}
              <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{NATURE[a.nature] ?? a.nature} · {a.source} · donnée du {fmtStamp(a.data_as_of)} · {a.stay_from ? `${a.stay_to && a.stay_to !== a.stay_from ? 'nuits' : 'nuit'} ${fmtRange(a.stay_from, a.stay_to)} · ` : ''}détectée le {fmtStamp(a.first_detected_at)}</p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Pourquoi {a.score} sur 100</h3>
              <ul className="mt-1.5 space-y-1.5">{a.score_parts.map((p) => (
                <li key={p.label} className="text-xs text-slate-600 dark:text-slate-400"><span className="flex justify-between gap-2"><span>{p.label}</span><span className="shrink-0 tabular-nums">{p.max > 0 ? `${p.points} / ${p.max}` : p.points}</span></span>
                  {p.max > 0 && <span aria-hidden className="mt-1 block h-1 rounded-full bg-slate-200 dark:bg-slate-800"><span className="block h-1 rounded-full bg-violet-500" style={{ width: `${Math.min(100, 100 * p.points / p.max)}%` }} /></span>}</li>))}</ul>
            </div>
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-800 dark:text-slate-200"><span className="font-semibold">Action suggérée.</span> {a.suggested_action}</p>
            {tab && <button type="button" onClick={() => onNavigate(tab)} className={cx(smallButton, 'shrink-0')}>Ouvrir {navLabel(tab)}<ArrowRight size={14} /></button>}
          </div>
          {done && <p className="text-xs text-slate-600 dark:text-slate-400">Résolue le {fmtStamp(a.resolved_at)}{a.resolvedByName ? ` par ${a.resolvedByName}` : ', automatiquement'} : {a.resolution_note}</p>}
          {canManage && !done && (
            <div>
              <div className="flex flex-wrap gap-2">
                {a.status === 'open' ? <button type="button" disabled={busy} className={smallButton} onClick={() => act('acknowledge', {}, 'Alerte prise en compte')}><Check size={14} />Prendre en compte</button>
                  : <button type="button" disabled={busy} className={smallButton} onClick={() => act('reopen', {}, 'Alerte remise à traiter')}><RotateCcw size={14} />Remettre à traiter</button>}
                {([['assign', 'Assigner', UserRound], ['snooze', 'Mettre en pause', Clock], ['note', 'Ajouter une note', MessageSquare], ['resolve', 'Résoudre', Check]] as const).map(([k, label, Icon]) => (
                  <button key={k} type="button" aria-expanded={panel === k} disabled={busy} className={cx(smallButton, panel === k && 'border-violet-400 text-violet-800 dark:text-violet-200')} onClick={() => setPanel(panel === k ? null : k)}><Icon size={14} />{label}</button>))}
              </div>
              {panel && (
                <form onSubmit={submit} className="mt-3 grid max-w-xl gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  {panel === 'assign' && <Field label="Personne ayant accès à cet hôtel">{(id) => <select id={id} className={inputClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">Personne</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}</Field>}
                  {panel === 'snooze' && <Field label="Durée de la pause" hint="Si la priorité augmente entre-temps, l'alerte revient aussitôt.">{(id, h) => <select id={id} aria-describedby={h} className={inputClass} value={days} onChange={(e) => setDays(e.target.value)}><option value="1">1 jour</option><option value="3">3 jours</option><option value="7">7 jours</option><option value="14">14 jours</option><option value="30">30 jours</option></select>}</Field>}
                  <Field label={panel === 'resolve' ? 'Ce qui a été fait (obligatoire)' : panel === 'note' ? 'Note' : 'Note (facultatif)'} hint={panel === 'resolve' ? 'La même situation ne recréera pas d\'alerte, sauf si elle s\'aggrave ou disparaît puis revient.' : undefined}>
                    {(id, h) => <textarea id={id} aria-describedby={h} rows={2} maxLength={2000} required={panel === 'resolve' || panel === 'note'} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
                  <div><button type="submit" disabled={busy} className={buttonClass.primary}>Enregistrer</button></div>
                </form>)}
            </div>)}
          <details className="text-xs"><summary className="cursor-pointer font-semibold text-slate-700 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-slate-300">Historique (détectée {a.occurrences} fois)</summary>
            <div className="mt-2"><History key={a.version} supabase={supabase} hotel={hotel} alertId={a.id} /></div></details>
        </div>)}
    </li>
  );
};
