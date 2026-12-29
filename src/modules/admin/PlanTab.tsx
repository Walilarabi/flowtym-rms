import React, { useState } from 'react';
import { Badge, buttonClass, Panel, type Tone } from '../../components/ui/primitives';
import { orgGet, orgPost, useLoad } from '../api';
import { formatDate, formatDateTime, formatNumber, Load, Notice, SelectField, TextField, useAction, type TabProps } from './shared';

type Quotas = { hotels: number | null; users: number | null; historyMonths: number | null; monthlyImports: number | null };
type PlanData = {
  plans: Array<{ code: string; label: string; description: string; isProposal: boolean; quotas: Quotas; features: string[]; priceNote: string }>;
  features: Array<{ code: string; label: string }>;
  subscription: { planCode: string; status: string; isDefault: boolean; trialStartedOn: string | null; trialEndsOn: string | null; trialDaysLeft: number | null; version: number };
  usage: { hotels: number; users: number; pendingInvitations: number; integrationAccounts: number; importsThisMonth: number; oldestHistoryDate: string | null; asOf: string };
  billing: { message: string };
};
const STATUS: Record<string, [string, Tone]> = { trialing: ['Essai', 'accent'], active: ['Active', 'positive'], suspended: ['Suspendue', 'warning'], cancelled: ['Résiliée', 'negative'] };
const cap = (n: number | null) => (n === null ? 'Sans limite' : formatNumber(n));

export const PlanTab: React.FC<TabProps> = (props) => {
  const state = useLoad(() => orgGet<PlanData>(props.supabase, 'admin/plan', { organizationId: props.organizationId }), [props.supabase, props.organizationId]);
  if (!state.data) return <Panel title="Offre"><Load state={state}>{() => null}</Load></Panel>;
  const { plans, features, subscription: s, usage: u, billing } = state.data;
  const plan = plans.find((p) => p.code === s.planCode);
  const q = plan?.quotas;
  const trial = s.status === 'trialing' ? s.trialDaysLeft === null ? 'Dates d’essai non renseignées.' : s.trialDaysLeft >= 0 ? `Essai du ${formatDate(s.trialStartedOn)} au ${formatDate(s.trialEndsOn)}, ${s.trialDaysLeft} jour${s.trialDaysLeft > 1 ? 's' : ''} restant${s.trialDaysLeft > 1 ? 's' : ''}.` : `Essai terminé le ${formatDate(s.trialEndsOn)}. Rien n’est coupé automatiquement : FLOWTYM vous contacte.` : null;
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Offre actuelle">
          <div className="flex flex-wrap items-center gap-2"><p className="text-lg font-semibold text-slate-900 dark:text-white">{plan?.label ?? s.planCode}</p><Badge tone={STATUS[s.status]?.[1]}>{STATUS[s.status]?.[0] ?? s.status}</Badge></div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{plan?.description}</p>
          {trial && <p className="mt-2 text-sm">{trial}</p>}
          {s.isDefault && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Offre par défaut : aucune offre n’a été attribuée à cette organisation.</p>}
          {['suspended', 'cancelled'].includes(s.status) && <div className="mt-3"><Notice tone="warning">Les fonctions soumises à l’offre et l’ajout d’hôtels ou de membres sont bloqués. Les données restent consultables et exportables.</Notice></div>}
        </Panel>
        <Panel title="Facturation"><Badge>Non connectée</Badge><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{billing.message}</p><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Prix : à définir par FLOWTYM.</p></Panel>
      </div>
      <Panel title="Usage" subtitle={`Comptages réels au ${formatDateTime(u.asOf)}.`}>
        <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Usage label="Hôtels actifs" used={u.hotels} max={q?.hotels ?? null} note="Limite appliquée." />
          <Usage label="Membres et invitations" used={u.users + u.pendingInvitations} max={q?.users ?? null} note={`${u.users} actifs, ${u.pendingInvitations} invitations en attente. Limite appliquée. ${u.integrationAccounts} comptes techniques non comptés.`} />
          <Usage label="Imports ce mois-ci" used={u.importsThisMonth} max={q?.monthlyImports ?? null} note="Repère, sans blocage." />
          <div><dt className="text-xs text-slate-600 dark:text-slate-300">Historique le plus ancien</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{u.oldestHistoryDate ? formatDate(u.oldestHistoryDate) : 'Aucun'}</dd><dd className="mt-1 text-xs text-slate-500 dark:text-slate-400">{q?.historyMonths ? `Repère de l’offre : ${q.historyMonths} mois. ` : ''}Aucun effacement automatique.</dd></div>
        </dl>
      </Panel>
      {props.me.isPlatformAdmin && <SubscriptionForm key={s.version} {...props} data={state.data} reload={state.reload} />}
      <Panel title="Comparer les offres" subtitle="Plafonds et contenus proposés, à valider par FLOWTYM." bodyClassName="">
        <div className="relative overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-slate-100 dark:border-slate-800"><tr><th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-slate-600 dark:text-slate-300">Contenu</th>{plans.map((p) => <th key={p.code} scope="col" className="px-4 py-3 text-left font-semibold">{p.label}{p.code === s.planCode && <span className="block text-xs font-normal text-violet-700 dark:text-violet-300">Offre actuelle</span>}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <PlanRow label="Prix" cells={plans.map((p) => p.priceNote)} />
            <PlanRow label="Hôtels" cells={plans.map((p) => cap(p.quotas.hotels))} />
            <PlanRow label="Membres" cells={plans.map((p) => cap(p.quotas.users))} />
            <PlanRow label="Historique (mois)" cells={plans.map((p) => cap(p.quotas.historyMonths))} />
            <PlanRow label="Imports par mois" cells={plans.map((p) => cap(p.quotas.monthlyImports))} />
            {features.map((f) => <PlanRow key={f.code} label={f.label} cells={plans.map((p) => (p.features.includes(f.code) ? 'Inclus' : 'Non inclus'))} />)}
          </tbody></table></div>
      </Panel>
    </>
  );
};

const PlanRow: React.FC<{ label: string; cells: string[] }> = ({ label, cells }) => (
  <tr><th scope="row" className="px-4 py-2 text-left font-normal text-slate-600 dark:text-slate-300">{label}</th>{cells.map((c, i) => <td key={i} className={`px-4 py-2 tabular-nums ${c === 'Non inclus' ? 'text-slate-500 dark:text-slate-400' : ''}`}>{c}</td>)}</tr>
);
const Usage: React.FC<{ label: string; used: number; max: number | null; note: string }> = ({ label, used, max, note }) => (
  <div><dt className="text-xs text-slate-600 dark:text-slate-300">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{formatNumber(used)}<span className="text-sm font-normal text-slate-500 dark:text-slate-400"> {max === null ? 'sans limite' : `sur ${formatNumber(max)}`}</span></dd>
    {max !== null && <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800"><div className={`h-full rounded-full ${used >= max ? 'bg-amber-500' : 'bg-violet-600'}`} style={{ width: `${Math.min(100, (used / max) * 100)}%` }} /></div>}
    <dd className="mt-1 text-xs text-slate-500 dark:text-slate-400">{note}</dd></div>
);

const SubscriptionForm: React.FC<TabProps & { data: PlanData; reload: () => void }> = ({ supabase, organizationId, data, reload, showToast }) => {
  const s = data.subscription;
  const [planCode, setPlan] = useState(s.planCode);
  const [status, setStatus] = useState(s.status);
  const [start, setStart] = useState(s.trialStartedOn ?? '');
  const [end, setEnd] = useState(s.trialEndsOn ?? '');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const done = await run(() => orgPost(supabase, 'admin/plan', { organizationId, planCode, status, trialStartedOn: start || null, trialEndsOn: end || null, version: s.version, reason }));
    if (done) { showToast('Offre enregistrée'); reload(); }
  };
  return (
    <Panel title="Attribuer une offre" subtitle="Réservé à l’équipe FLOWTYM.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField label="Offre" value={planCode} onChange={setPlan} options={data.plans.map((p) => [p.code, p.label])} />
          <SelectField label="Statut" value={status} onChange={setStatus} options={Object.entries(STATUS).map(([k, [l]]) => [k, l])} />
          <TextField label="Début d’essai" type="date" required={status === 'trialing'} value={start} onChange={setStart} />
          <TextField label="Fin d’essai" type="date" required={status === 'trialing'} min={start || undefined} value={end} onChange={setEnd} />
        </div>
        <TextField label="Motif (conservé au journal)" maxLength={300} value={reason} onChange={setReason} />
        {error && <Notice tone="error">{error}</Notice>}
        <button type="submit" className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer l’offre'}</button>
      </form>
    </Panel>
  );
};
