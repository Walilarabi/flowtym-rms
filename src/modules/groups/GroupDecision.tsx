import React, { useState } from 'react';
import { Badge, buttonClass, cx, Panel } from '../../components/ui/primitives';
import { dateTimeFr, Field, inputClass, money, Notice, Segmented, toNumber } from '../commercial/ui';
import { DECISION, FIELD_LABELS, NEXT, OPEN, STATUS, type Decision, type FullRequest, type GroupEvent, type Status } from './model';

type Props = {
  request: FullRequest; events: GroupEvent[]; canManage: boolean; busy: boolean;
  /** null quand une décision est possible, sinon ce qu'il faut faire d'abord. */
  blocked: string | null; suggestedRate: number | null;
  onDecide: (decision: Decision, rate: number | null, reason: string) => void; onStatus: (status: Status, reason: string) => void;
};
const TRANSITION: Partial<Record<Status, string>> = { inquiry: 'Rouvrir le dossier', offered: 'Proposition faite', option: "Passer en option", confirmed: 'Confirmer', lost: 'Marquer perdu', cancelled: 'Annuler le groupe' };

export const GroupDecision: React.FC<Props> = ({ request, events, canManage, busy, blocked, suggestedRate, onDecide, onStatus }) => {
  const [decision, setDecision] = useState<Decision>('accept');
  const [rate, setRate] = useState(suggestedRate === null ? '' : String(suggestedRate).replace('.', ','));
  const [reason, setReason] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const value = toNumber(rate), open = OPEN.includes(request.status);
  const ready = reason.trim().length >= 3 && (decision === 'decline' || (value !== null && value > 0));
  const closing = (s: Status) => ['lost', 'cancelled'].includes(s) || !open && request.status !== 'confirmed';
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="Décision et statut" actions={<Badge tone={STATUS[request.status].tone}>{STATUS[request.status].label}</Badge>}>
        {request.decision && <p className="mb-3 text-sm text-slate-700 dark:text-slate-200">Décision en vigueur : <strong>{DECISION[request.decision]}</strong>{request.decided_rate !== null && ` à ${money(Number(request.decided_rate), request.currency, 2)}`}, le {dateTimeFr(request.decided_at)}.</p>}
        {!canManage ? <Notice>Votre rôle permet de consulter ce dossier, pas de le décider.</Notice> : <>
          {open && (blocked ? <Notice>{blocked}</Notice> : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) onDecide(decision, decision === 'decline' ? null : value, reason.trim()); }}>
            <Segmented label="Décision" value={decision} onChange={setDecision} options={(Object.keys(DECISION) as Decision[]).map((d) => ({ id: d, label: DECISION[d] }))} />
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              {decision !== 'decline' && <Field label={`Tarif retenu (${request.currency})`}>{(p) => <input {...p} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />}</Field>}
              <Field label="Motif (obligatoire, conservé au journal)" className={decision === 'decline' ? 'sm:col-span-2' : ''}>{(p) => <input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            </div>
            <button className={buttonClass.primary} disabled={busy || !ready}>Enregistrer la décision</button>
            <p className="text-xs text-slate-500 dark:text-slate-400">Rien n'est envoyé au client ni au PMS : la réponse et le blocage des chambres restent à faire.</p>
          </form>)}
          <div className={cx('space-y-2', open && 'mt-5 border-t border-slate-100 pt-4 dark:border-slate-800')}>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Motif du changement de statut (obligatoire pour clore ou rouvrir)
              <input className={cx(inputClass, 'mt-1')} maxLength={500} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} /></label>
            <div className="flex flex-wrap gap-2">{NEXT[request.status].map((s) => {
              const needsDecision = s === 'confirmed' && request.decision !== 'accept';
              return <button key={s} type="button" className={buttonClass.secondary} title={needsDecision ? 'Enregistrez d’abord la décision « Accepter ».' : undefined} disabled={busy || needsDecision || (closing(s) && statusReason.trim().length < 3)} onClick={() => onStatus(s, statusReason.trim())}>{TRANSITION[s]}</button>;
            })}</div>
            {NEXT[request.status].includes('confirmed') && request.decision !== 'accept' && <p className="text-xs text-slate-500 dark:text-slate-400">« Confirmer » devient possible après une décision « Accepter ».</p>}
          </div>
        </>}
      </Panel>
      <Panel title="Journal" subtitle="Chaque version, statut et décision. Non modifiable.">
        <ol className="max-h-80 space-y-3 overflow-y-auto text-sm" tabIndex={0} aria-label="Journal du dossier">{events.map((e) => <li key={e.id} className="border-l-2 border-slate-200 pl-3 dark:border-slate-700">
          <p className="font-medium text-slate-900 dark:text-white">{e.action === 'created' ? 'Dossier créé' : e.action === 'updated' ? `Modifié : ${e.changed.map((k) => FIELD_LABELS[k] ?? k).join(', ') || 'aucun champ'}`
            : e.action === 'status_changed' ? `Statut : ${STATUS[e.status].label}` : `Décision : ${e.decision ? DECISION[e.decision] : ''}${e.rate !== null ? ` à ${money(e.rate, request.currency, 2)}` : ''}`}</p>
          {e.reason && <p className="text-slate-700 dark:text-slate-200">{e.reason}</p>}
          <p className="text-xs text-slate-500 dark:text-slate-400">{dateTimeFr(e.at)}, {e.actor ?? 'utilisateur'}, version {e.version}</p></li>)}</ol>
      </Panel>
    </div>
  );
};
