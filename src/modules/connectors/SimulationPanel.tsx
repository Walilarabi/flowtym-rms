import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Panel, buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { SCENARIO_LABEL, body, input, label, muted, type Overview, type WritePreview } from './connectorsApi';

type Props = { supabase: SupabaseClient; hotelId: string; data: Overview; onDone: () => void; showToast: (m: string) => void };
type Enqueued = { job: { id: string; status: string; created: boolean } };
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const SimulationPanel: React.FC<Props> = (props) => (
  <div className="space-y-6"><ReadSimulation {...props} /><WriteSimulation {...props} /></div>
);

const ReadSimulation: React.FC<Props> = ({ supabase, hotelId, data, onDone, showToast }) => {
  const providers = data.providers.filter((p) => p.simulatedReads.length);
  const [f, setF] = useState({ provider: providers[0].id, flow: 'reservations', scenario: 'nominal', incremental: false });
  // Une clé par demande : un double clic ou une reprise après coupure ne crée pas deux jobs.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setKey(crypto.randomUUID()); setError(null); };
  const p = providers.find((x) => x.id === f.provider)!;
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await hotelPost<Enqueued>(supabase, hotelId, 'connectors/jobs', { ...f, idempotencyKey: key });
      setKey(crypto.randomUUID());
      const r = await hotelPost<{ processed: unknown[] }>(supabase, hotelId, 'connectors/run');
      showToast(r.processed.length ? 'Simulation exécutée' : 'Simulation en file : ce fournisseur est en pause après des pannes répétées');
      onDone();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  return (
    <Panel title="Simuler une lecture" subtitle="L'adaptateur reçoit des réponses synthétiques au format du fournisseur. Rien n'est écrit dans les données de l'hôtel.">
      <form onSubmit={run} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={label}>Fournisseur<select className={input} value={f.provider} onChange={(e) => change({ provider: e.target.value, flow: 'reservations' })}>{providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={label}>Flux<select className={input} value={f.flow} onChange={(e) => change({ flow: e.target.value, incremental: false })}>{p.simulatedReads.map((x) => <option key={x} value={x}>{data.flows[x]}</option>)}</select></label>
          <label className={label}>Réponse simulée<select className={input} value={f.scenario} onChange={(e) => change({ scenario: e.target.value })}>{Object.entries(SCENARIO_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className={label}>Étendue<select className={input} value={f.incremental ? 'delta' : 'full'} disabled={f.flow !== 'reservations'} onChange={(e) => change({ incremental: e.target.value === 'delta' })}><option value="full">Complète, 30 nuits</option><option value="delta">Depuis la dernière lecture</option></select></label>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        <button className={buttonClass.primary} disabled={busy}>{busy ? 'Simulation en cours…' : 'Lancer la simulation'}</button>
      </form>
    </Panel>
  );
};

const WriteSimulation: React.FC<Props> = ({ supabase, hotelId, data, onDone, showToast }) => {
  const today = data.asOf.slice(0, 10), providers = data.providers.filter((p) => p.simulatedWrites.length);
  const [f, setF] = useState({ provider: providers[0].id, flow: 'rates', from: today, to: addDays(today, 6) });
  const [preview, setPreview] = useState<WritePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setPreview(null); setError(null); };
  const act = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); } };
  const simulate = () => act(async () => {
    const r = await hotelPost<Enqueued>(supabase, hotelId, 'connectors/writes', { ...f, mode: 'simulate' });
    await hotelPost(supabase, hotelId, 'connectors/run');
    showToast(r.job.created ? 'Demande préparée en simulation' : 'Demande identique déjà préparée : aucun doublon créé');
    onDone();
  });
  return (
    <Panel title="Préparer un envoi de tarifs" subtitle="Prêt à publier (simulation). La demande est construite depuis votre planning tarifaire et contrôlée, jamais envoyée.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act(async () => setPreview(await hotelPost<WritePreview>(supabase, hotelId, 'connectors/writes', { ...f, mode: 'preview' }))); }}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label className={label}>Fournisseur<select className={input} value={f.provider} onChange={(e) => change({ provider: e.target.value })}>{providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={label}>Contenu<select className={input} value={f.flow} onChange={(e) => change({ flow: e.target.value })}><option value="rates">Tarifs</option><option value="restrictions">Restrictions</option></select></label>
          <label className={label}>Du<input type="date" required className={input} value={f.from} onChange={(e) => change({ from: e.target.value })} /></label>
          <label className={label}>Au<input type="date" required className={input} value={f.to} onChange={(e) => change({ to: e.target.value })} /></label>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        <div className="flex flex-wrap gap-2"><button className={buttonClass.secondary} disabled={busy}>Voir la demande</button><button type="button" className={buttonClass.primary} disabled={busy} onClick={() => void simulate()}>Simuler l'envoi</button></div>
      </form>
      {preview && <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <p className={body}>{preview.items} ligne(s) conformes au contrat et aux bornes tarifaires de l'hôtel. {preview.notice}</p>
        <pre tabIndex={0} aria-label="Demande préparée" className="max-h-72 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-800 dark:bg-slate-950 dark:text-slate-200">{JSON.stringify(preview.request.body, null, 2)}</pre>
        {preview.shown < preview.items && <p className={muted}>Seules les {preview.shown} premières lignes sont affichées.</p>}
      </div>}
    </Panel>
  );
};
