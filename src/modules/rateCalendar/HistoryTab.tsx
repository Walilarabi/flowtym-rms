import React, { useState } from 'react';
import { Badge, buttonClass, cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';
import { formatDateTime } from '../../components/planning/planningUi';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { LinesTable, SummaryLine } from './SimulationReview';
import type { Config, PlansData, SimLine, SimSummary } from './types';
import { Alert, Drawer, errorText, Field, field, muted, shortDate, td, th, WEEKDAYS } from './calendarUi';

type ChangeSet = { id: string; kind: 'edit' | 'recommendation' | 'undo'; operation: { type?: string; value?: number; restrictions?: object } | null; summary: SimSummary; reason: string | null; undoOf: string | null; appliedAt: string; by: string | null; undone: boolean };
type LockRow = { id: string; roomTypeId: string | null; ratePlanId: string | null; stayFrom: string; stayTo: string; weekdays: number[]; reason: string; expiresOn: string | null; createdAt: string; by: string | null; releasedAt: string | null; releasedBy: string | null; releaseReason: string | null; status: 'active' | 'released' | 'expired' | 'past' };
const LOCK_STATUS = { active: 'Actif', released: 'Levé', expired: 'Expiré', past: 'Nuits passées' };
const sign = (v?: number) => `${(v ?? 0) > 0 ? '+' : ''}${(v ?? 0).toLocaleString('fr-FR')}`;
const describe = (s: ChangeSet) => {
  if (s.kind === 'undo') return "Annulation d'un lot";
  const o = s.operation ?? {}, base = ({ set: `Tarif fixé à ${o.value}`, delta_amount: `Montant ${sign(o.value)}`, delta_pct: `Variation ${sign(o.value)} %`, copy: "Copie d'une autre période", recommendation: 'Recommandations reprises', none: 'Restrictions' } as Record<string, string>)[o.type ?? ''] ?? 'Modification';
  return base + (o.type !== 'none' && Object.keys(o.restrictions ?? {}).length ? ' et restrictions' : '');
};

export default function HistoryTab({ supabase, hotel, showToast }: ModuleViewProps) {
  const sets = useLoad(() => hotelGet<{ changeSets: ChangeSet[] }>(supabase, hotel.id, 'rate-calendar/change-sets'), [supabase, hotel.id]);
  const locks = useLoad(() => hotelGet<{ locks: LockRow[] }>(supabase, hotel.id, 'rate-calendar/locks'), [supabase, hotel.id]);
  const plans = useLoad(() => hotelGet<PlansData>(supabase, hotel.id, 'rate-plans'), [supabase, hotel.id]);
  const [open, setOpen] = useState<ChangeSet | null>(null), [release, setRelease] = useState<LockRow | null>(null);
  const config = { roomTypes: plans.data?.roomTypes ?? [], plans: (plans.data?.plans ?? []) as unknown as Config['plans'] }, canEdit = !!plans.data?.canEdit, currency = plans.data?.currency ?? hotel.currency ?? 'EUR';
  const code = (list: Array<{ id: string; code: string }>, id: string | null, all: string) => id ? list.find((x) => x.id === id)?.code ?? '—' : all;
  return (
    <div className="space-y-5">
      <Panel title="Lots appliqués" subtitle="Les 100 derniers lots. Annuler crée un lot inverse : rien n'est effacé." bodyClassName="p-0">
        {sets.error ? <div className="p-4"><Alert>{sets.error} <button type="button" className={buttonClass.link} onClick={sets.reload}>Réessayer</button></Alert></div> : !sets.data ? <div className="space-y-2 p-4" aria-busy="true"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
          : !sets.data.changeSets.length ? <EmptyState title="Aucun lot appliqué" description="Les modifications faites depuis le calendrier apparaîtront ici. Celles de l'ancien planning restent dans l'historique de chaque nuit." /> :
          <div className="overflow-x-auto"><table className="w-full min-w-[52rem]"><caption className="sr-only">Lots appliqués, du plus récent au plus ancien</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr>{['Appliqué le', 'Modification', 'Nuits'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}<th scope="col" className={cx(th, 'text-right')}>Cellules</th>{['Par', 'Motif', 'État'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}<th scope="col" className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{sets.data.changeSets.map((s) => <tr key={s.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'whitespace-nowrap text-left font-normal tabular-nums')}>{formatDateTime(s.appliedAt)}</th><td className={cx(td, 'font-medium')}>{describe(s)}</td><td className={cx(td, 'whitespace-nowrap tabular-nums')}>{s.summary.from ? `${shortDate(s.summary.from)} au ${shortDate(s.summary.to)}` : '—'}</td><td className={cx(td, 'text-right tabular-nums')}>{s.summary.changed}</td><td className={td}>{s.by ?? '—'}</td><td className={cx(td, 'max-w-60 truncate')} title={s.reason ?? undefined}>{s.reason ?? '—'}</td><td className={td}><Badge tone={s.undone ? 'neutral' : 'positive'}>{s.undone ? 'Annulé' : 'Appliqué'}</Badge></td><td className={cx(td, 'text-right')}><button type="button" className={buttonClass.link} onClick={() => setOpen(s)}>Ouvrir</button></td></tr>)}</tbody></table></div>}
      </Panel>
      <Panel title="Verrous" subtitle="Une nuit verrouillée ne change ni à la main, ni en lot, ni par l'automatisation." bodyClassName="p-0">
        {locks.error ? <div className="p-4"><Alert>{locks.error} <button type="button" className={buttonClass.link} onClick={locks.reload}>Réessayer</button></Alert></div> : !locks.data ? <div className="p-4" aria-busy="true"><Skeleton className="h-10" /></div>
          : !locks.data.locks.length ? <EmptyState compact title="Aucun verrou" description="Sélectionnez des nuits dans le calendrier pour les verrouiller." /> :
          <div className="overflow-x-auto"><table className="w-full min-w-[52rem]"><caption className="sr-only">Verrous posés et levés</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr>{['Nuits', 'Jours', 'Typologie', 'Plan', 'Motif', 'Posé', 'État'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}<th scope="col" className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{locks.data.locks.map((l) => <tr key={l.id} className="border-b border-slate-100 align-top last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'whitespace-nowrap text-left font-normal tabular-nums')}>{l.stayFrom === l.stayTo ? shortDate(l.stayFrom) : `${shortDate(l.stayFrom)} au ${shortDate(l.stayTo)}`}</th><td className={td}>{l.weekdays.length === 7 ? 'Tous' : WEEKDAYS.filter(([d]) => l.weekdays.includes(d)).map(([, , n]) => n.slice(0, 3)).join(', ')}</td><td className={td}>{code(config.roomTypes, l.roomTypeId, 'Toutes')}</td><td className={td}>{code(config.plans, l.ratePlanId, 'Tous')}</td><td className={cx(td, 'max-w-56')}>{l.reason}</td><td className={cx(td, 'text-xs')}>{formatDateTime(l.createdAt)}{l.by && <span className="block">{l.by}</span>}</td>
              <td className={td}><Badge tone={l.status === 'active' ? 'warning' : 'neutral'}>{LOCK_STATUS[l.status]}</Badge>{l.releasedAt && <span className={cx('mt-0.5 block', muted)}>{formatDateTime(l.releasedAt)} : {l.releaseReason}</span>}{l.expiresOn && !l.releasedAt && <span className={cx('mt-0.5 block', muted)}>jusqu'au {shortDate(l.expiresOn)}</span>}</td><td className={cx(td, 'text-right')}>{l.status === 'active' && canEdit && <button type="button" className={buttonClass.link} onClick={() => setRelease(l)}>Lever</button>}</td></tr>)}</tbody></table></div>}
      </Panel>
      {open && <SetDrawer {...{ supabase, hotel, open, config, canEdit, currency }} onClose={() => setOpen(null)} onDone={(m) => { setOpen(null); showToast(m); sets.reload(); }} />}
      {release && <ReasonDrawer title="Lever le verrou" text={`Les nuits redeviennent modifiables. Motif d'origine : ${release.reason}`} action="Lever le verrou" onClose={() => setRelease(null)} onSubmit={async (reason) => { await hotelPost(supabase, hotel.id, `rate-calendar/locks/${release.id}/release`, { reason }); setRelease(null); showToast('Verrou levé.'); locks.reload(); }} />}
    </div>
  );
}

const ReasonDrawer: React.FC<{ title: string; text: string; action: string; onClose: () => void; onSubmit: (reason: string) => Promise<void> }> = ({ title, text, action, onClose, onSubmit }) => {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const go = async () => { setBusy(true); setError(null); try { await onSubmit(reason); } catch (e) { setError(errorText(e)); setBusy(false); } };
  return <Drawer title={title} onClose={onClose} footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button><button type="button" className={buttonClass.primary} disabled={busy || reason.trim().length < 3} onClick={go}>{action}</button></>}>
    {error && <Alert>{error}</Alert>}<p className="text-sm">{text}</p><Field label="Motif (obligatoire)"><input autoFocus maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></Drawer>;
};

const SetDrawer: React.FC<Pick<ModuleViewProps, 'supabase' | 'hotel'> & { open: ChangeSet; config: Pick<Config, 'roomTypes' | 'plans'>; canEdit: boolean; currency: string; onClose: () => void; onDone: (m: string) => void }> = ({ supabase, hotel, open, config, canEdit, currency, onClose, onDone }) => {
  const { data, error, reload } = useLoad(() => hotelGet<{ changeSet: { lines: SimLine[] } }>(supabase, hotel.id, `rate-calendar/change-sets/${open.id}`), [open.id]);
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    setBusy(true); setProblem(null);
    try { await hotelPost(supabase, hotel.id, `rate-calendar/change-sets/${open.id}/undo`, { reason }); onDone('Lot annulé : les valeurs précédentes sont rétablies par un nouveau lot.'); }
    catch (e) { setProblem(errorText(e)); setBusy(false); }
  };
  return (
    <Drawer wide title={describe(open)} subtitle={`Appliqué le ${formatDateTime(open.appliedAt)}${open.by ? ` par ${open.by}` : ''}`} onClose={onClose}>
      {problem && <Alert>{problem}</Alert>}
      <SummaryLine summary={open.summary} currency={currency} />
      {canEdit && !open.undone && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void undo(); }}><Field label="Motif de l'annulation" hint="Refusée si une des cellules a changé depuis, ou si elle est verrouillée." className="min-w-56 flex-1"><input required minLength={3} maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><button type="submit" className={cx(buttonClass.secondary, 'mb-5')} disabled={busy}>{busy ? 'Annulation…' : 'Annuler ce lot'}</button></form>}
      {open.undone && <Alert tone="info">Ce lot a été annulé par un lot inverse.</Alert>}
      {error ? <Alert>{error} <button type="button" className={buttonClass.link} onClick={reload}>Réessayer</button></Alert> : !data ? <Skeleton className="h-40" /> : <LinesTable lines={data.changeSet.lines} config={config} currency={currency} />}
    </Drawer>
  );
};
