import React, { useState } from 'react';
import { Download } from 'lucide-react';
import type { PublicationLine } from '../../../supabase/functions/revenue-api/_shared/rateCalendar.ts';
import { Badge, buttonClass, cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';
import { addDaysIso, formatDateLong, formatDateTime, todayIso } from '../../components/planning/planningUi';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { download } from './publicationExport';
import type { PlansData } from './types';
import { Alert, Check, Drawer, errorText, Field, field, money, muted, restrictionTags, shortDate, td, th } from './calendarUi';

type Status = 'ready_simulation' | 'blocked' | 'cancelled';
type Summary = { ready: number; excluded: number; withWarnings: number; identical: number };
type Item = { id: string; status: Status; from: string; to: string; summary: Summary; note: string | null; by: string | null; createdAt: string; cancelledAt: string | null };
type Detail = Omit<Item, 'by' | 'cancelledAt'> & { lines: PublicationLine[]; changedSince: number | null };
const STATUS: Record<Status, [string, 'positive' | 'negative' | 'neutral']> = { ready_simulation: ['Prêt à publier (simulation)', 'positive'], blocked: ['Bloqué', 'negative'], cancelled: ['Annulé', 'neutral'] };

export default function PublicationTab({ supabase, hotel, showToast }: ModuleViewProps) {
  const list = useLoad(() => hotelGet<{ notice: string; publications: Item[] }>(supabase, hotel.id, 'rate-calendar/publications'), [supabase, hotel.id]);
  const plans = useLoad(() => hotelGet<PlansData>(supabase, hotel.id, 'rate-plans'), [supabase, hotel.id]);
  const [form, setForm] = useState({ from: todayIso(), to: addDaysIso(todayIso(), 30), roomTypeIds: [] as string[], ratePlanIds: [] as string[], onlyDifferences: true, note: '' }), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null);
  const pick = (k: 'roomTypeIds' | 'ratePlanIds', id: string, on: boolean) => setForm({ ...form, [k]: on ? [...form[k], id] : form[k].filter((x) => x !== id) });
  const prepare = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { const r = await hotelPost<{ id: string }>(supabase, hotel.id, 'rate-calendar/publications/prepare', form); list.reload(); setOpen(r.id); }
    catch (x) { setError(errorText(x)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5">
      <Alert tone="info"><strong className="font-semibold">Aucun canal n'est connecté.</strong> Cette page prépare et contrôle un lot de tarifs, puis l'exporte. Rien n'est envoyé au PMS, au channel manager ni aux OTA.</Alert>
      {plans.data?.canEdit && <Panel title="Préparer un lot" subtitle="Seuls les tarifs enregistrés dans Flowtym sont repris. Bornes, verrous, validité des plans et fraîcheur du relevé PMS sont contrôlés.">
        <form className="space-y-4" onSubmit={prepare}>
          {error && <Alert>{error}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Field label="Première nuit"><input type="date" required className={field} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field><Field label="Dernière nuit"><input type="date" required min={form.from} className={field} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field><Field label="Note (facultatif)" className="sm:col-span-2"><input className={field} maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field></div>
          <div className="grid gap-4 sm:grid-cols-2">{([['roomTypeIds', 'Typologies (aucune cochée : toutes)', plans.data.roomTypes], ['ratePlanIds', 'Plans (aucun coché : tous)', plans.data.plans]] as const).map(([k, l, items]) => <fieldset key={k}><legend className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">{l}</legend><div className="flex flex-wrap gap-x-4 gap-y-1.5">{items.filter((x) => x.isActive).map((x) => <Check key={x.id} checked={form[k].includes(x.id)} onChange={(on) => pick(k, x.id, on)}>{x.code}</Check>)}</div></fieldset>)}</div>
          <Check checked={form.onlyDifferences} onChange={(v) => setForm({ ...form, onlyDifferences: v })}>Seulement ce qui diffère du dernier relevé PMS</Check>
          <button type="submit" disabled={busy} className={buttonClass.primary}>{busy ? 'Contrôle en cours…' : 'Préparer et contrôler'}</button>
        </form></Panel>}
      <Panel title="Lots préparés" subtitle="Un lot est une photo des tarifs au moment de la préparation." bodyClassName="p-0">
        {list.error ? <div className="p-4"><Alert>{list.error} <button type="button" className={buttonClass.link} onClick={list.reload}>Réessayer</button></Alert></div> : !list.data ? <div className="p-4" aria-busy="true"><Skeleton className="h-10" /></div> : !list.data.publications.length ? <EmptyState title="Aucun lot préparé" /> :
          <div className="relative overflow-x-auto"><table className="w-full min-w-[46rem]"><caption className="sr-only">Lots préparés</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr><th scope="col" className={th}>Préparé le</th><th scope="col" className={th}>Nuits</th><th scope="col" className={cx(th, 'text-right')}>Prêtes</th><th scope="col" className={cx(th, 'text-right')}>Exclues</th><th scope="col" className={cx(th, 'text-right')}>À vérifier</th><th scope="col" className={th}>État</th><th scope="col" className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{list.data.publications.map((p) => <tr key={p.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'text-left font-normal')}>{formatDateTime(p.createdAt)}{p.by && <span className={cx('block', muted)}>{p.by}</span>}</th><td className={cx(td, 'tabular-nums')}>{shortDate(p.from)} au {shortDate(p.to)}</td><td className={cx(td, 'text-right tabular-nums')}>{p.summary.ready}</td><td className={cx(td, 'text-right tabular-nums')}>{p.summary.excluded}</td><td className={cx(td, 'text-right tabular-nums')}>{p.summary.withWarnings}</td><td className={td}><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge></td><td className={cx(td, 'text-right')}><button type="button" className={buttonClass.link} onClick={() => setOpen(p.id)}>Ouvrir</button></td></tr>)}</tbody></table></div>}
      </Panel>
      {open && <PublicationDrawer supabase={supabase} hotel={hotel} id={open} canEdit={!!plans.data?.canEdit} onClose={() => setOpen(null)} onCancelled={() => { setOpen(null); showToast('Lot annulé.'); list.reload(); }} />}
    </div>
  );
}

const PublicationDrawer: React.FC<Pick<ModuleViewProps, 'supabase' | 'hotel'> & { id: string; canEdit: boolean; onClose: () => void; onCancelled: () => void }> = ({ supabase, hotel, id, canEdit, onClose, onCancelled }) => {
  const { data, error, reload } = useLoad(() => hotelGet<{ notice: string; publication: Detail }>(supabase, hotel.id, `rate-calendar/publications/${id}`), [id]);
  const [limit, setLimit] = useState(100), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), p = data?.publication, right = cx(td, 'whitespace-nowrap text-right tabular-nums');
  const act = async (work: () => Promise<void>) => { setBusy(true); setProblem(null); try { await work(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const file = (f: 'csv' | 'xlsx') => act(() => download(p!.lines, `simulation-tarifs-${p!.from}-${p!.to}`, f));
  return (
    <Drawer wide title="Lot de publication préparé" subtitle={p && `Nuits du ${shortDate(p.from)} au ${shortDate(p.to)}, préparé le ${formatDateTime(p.createdAt)}`} onClose={onClose}
      footer={p && <>{canEdit && p.status !== 'cancelled' && <button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => act(async () => { await hotelPost(supabase, hotel.id, `rate-calendar/publications/${id}/cancel`); onCancelled(); })}>Annuler ce lot</button>}<button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => file('csv')}><Download size={15} /> CSV</button><button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => file('xlsx')}><Download size={15} /> Excel</button></>}>
      {problem && <Alert>{problem}</Alert>}
      {error ? <Alert>{error} <button type="button" className={buttonClass.link} onClick={reload}>Réessayer</button></Alert> : !p ? <Skeleton className="h-60" /> : <>
        <p className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge><span className="text-sm tabular-nums">{p.summary.ready} prête(s), {p.summary.excluded} exclue(s), {p.summary.withWarnings} à vérifier, {p.summary.identical} identique(s) au PMS</span></p>
        <p className={muted}>{data!.notice}</p>
        {p.note && <p className="text-sm">{p.note}</p>}
        {!!p.changedSince && <Alert tone="warning">{p.changedSince} tarif(s) ont changé depuis la préparation : préparez un nouveau lot avant de l'utiliser.</Alert>}
        <div className="relative overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"><table className="w-full min-w-[46rem]"><caption className="sr-only">Lignes du lot</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr><th scope="col" className={th}>Nuit</th><th scope="col" className={th}>Typologie</th><th scope="col" className={th}>Plan</th><th scope="col" className={cx(th, 'text-right')}>Tarif</th><th scope="col" className={cx(th, 'text-right')}>PMS observé</th><th scope="col" className={th}>Restrictions</th><th scope="col" className={th}>Contrôles</th></tr></thead>
          <tbody>{p.lines.slice(0, limit).map((l) => <tr key={l.stayDate + l.roomTypeId + l.ratePlanId} className="border-b border-slate-100 align-top last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'whitespace-nowrap text-left font-medium')}>{formatDateLong(l.stayDate)}</th><td className={td}>{l.roomTypeCode}</td><td className={td}>{l.ratePlanCode}</td><td className={cx(right, 'font-semibold')}>{money(l.rate, l.currency)}</td><td className={right}>{money(l.pmsRate, l.currency)}</td><td className={cx(td, 'text-xs')}>{restrictionTags(l).map((t) => t.text).join(', ') || '—'}</td>
            <td className={cx(td, 'text-xs')}>{l.errors.length ? <><Badge tone="negative">Exclue</Badge> {l.errors.join(', ')}</> : l.warnings.length ? <><Badge tone="warning">À vérifier</Badge> {l.warnings.join(', ')}</> : <Badge tone="positive">Prête</Badge>}{!!l.info.length && <span className="block">{l.info.join(', ')}</span>}</td></tr>)}</tbody></table></div>
        {p.lines.length > limit && <button type="button" className={buttonClass.link} onClick={() => setLimit(limit + 500)}>Afficher plus ({(p.lines.length - limit).toLocaleString('fr-FR')} lignes restantes)</button>}
      </>}
    </Drawer>
  );
};
