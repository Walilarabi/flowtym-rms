import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Badge, buttonClass, cx, EmptyState, PageHeader, Panel } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { AlertRow } from './AlertRow';
import { ThresholdsModal } from './ThresholdsModal';
import type { AlertsResponse } from './types';
import { ErrorPanel, fmtStamp, LoadingPanel, Notice, PRIORITIES, selectClass, useAction, type Priority } from './ui';

type Queue = 'todo' | 'snoozed' | 'resolved';
const QUEUES: Array<[Queue, string]> = [['todo', 'En cours'], ['snoozed', 'En pause'], ['resolved', 'Résolues']];

export default function AlertsView(props: ModuleViewProps) {
  const { supabase, hotel, showToast } = props;
  const [queue, setQueue] = useState<Queue>('todo'), [priority, setPriority] = useState<Priority | null>(null), [person, setPerson] = useState(''), [settingsOpen, setSettingsOpen] = useState(false);
  const { data, error, loading, reload } = useLoad(() => hotelGet<AlertsResponse>(supabase, hotel.id, 'alerts', { view: queue === 'resolved' ? 'resolved' : 'active' }), [hotel.id, queue === 'resolved']);
  const { busy, run } = useAction(showToast);
  const canManage = data?.canManage;
  const [autoError, setAutoError] = useState<string | null>(null), [checking, setChecking] = useState(false);

  // À l'ouverture : évaluation si la dernière date de plus de 15 minutes. Sans droit d'écriture, rien n'est lancé.
  useEffect(() => {
    if (!canManage) return;
    let live = true;
    setChecking(true); setAutoError(null);
    hotelPost<{ evaluated: boolean }>(supabase, hotel.id, 'alerts/evaluate', { ifOlderThanMinutes: 15 })
      .then((r) => { if (live && r.evaluated) reload(); }, (e: unknown) => { if (live) setAutoError(e instanceof Error ? e.message : 'Évaluation impossible'); })
      .finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [canManage, hotel.id, supabase, reload]);
  useEffect(() => { setPriority(null); setPerson(''); }, [hotel.id]);

  const evaluate = async () => {
    setAutoError(null);
    let text = '';
    if (await run(async () => { const r = await hotelPost<{ counts: { created: number; updated: number; autoResolved: number } }>(supabase, hotel.id, 'alerts/evaluate'); text = `${r.counts.created} nouvelle(s), ${r.counts.updated} confirmée(s), ${r.counts.autoResolved} résolue(s)`; })) { showToast(text); reload(); }
  };
  const inQueue = (data?.alerts ?? []).filter((a) => queue === 'resolved' ? a.status === 'resolved' : queue === 'snoozed' ? a.status === 'snoozed' : a.status === 'open' || a.status === 'acknowledged');
  const shown = inQueue.filter((a) => (!priority || a.priority === priority) && (!person || (person === 'none' ? !a.assigned_to : a.assigned_to === person)));
  const last = data?.lastEvaluation, working = busy || checking;
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={hotel.name} title="Alertes" description={working ? 'Évaluation en cours sur les données actuelles.' : last ? `Dernière évaluation le ${fmtStamp(last.at)}, ${last.evaluated.length} règles vérifiées.` : 'Aucune évaluation pour cet hôtel.'}
        actions={data && <><button type="button" className={buttonClass.secondary} onClick={() => setSettingsOpen(true)}><SlidersHorizontal size={15} />Seuils</button>
          {canManage && <button type="button" className={buttonClass.primary} disabled={working} onClick={evaluate}><RefreshCw size={15} className={cx(working && 'animate-spin motion-reduce:animate-none')} />Évaluer maintenant</button>}</>} />
      {autoError && <div role="alert"><Notice tone="warning">L'évaluation n'a pas abouti : {autoError}. Les alertes ci-dessous datent de la dernière évaluation réussie.</Notice></div>}
      {data && !canManage && <Notice>Consultation seule : un revenue manager ou un administrateur lance l'évaluation et traite les alertes.</Notice>}
      {error ? <ErrorPanel message={error} onRetry={reload} /> : !data ? <LoadingPanel label="Chargement des alertes" /> : (
        <>
          <Panel bodyClassName="p-0">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
              <div role="group" aria-label="File d'alertes" className="flex flex-wrap gap-1">{QUEUES.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={queue === k} onClick={() => setQueue(k)} className={cx('rounded-lg px-3 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-violet-500', queue === k ? 'bg-violet-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')}>{label}</button>))}</div>
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Filtrer par priorité" className="flex flex-wrap gap-1.5">{(Object.keys(PRIORITIES) as Priority[]).map((p) => { const n = inQueue.filter((a) => a.priority === p).length; return (
                  <button key={p} type="button" aria-pressed={priority === p} onClick={() => setPriority(priority === p ? null : p)} className={cx('inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-violet-500', priority === p ? 'border-violet-500 text-violet-800 dark:text-violet-200' : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800')}>
                    <span aria-hidden className={cx('h-2 w-2 rounded-full', PRIORITIES[p].bar)} /><span className="tabular-nums">{n}</span> {n > 1 ? PRIORITIES[p].plural : PRIORITIES[p].label.toLowerCase()}</button>); })}</div>
                <select aria-label="Filtrer par responsable" className={selectClass} value={person} onChange={(e) => setPerson(e.target.value)}>
                  <option value="">Tous les responsables</option><option value="none">Sans responsable</option>{data.team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              </div>
            </div>
            {shown.length ? <ul aria-busy={loading}>{shown.map((a) => <AlertRow key={a.id} {...props} alert={a} team={data.team} canManage={data.canManage} onChanged={reload} />)}</ul>
              : <EmptyState icon={<CheckCircle2 size={18} />} title={inQueue.length ? 'Aucune alerte pour ces filtres' : queue === 'resolved' ? 'Aucune alerte résolue' : queue === 'snoozed' ? 'Aucune alerte en pause' : last ? 'Aucune alerte en cours' : 'Pas encore évalué'}
                description={queue === 'todo' && !inQueue.length && last ? 'Les règles vérifiées ne signalent rien. Consultez ci-dessous celles qui n\'ont pas pu l\'être.' : undefined} />}
          </Panel>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Règles non vérifiées" subtitle="Faute de données, elles ne disent ni oui ni non.">
              {!last ? <p className="text-sm text-slate-600 dark:text-slate-400">Aucune évaluation enregistrée.</p> : !last.unavailable.length ? <p className="text-sm text-slate-600 dark:text-slate-400">Toutes les règles ont pu être vérifiées.</p>
                : <dl className="divide-y divide-slate-100 dark:divide-slate-800">{last.unavailable.map((u) => <div key={u.rule} className="py-2 first:pt-0 last:pb-0"><dt className="text-sm font-medium text-slate-800 dark:text-slate-200">{data.settings.rules[u.rule] ?? u.rule}</dt><dd className="text-xs text-slate-600 dark:text-slate-400">{u.reason}</dd></div>)}</dl>}
            </Panel>
            <Panel title="Notifications externes" subtitle="Les alertes restent dans FLOWTYM : rien n'est envoyé.">
              <ul className="space-y-2">{data.notifications.map((n) => <li key={n.channel} className="flex items-center justify-between text-sm text-slate-800 dark:text-slate-200">{n.label}<Badge>{n.connected ? 'Connecté' : 'Non connecté'}</Badge></li>)}</ul>
              <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">L'évaluation se lance à l'ouverture de cet écran ou sur demande. Aucune évaluation planifiée n'est active.</p>
            </Panel>
          </div>
        </>)}
      {settingsOpen && data && <ThresholdsModal {...props} settings={data.settings} canManage={data.canManage} onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); void evaluate(); }} />}
    </div>
  );
}
