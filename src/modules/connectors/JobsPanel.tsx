import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, EmptyState, Panel, Skeleton, buttonClass } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import { EVENT_LABEL, JOB_LABEL, SCENARIO_LABEL, body, metricsText, moment, muted, td, th, type Job, type JobDetail, type Overview } from './connectorsApi';

type Props = { supabase: SupabaseClient; hotelId: string; data: Overview; onDone: () => void; showToast: (m: string) => void };

export const JobsPanel: React.FC<Props> = ({ supabase, hotelId, data, onDone, showToast }) => {
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (id: string, fn: () => Promise<string>) => { setBusy(id); setError(null); try { showToast(await fn()); onDone(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(null); } };
  const waiting = data.jobs.filter((j) => j.status === 'queued' || j.status === 'retry_scheduled'), open = data.circuits.filter((c) => c.openUntil);
  const run = () => act('run', async () => { const r = await hotelPost<{ processed: unknown[] }>(supabase, hotelId, 'connectors/run'); return r.processed.length ? `${r.processed.length} job(s) traité(s)` : 'Aucun job à traiter pour l\'instant : respectez l\'heure du prochain essai'; });
  const cancellable = (j: Job) => ['queued', 'retry_scheduled', 'dead_letter'].includes(j.status);
  return (
    <div className="space-y-6">
      {open.map((c) => <p key={c.provider} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">{c.provider} : {c.failures} pannes de suite. Les appels sont suspendus jusqu'au {moment(c.openUntil)}, puis un seul essai est fait.</p>)}
      <Panel title="File de synchronisation" subtitle={`Simulations uniquement. ${waiting.length} job(s) en attente. Les 50 derniers sont affichés.`} bodyClassName="p-0"
        actions={data.canManage && <button className={buttonClass.secondary} disabled={!!busy || !waiting.length} onClick={() => void run()}>{busy === 'run' ? 'Traitement…' : 'Traiter la file'}</button>}>
        {error && <p role="alert" className="px-5 py-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        {!data.jobs.length ? <EmptyState title="Aucun job" description="Lancez une simulation pour voir une lecture, ses erreurs et ses relances." /> : (
          <div className="overflow-x-auto"><table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/60"><tr>{['Créé le', 'Flux', 'État', 'Essais', 'Résultat', 'Actions'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.jobs.map((j) => (
              <tr key={j.id} className={selected === j.id ? 'bg-violet-50/60 dark:bg-violet-950/20' : undefined}>
                <td className={`${td} whitespace-nowrap`}>{moment(j.createdAt)}</td>
                <td className={`${td} min-w-44`}>{j.providerName}<span className={`block ${muted}`}>{j.direction === 'read' ? 'Lecture' : 'Envoi simulé'}, {j.flowLabel.toLowerCase()}. {SCENARIO_LABEL[j.scenario]}</span></td>
                <td className={td}><Badge tone={JOB_LABEL[j.status].tone}>{JOB_LABEL[j.status].label}</Badge>{j.nextAttemptAt && j.status === 'retry_scheduled' && <span className={`mt-1 block whitespace-nowrap ${muted}`}>à partir du {moment(j.nextAttemptAt)}</span>}</td>
                <td className={`${td} tabular-nums`}>{j.attempts} / {j.maxAttempts}</td>
                <td className={`${td} min-w-56`}>{j.error ? j.error.message : metricsText(j.metrics) || '—'}</td>
                <td className={td}><div className="flex gap-3">
                  <button className={buttonClass.link} aria-expanded={selected === j.id} onClick={() => setSelected(selected === j.id ? null : j.id)}>Détail</button>
                  {data.canManage && j.status === 'dead_letter' && <button className={buttonClass.link} disabled={!!busy} onClick={() => void act(j.id, async () => { await hotelPost(supabase, hotelId, 'connectors/requeue', { jobId: j.id }); return 'Job remis en file'; })}>Relancer</button>}
                  {data.canManage && cancellable(j) && <button className={buttonClass.link} disabled={!!busy} onClick={() => void act(j.id, async () => { await hotelPost(supabase, hotelId, 'connectors/cancel', { jobId: j.id }); return 'Job annulé'; })}>Annuler</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>
      {selected && <Detail key={selected} supabase={supabase} hotelId={hotelId} id={selected} stamp={data.asOf} onClose={() => setSelected(null)} />}
    </div>
  );
};

const Detail: React.FC<{ supabase: SupabaseClient; hotelId: string; id: string; stamp: string; onClose: () => void }> = ({ supabase, hotelId, id, stamp, onClose }) => {
  const d = useLoad(() => hotelGet<JobDetail>(supabase, hotelId, 'connectors/job', { id }), [supabase, hotelId, id, stamp]);
  const r = d.data?.result, cols = r?.sample[0] ? Object.keys(r.sample[0]).filter((k) => r.sample.some((x) => x[k] !== null && typeof x[k] !== 'object')).slice(0, 12) : [];
  return (
    <Panel title="Détail du job" subtitle={r?.notice} actions={<button className={buttonClass.secondary} onClick={onClose}>Fermer</button>}>
      {d.loading && !d.data ? <Skeleton className="h-32" /> : d.error ? <EmptyState compact title="Détail indisponible" description={d.error} action={<button className={buttonClass.secondary} onClick={d.reload}>Réessayer</button>} /> : (
        <div className="space-y-5">
          <div><h3 className="text-xs font-medium text-slate-600 dark:text-slate-300">Journal</h3><ol className={`mt-1 space-y-1 ${body}`}>{d.data!.events.map((e) => <li key={e.id}>{moment(e.at)} : {EVENT_LABEL[e.kind] ?? e.kind}{e.attempt > 0 && ` (essai ${e.attempt})`}{typeof e.detail.code === 'string' && `, code ${e.detail.code}`}{e.by && `, ${e.by}`}</li>)}</ol></div>
          {!!r?.skipped?.length && <div><h3 className="text-xs font-medium text-slate-600 dark:text-slate-300">Lignes écartées</h3><ul className={`mt-1 space-y-0.5 ${body}`}>{r.skipped.map((s, i) => <li key={i}>{s.sourceId} : {s.reason}</li>)}</ul></div>}
          {!!r?.sample.length && <div><h3 className="text-xs font-medium text-slate-600 dark:text-slate-300">{d.data!.job.direction === 'read' ? 'Premières lignes, données synthétiques' : 'Premières lignes de la demande, issues de votre planning'}</h3>
            <div className="mt-1 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800"><table className="w-full"><thead className="bg-slate-50 dark:bg-slate-800/60"><tr>{cols.map((c) => <th key={c} scope="col" className={th}>{c}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{r.sample.map((x, i) => <tr key={i}>{cols.map((c) => <td key={c} className={`${td} whitespace-nowrap`}>{x[c] === null || x[c] === undefined ? '—' : typeof x[c] === 'boolean' ? (x[c] ? 'oui' : 'non') : String(x[c])}</td>)}</tr>)}</tbody></table></div></div>}
        </div>
      )}
    </Panel>
  );
};
