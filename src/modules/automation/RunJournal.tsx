import React, { useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { Badge, buttonClass, cx, EmptyState } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { ErrorPanel, fmtDay, fmtMoney, fmtStamp, LoadingPanel, Modal, Notice, selectClass, td, th, useAction } from '../alerts/ui';
import { MODES, OUTCOME, RECONCILIATION, RUN_STATUS, type AutomationResponse, type RunDetail, type RunItem } from './types';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { data: AutomationResponse; onChanged: () => void };
const num = `${td} text-right tabular-nums whitespace-nowrap`;

const ItemRow: React.FC<{ item: RunItem; selectable: boolean; selected: boolean; onToggle: () => void }> = ({ item: i, selectable, selected, onToggle }) => {
  const [open, setOpen] = useState(false), blocked = i.rules.filter((r) => r.status === 'block'), o = OUTCOME[i.outcome] ?? { label: i.outcome, tone: 'neutral' as const }, name = `${i.roomType}, ${fmtDay(i.stay_date)}`;
  return <>
    <tr className="border-t border-slate-100 dark:border-slate-800">{selectable && <td className={td}>{i.outcome === 'would_apply' && i.recommendationStatus === 'pending' && <input type="checkbox" aria-label={`Sélectionner ${name}`} className="h-4 w-4 accent-violet-600" checked={selected} onChange={onToggle} />}</td>}
      <td className={`${td} whitespace-nowrap`}>{fmtDay(i.stay_date)}</td><td className={td}>{i.roomType}<span className="block text-xs text-slate-500 dark:text-slate-400">{i.plan}</span></td><td className={num}>{fmtMoney(i.previous_rate, i.currency, 2)}</td><td className={num}>{fmtMoney(i.proposed_rate, i.currency, 2)}</td>
      <td className={td}><Badge tone={o.tone}>{o.label}</Badge>{blocked.length > 0 && <span className="mt-1 block text-xs text-slate-600 dark:text-slate-400">{blocked.map((r) => r.label).join(', ')}</span>}{i.recommendationStatus && i.recommendationStatus !== 'pending' && <span className="mt-1 block text-xs text-slate-600 dark:text-slate-400">recommandation déjà décidée</span>}</td>
      <td className={`${td} text-xs`}>{RECONCILIATION[i.reconciliation ?? ''] ?? 'n. d.'}</td>
      <td className={td}>{i.rules.length > 0 && <button type="button" aria-expanded={open} aria-label={`Règles pour ${name}`} className={buttonClass.link} onClick={() => setOpen(!open)}>Règles<ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} /></button>}</td></tr>
    {open && <tr><td colSpan={8} className="bg-slate-50 px-4 py-3 dark:bg-slate-950/40"><ul className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">{i.rules.map((r) => <li key={r.code} className={r.status === 'block' ? 'font-medium text-rose-800 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'}>{r.status === 'block' ? 'Bloque' : 'Passe'} · {r.label} : {r.detail}</li>)}</ul></td></tr>}
  </>;
};

const RunModal: React.FC<Props & { runId: string; onClose: () => void }> = ({ runId, onClose, data, supabase, hotel, showToast, onChanged }) => {
  const { data: d, error, reload } = useLoad(() => hotelGet<RunDetail>(supabase, hotel.id, `automation/runs/${runId}`), [hotel.id, runId]);
  const [outcome, setOutcome] = useState(''), [picked, setPicked] = useState<Set<string>>(new Set()), [limit, setLimit] = useState(100), { busy, run, error: actionError } = useAction(showToast);
  const listed = data.runs.find((r) => r.id === runId), assist = data.canManage && data.mode === 'assistance' && !data.emergencyStop && d?.run.kind === 'run' && d.run.status === 'completed';
  const open = d?.items.filter((i) => i.outcome === 'would_apply' && i.recommendationStatus === 'pending') ?? [], shown = d?.items.filter((i) => !outcome || i.outcome === outcome) ?? [];
  const accept = async () => { let text = ''; if (await run(async () => { const r = await hotelPost<{ accepted: number; refused: Array<{ reason: string }> }>(supabase, hotel.id, `automation/runs/${runId}/accept`, { itemIds: [...picked].slice(0, 200) }); text = `${r.accepted} recommandation(s) acceptée(s)${r.refused.length ? `, ${r.refused.length} refusée(s) : ${r.refused[0].reason}` : ''}. Rien n'est publié.`; })) { showToast(text); setPicked(new Set()); reload(); onChanged(); } };
  const undo = async () => { if (await run(() => hotelPost(supabase, hotel.id, `automation/runs/${runId}/rollback`), 'Tarifs simulés rétablis')) { onChanged(); onClose(); } };
  return <Modal wide error={actionError} title={d?.run.kind === 'rollback' ? 'Retour arrière simulé' : 'Journal de la simulation'} onClose={onClose} footer={<>
    {data.canManage && listed?.kind === 'run' && listed.status === 'completed' && !listed.rolledBack && (listed.counts.wouldApply ?? 0) > 0 && <button type="button" disabled={busy} className={buttonClass.secondary} onClick={undo}><RotateCcw size={15} />Annuler cette simulation</button>}
    {assist && <button type="button" disabled={busy || !picked.size} className={buttonClass.primary} onClick={accept}>Accepter {picked.size} recommandation(s)</button>}
    <button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button></>}>
    {error ? <ErrorPanel message={error} onRetry={reload} /> : !d ? <LoadingPanel label="Chargement du journal" /> : <div className="space-y-4">
      <Notice>Canal simulé : aucun PMS ni channel manager n'a reçu ces tarifs. {fmtStamp(d.run.created_at)}, {d.run.actorName ?? 'auteur inconnu'}.</Notice>
      {assist && open.length > 0 && <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">Accepter enregistre votre décision sur la recommandation, comme dans Décisions RM. La simulation doit dater de moins de 4 heures.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><select aria-label="Filtrer par résultat" className={selectClass} value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">Tous les résultats ({d.items.length})</option>{[...new Set(d.items.map((i) => i.outcome))].map((o) => <option key={o} value={o}>{OUTCOME[o]?.label ?? o} ({d.items.filter((i) => i.outcome === o).length})</option>)}</select>
        {assist && open.length > 0 && <button type="button" className={buttonClass.link} onClick={() => setPicked(picked.size ? new Set() : new Set(open.slice(0, 200).map((i) => i.id)))}>{picked.size ? 'Tout désélectionner' : `Sélectionner les ${Math.min(200, open.length)} autorisées`}</button>}</div>
      {shown.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Propositions de la simulation"><table className="w-full min-w-[42rem]"><thead><tr>{assist && <th scope="col" className={th}><span className="sr-only">Sélection</span></th>}<th scope="col" className={th}>Nuit</th><th scope="col" className={th}>Typologie</th><th scope="col" className={`${th} text-right`}>Avant</th><th scope="col" className={`${th} text-right`}>{d.run.kind === 'rollback' ? 'Rétabli' : 'Proposé'}</th><th scope="col" className={th}>Résultat</th><th scope="col" className={th}>Relecture</th><th scope="col" className={th}><span className="sr-only">Détail</span></th></tr></thead>
        <tbody>{shown.slice(0, limit).map((i) => <ItemRow key={i.id} item={i} selectable={!!assist} selected={picked.has(i.id)} onToggle={() => { const n = new Set(picked); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); setPicked(n); }} />)}</tbody></table></div> : <EmptyState compact title="Aucune proposition" description="Aucune recommandation en attente ne changeait un tarif." />}
      {shown.length > limit && <button type="button" className={buttonClass.secondary} onClick={() => setLimit(limit + 200)}>Afficher plus ({shown.length - limit} restantes)</button>}
    </div>}</Modal>;
};

export const RunJournal: React.FC<Props> = (props) => {
  const { data } = props, [openId, setOpenId] = useState<string | null>(null);
  if (!data.runs.length) return <EmptyState compact title="Aucune simulation" description="Lancez-en une pour voir ce que vos garde-fous laisseraient passer." />;
  return <><ul className="divide-y divide-slate-100 dark:divide-slate-800">{data.runs.map((r) => { const s = (r.kind === 'rollback' && r.status === 'rolled_back' ? RUN_STATUS.completed : RUN_STATUS[r.status]) ?? { label: r.status, tone: 'neutral' as const }, c = r.counts, bad = Number(r.reconciliation.mismatched ?? 0); return (
    <li key={r.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">{r.kind === 'run' ? 'Simulation' : 'Retour arrière'} du {fmtStamp(r.created_at)}<Badge tone={s.tone}>{s.label}</Badge>{r.rolledBack && <Badge>Annulée ensuite</Badge>}</p>
      <p className="mt-0.5 text-xs tabular-nums text-slate-600 dark:text-slate-400">{r.kind === 'run' ? `${c.wouldApply ?? 0} autorisées, ${c.blocked ?? 0} bloquées, ${c.unchanged ?? 0} déjà en place, ${c.hold ?? 0} à maintenir` : `${c.restored ?? 0} tarifs rétablis, ${c.conflicts ?? 0} conflits`}{bad > 0 ? ` · ${bad} écart(s) de relecture, lot entier annulé` : ''} · {MODES[r.mode].label} · {r.actorName ?? 'auteur inconnu'}</p></div>
      <button type="button" className={cx(buttonClass.secondary, 'shrink-0')} onClick={() => setOpenId(r.id)}>Voir le détail</button></li>); })}</ul>
    {openId && <RunModal key={openId} {...props} runId={openId} onClose={() => setOpenId(null)} />}</>;
};
