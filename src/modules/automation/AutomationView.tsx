import React, { useState } from 'react';
import { OctagonX, Play } from 'lucide-react';
import { buttonClass, PageHeader, Panel } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { dangerButton, ErrorPanel, Field, fmtNumber, fmtStamp, inputClass, LoadingPanel, Modal, Notice, useAction } from '../alerts/ui';
import { AuditJournal } from './AuditJournal';
import { GuardrailsForm } from './GuardrailsForm';
import { ModePanel } from './ModePanel';
import { RunJournal } from './RunJournal';
import type { AutomationResponse } from './types';

const FAULTS = [['none', 'Aucun incident'], ['rejected', 'Une écriture ignorée par le canal'], ['wrong_value', 'Une valeur mal enregistrée par le canal']] as const;

export default function AutomationView(props: ModuleViewProps) {
  const { supabase, hotel, showToast } = props;
  const { data, error, reload } = useLoad(() => hotelGet<AutomationResponse>(supabase, hotel.id, 'automation'), [hotel.id]);
  const [fault, setFault] = useState<string>('none'), [dialog, setDialog] = useState<'stop' | 'restart' | null>(null), [text, setText] = useState(''), { busy, run, error: actionError, clearError } = useAction(showToast);
  const act = async (path: string, body: unknown, done: string) => { const ok = await run(() => hotelPost(supabase, hotel.id, `automation/${path}`, body), done); if (ok) { setDialog(null); setText(''); reload(); } };
  const simulate = async () => { let msg = ''; if (await run(async () => { const r = await hotelPost<{ status: string; counts: { wouldApply: number; blocked: number } }>(supabase, hotel.id, 'automation/simulate', { fault }); msg = r.status === 'rolled_back' ? 'Écart de relecture détecté : le lot simulé a été annulé' : `Simulation terminée : ${r.counts.wouldApply} autorisées, ${r.counts.blocked} bloquées`; })) { showToast(msg); reload(); } };
  const common = { supabase, hotel, showToast, onChanged: reload };
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={hotel.name} title="Automatisation" description="Aucun tarif ne sort de FLOWTYM : aucun canal n'est connecté en écriture."
        actions={data?.canManage && !data.emergencyStop && <button type="button" className={dangerButton} onClick={() => { clearError(); setDialog('stop'); }}><OctagonX size={15} />Arrêt d'urgence</button>} />
      {error ? <ErrorPanel message={error} onRetry={reload} /> : !data ? <LoadingPanel label="Chargement de l'automatisation" /> : <>
        {data.emergencyStop && <div role="status"><Notice tone="danger"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p><span className="font-semibold">Arrêt d'urgence enclenché</span> le {fmtStamp(data.emergencyStop.at)}{data.emergencyStop.by ? ` par ${data.emergencyStop.by}` : ''}{data.emergencyStop.reason ? `. Motif : ${data.emergencyStop.reason}` : ''}. Toutes les propositions sont bloquées.</p>{data.canManage && <button type="button" className={buttonClass.secondary} onClick={() => { clearError(); setDialog('restart'); }}>Autoriser la reprise</button>}</div></Notice></div>}
        {!data.canManage && <Notice>Consultation seule : un revenue manager ou un administrateur modifie ces réglages.</Notice>}
        <ModePanel {...common} data={data} />
        <Panel title="Simulation" bodyClassName="p-0" subtitle="Applique vos garde-fous aux recommandations en attente des 120 prochaines nuits, sur un canal fictif.">
          {data.canManage && <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800 sm:flex-row sm:items-end"><Field label="Incident à reproduire" className="sm:w-80">{(id) => <select id={id} className={inputClass} value={fault} onChange={(e) => setFault(e.target.value)}>{FAULTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
            <button type="button" disabled={busy || !data.guardrailsSavedAt} className={buttonClass.primary} onClick={simulate}><Play size={15} />{busy ? 'En cours…' : 'Lancer une simulation'}</button>
            {!data.guardrailsSavedAt && <p className="text-xs text-slate-600 dark:text-slate-400">Enregistrez d'abord les garde-fous ci-dessous.</p>}
            <div className="flex items-center gap-3 sm:ml-auto"><span className="text-xs tabular-nums text-slate-600 dark:text-slate-400">{fmtNumber(data.simulatedRates)} tarifs sur le canal simulé</span><button type="button" disabled={busy || !data.simulatedRates} className={buttonClass.secondary} onClick={() => act('simulated-channel/reset', {}, 'Canal simulé remis à zéro')}>Remettre à zéro</button></div></div>}
          <RunJournal {...common} data={data} />
        </Panel>
        <GuardrailsForm supabase={supabase} hotel={hotel} showToast={showToast} data={data} onSaved={reload} />
        <Panel title="Journal d'audit" subtitle="50 derniers faits, non modifiables" bodyClassName="p-0"><AuditJournal data={data} /></Panel>
      </>}
      {dialog === 'stop' && <Modal error={actionError} title="Arrêt d'urgence" onClose={() => setDialog(null)} footer={<><button type="button" className={buttonClass.secondary} onClick={() => setDialog(null)}>Annuler</button><button type="submit" form="stop" disabled={busy} className={dangerButton}>Arrêter maintenant</button></>}>
        <form id="stop" className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act('emergency-stop', { reason: text }, 'Arrêt d\'urgence enclenché'); }}><p className="text-sm text-slate-700 dark:text-slate-300">Toutes les propositions seront bloquées et la validation groupée suspendue. Le mode choisi est conservé. La reprise demandera une double authentification.</p><Field label="Motif (facultatif)">{(id) => <input id={id} maxLength={500} className={inputClass} value={text} onChange={(e) => setText(e.target.value)} />}</Field></form></Modal>}
      {dialog === 'restart' && data && <Modal error={actionError} title="Autoriser la reprise" onClose={() => setDialog(null)} footer={<><button type="button" className={buttonClass.secondary} onClick={() => setDialog(null)}>Annuler</button><button type="submit" form="restart" disabled={busy} className={buttonClass.primary}>Autoriser la reprise</button></>}>
        <form id="restart" className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act('restart', { note: text }, 'Reprise autorisée'); }}>{data.aal !== 'aal2' && <Notice tone="warning">Cette session n'a pas de double authentification : la demande sera refusée. Reconnectez-vous avec votre second facteur.</Notice>}<Field label="Pourquoi l'automatisation peut reprendre">{(id) => <textarea id={id} required rows={3} maxLength={500} className={inputClass} value={text} onChange={(e) => setText(e.target.value)} />}</Field></form></Modal>}
    </div>);
}
