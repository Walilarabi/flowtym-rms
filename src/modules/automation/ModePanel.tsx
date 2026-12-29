import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import { Badge, buttonClass, cx, Panel } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { ModuleViewProps } from '../types';
import { Field, inputClass, Modal, Notice, useAction } from '../alerts/ui';
import { MODES, type AutomationResponse, type Mode } from './types';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { data: AutomationResponse; onChanged: () => void };
const Prerequisites: React.FC<{ items: AutomationResponse['prerequisites'] }> = ({ items }) => (
  <ul className="space-y-2.5">{items.map((p) => <li key={p.code} className="flex gap-2.5 text-sm">{p.ok ? <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-300" /> : <X size={16} aria-hidden className="mt-0.5 shrink-0 text-rose-700 dark:text-rose-300" />}
    <span><span className="font-medium text-slate-900 dark:text-white">{p.label}</span> <span className="text-xs text-slate-600 dark:text-slate-400">({p.ok ? 'rempli' : 'manquant'})</span><span className="block text-xs leading-relaxed text-slate-600 dark:text-slate-400">{p.detail}</span></span></li>)}</ul>
);

const ActivateAutopilot: React.FC<Props & { onClose: () => void }> = ({ data, supabase, hotel, onChanged, onClose }) => {
  const [typed, setTyped] = useState(''), [refusal, setRefusal] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setRefusal(null);
    try { await hotelPost(supabase, hotel.id, 'automation/mode', { mode: 'autopilot', version: data.version, confirmation: typed }); onClose(); }
    catch (x) { setRefusal(x instanceof Error ? x.message : 'Activation refusée'); }
    finally { setBusy(false); onChanged(); }
  };
  return <Modal title="Demander l'activation de l'autopilote" onClose={onClose} footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button><button type="submit" form="autopilot" disabled={busy || typed !== data.confirmationText} className={buttonClass.primary}>Demander l'activation</button></>}>
    <form id="autopilot" onSubmit={submit} className="space-y-4">
      {!data.autopilotAvailable && <Notice tone="warning">Des prérequis manquent : le serveur refusera la demande et l'inscrira au journal.</Notice>}
      <Prerequisites items={data.prerequisites} />
      <p className="text-xs text-slate-600 dark:text-slate-400">Double authentification : {data.aal === 'aal2' ? 'active dans cette session.' : 'absente de cette session, elle sera exigée.'}</p>
      <Field label={`Saisissez exactement : ${data.confirmationText}`}>{(id) => <input id={id} autoComplete="off" className={inputClass} value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field>
      {refusal && <div role="alert"><Notice tone="danger">{refusal}</Notice></div>}
    </form></Modal>;
};

export const ModePanel: React.FC<Props> = (props) => {
  const { data, supabase, hotel, showToast, onChanged } = props, [asking, setAsking] = useState(false), { busy, run } = useAction(showToast);
  const choose = async (mode: Mode) => { if (mode === 'autopilot') setAsking(true); else if (await run(() => hotelPost(supabase, hotel.id, 'automation/mode', { mode, version: data.version }), `Mode ${MODES[mode].label} actif`)) onChanged(); };
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <Panel title="Mode" className="lg:col-span-3" bodyClassName="p-0"><ul className="divide-y divide-slate-100 dark:divide-slate-800">{(Object.keys(MODES) as Mode[]).map((m) => { const on = data.mode === m; return (
        <li key={m} className={cx('flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between', on && 'bg-violet-50/60 dark:bg-violet-950/20')}><div className="min-w-0"><p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">{MODES[m].label}{on && <Badge tone="accent">Actif</Badge>}{m === 'autopilot' && !on && !data.autopilotAvailable && <Badge>Indisponible</Badge>}</p><p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{MODES[m].text}</p></div>
          {data.canManage && !on && <button type="button" disabled={busy} className={cx(buttonClass.secondary, 'shrink-0')} onClick={() => choose(m)}>{m === 'autopilot' ? 'Demander l\'activation' : 'Activer'}</button>}</li>); })}</ul></Panel>
      <Panel title="Prérequis de l'autopilote" subtitle="Vérifiés par le serveur à chaque demande" className="lg:col-span-2"><Prerequisites items={data.prerequisites} /></Panel>
      {asking && <ActivateAutopilot {...props} onClose={() => setAsking(false)} />}
    </div>);
};
