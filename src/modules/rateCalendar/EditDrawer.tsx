import React, { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, cx } from '../../components/ui/primitives';
import { parseOptionalNumber } from '../../components/planning/planningUi';
import { ROUNDING_LABELS, type RoundingRule } from '../../domain/tariffRules';
import { hotelPost } from '../api';
import type { CalendarData, Simulation, Target } from './types';
import { Alert, Check, Drawer, errorText, Field, field, muted, shortDate, WeekdayMask } from './calendarUi';
import { LinesTable, SummaryLine } from './SimulationReview';

export type EditScope = { kind: 'cells'; cells: Target[]; preset?: 'accept' | 'modify'; value?: number } | { kind: 'range'; from: string; to: string; roomTypeIds: string[] };
type Op = 'none' | 'set' | 'delta_amount' | 'delta_pct' | 'copy' | 'recommendation' | 'modify';
const OPS: Array<[Op, string]> = [['set', 'Fixer le tarif'], ['delta_amount', 'Ajouter ou retirer un montant'], ['delta_pct', 'Augmenter ou baisser en %'], ['copy', "Copier d'une autre période"], ['recommendation', 'Reprendre les recommandations'], ['none', 'Restrictions seulement']];
type Tri = '' | 'on' | 'off';
type Stay = { mode: '' | 'set' | 'clear'; value: string };
const toggle = (list: string[], id: string, on: boolean) => on ? [...list, id] : list.filter((x) => x !== id);

export default function EditDrawer({ supabase, hotelId, data, scope, onClose, onDone }: { supabase: SupabaseClient; hotelId: string; data: CalendarData; scope: EditScope; onClose: () => void; onDone: (m: string) => void }) {
  const preset = scope.kind === 'cells' ? scope.preset : undefined;
  const [range, setRange] = useState(scope.kind === 'range' ? scope : { from: data.today, to: data.today, roomTypeIds: [] as string[] }), [days, setDays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [plans, setPlans] = useState<string[]>(data.ratePlanId ? [data.ratePlanId] : []);
  const [op, setOp] = useState<Op>(preset === 'accept' ? 'recommendation' : preset === 'modify' ? 'modify' : 'set'), [value, setValue] = useState(scope.kind === 'cells' && scope.value ? String(scope.value) : '');
  const [copy, setCopy] = useState({ sourceFrom: '', sameWeekday: true, adjustPct: '', includeRestrictions: false }), [rounding, setRounding] = useState<RoundingRule>('nearest_euro');
  const [min, setMin] = useState<Stay>({ mode: '', value: '' }), [max, setMax] = useState<Stay>({ mode: '', value: '' }), [flags, setFlags] = useState<Record<'cta' | 'ctd' | 'stop', Tri>>({ cta: '', ctd: '', stop: '' });
  const [cascade, setCascade] = useState({ plans: true, categories: false }), [reason, setReason] = useState(''), [sim, setSim] = useState<Simulation | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const activePlans = data.config.plans.filter((p) => p.isActive), rooms = data.config.roomTypes.filter((r) => r.isActive), needsValue = ['set', 'delta_amount', 'delta_pct', 'modify'].includes(op);
  const scopeText = useMemo(() => {
    if (scope.kind === 'range') return 'Période et typologies à choisir';
    const d = scope.cells.map((c) => c.stayDate).sort();
    return `${scope.cells.length} nuit(s), ${d[0] === d[d.length - 1] ? `le ${shortDate(d[0])}` : `du ${shortDate(d[0])} au ${shortDate(d[d.length - 1])}`}`;
  }, [scope]);

  const run = async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const simulate = () => run(async () => {
    const v = parseOptionalNumber(value), adj = parseOptionalNumber(copy.adjustPct);
    if (needsValue && (v === null || v === 'invalid')) throw new Error('Saisissez un nombre.');
    if (adj === 'invalid') throw new Error("L'ajustement en % doit être un nombre.");
    const stay = (s: Stay, label: string) => { if (s.mode === '') return undefined; if (s.mode === 'clear') return null; const n = parseOptionalNumber(s.value); if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new Error(`${label} : nombre entier de nuits attendu.`); return n; };
    const flag = (t: Tri) => t === '' ? undefined : t === 'on';
    const operation = op === 'copy' ? { type: 'copy', sourceFrom: copy.sourceFrom, sameWeekday: copy.sameWeekday, adjustPct: adj ?? 0, includeRestrictions: copy.includeRestrictions }
      : op === 'recommendation' ? { type: 'recommendation', decision: 'accept' } : op === 'modify' ? { type: 'recommendation', decision: 'modify', value: v } : { type: op, value: needsValue ? v : undefined };
    const { simulation } = await hotelPost<{ simulation: Simulation }>(supabase, hotelId, 'rate-calendar/simulate', {
      ...(scope.kind === 'cells' ? { cells: scope.cells } : { from: range.from, to: range.to, weekdays: days, roomTypeIds: range.roomTypeIds }), ratePlanIds: plans, operation, rounding,
      restrictions: { minStay: stay(min, 'Séjour minimum'), maxStay: stay(max, 'Séjour maximum'), cta: flag(flags.cta), ctd: flag(flags.ctd), stop: flag(flags.stop) }, cascadePlans: cascade.plans, cascadeCategories: cascade.categories, reason,
    });
    setSim(simulation);
  });
  const apply = () => run(async () => {
    const { result } = await hotelPost<{ result: { applied: number } }>(supabase, hotelId, 'rate-calendar/apply', { simulationId: sim!.id, hash: sim!.hash, reason });
    onDone(`${result.applied} cellule(s) enregistrée(s) dans Flowtym. Rien n'a été envoyé au PMS ni aux canaux.`);
  });

  if (sim) return (
    <Drawer wide title="Simulation avant application" subtitle={`Rien n'est encore enregistré. Valable jusqu'à ${new Date(sim.expiresAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`} onClose={onClose}
      footer={<><button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => { setSim(null); setError(null); }}>Revenir à la saisie</button><button type="button" className={buttonClass.primary} disabled={busy || !sim.summary.changed} onClick={apply}>{busy ? 'Application…' : `Appliquer ${sim.summary.changed} modification(s)`}</button></>}>
      {error && <Alert>{error} <button type="button" className={buttonClass.link} disabled={busy} onClick={simulate}>Relancer la simulation</button></Alert>}
      <SummaryLine summary={sim.summary} currency={data.currency} />
      {!!sim.offsetDays && <p className={muted}>Copie décalée de {Math.abs(sim.offsetDays)} jours{copy.sameWeekday ? ', en gardant le même jour de semaine' : ''}.</p>}
      {!sim.summary.changed && <Alert tone="info">Aucune cellule ne serait modifiée : {sim.summary.blocked ? 'toutes les lignes sont bloquées, voir les motifs.' : 'les valeurs demandées sont déjà en place.'}</Alert>}
      {!!sim.summary.blocked && !!sim.summary.changed && <Alert tone="warning">{sim.summary.blocked} cellule(s) bloquée(s) resteront inchangées. Les autres seront enregistrées ensemble, ou pas du tout en cas de conflit.</Alert>}
      {sim.lines.length > 0 && <LinesTable lines={sim.lines} config={data.config} currency={data.currency} />}
    </Drawer>
  );
  return (
    <Drawer title={preset === 'accept' ? 'Accepter la recommandation' : preset === 'modify' ? 'Modifier la recommandation' : 'Modifier tarifs et restrictions'} subtitle={scopeText} onClose={onClose}
      footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="button" className={buttonClass.primary} disabled={busy || !plans.length || (scope.kind === 'range' && (!range.roomTypeIds.length || !days.length))} onClick={simulate}>{busy ? 'Calcul…' : 'Simuler'}</button></>}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!busy) void simulate(); }}>
        {error && <Alert>{error}</Alert>}
        {scope.kind === 'range' && <>
          <div className="grid grid-cols-2 gap-3"><Field label="Première nuit"><input type="date" required min={data.today} className={field} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field><Field label="Dernière nuit"><input type="date" required min={range.from} className={field} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field></div>
          <WeekdayMask value={days} onChange={setDays} />
          <fieldset><legend className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Typologies</legend><div className="grid gap-1.5 sm:grid-cols-2">{rooms.map((r) => <Check key={r.id} checked={range.roomTypeIds.includes(r.id)} onChange={(on) => setRange({ ...range, roomTypeIds: toggle(range.roomTypeIds, r.id, on) })}>{r.code} · {r.name}</Check>)}</div></fieldset></>}
        <fieldset disabled={!!preset}><legend className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Plans tarifaires</legend><div className="grid gap-1.5 sm:grid-cols-2">{activePlans.map((p) => <Check key={p.id} checked={plans.includes(p.id)} onChange={(on) => setPlans(toggle(plans, p.id, on))}>{p.code} <span className={muted}>{p.formula}</span></Check>)}</div></fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          {!preset && <Field label="Action sur le tarif"><select className={field} value={op} onChange={(e) => setOp(e.target.value as Op)}>{OPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
          {needsValue && <Field label={op === 'delta_pct' ? 'Variation en %' : op === 'delta_amount' ? `Montant en ${data.currency}, négatif pour baisser` : `Tarif en ${data.currency}`}><input autoFocus inputMode="decimal" className={field} value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
          {op === 'copy' && <><Field label="Première nuit à copier"><input type="date" required className={field} value={copy.sourceFrom} onChange={(e) => setCopy({ ...copy, sourceFrom: e.target.value })} /></Field><Field label="Ajustement en % (facultatif)"><input inputMode="decimal" className={field} value={copy.adjustPct} onChange={(e) => setCopy({ ...copy, adjustPct: e.target.value })} /></Field>
            <div className="space-y-1.5 sm:col-span-2"><Check checked={copy.sameWeekday} onChange={(v) => setCopy({ ...copy, sameWeekday: v })}>Aligner sur le même jour de semaine</Check><Check checked={copy.includeRestrictions} onChange={(v) => setCopy({ ...copy, includeRestrictions: v })}>Copier aussi les restrictions</Check></div></>}
          {op !== 'none' && op !== 'recommendation' && <Field label="Arrondi"><select className={field} value={rounding} onChange={(e) => setRounding(e.target.value as RoundingRule)}>{Object.entries(ROUNDING_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        </div>
        {op === 'recommendation' && <p className={muted}>Chaque nuit prend son propre tarif recommandé. Une nuit sans recommandation en attente est signalée et reste inchangée.</p>}
        {!preset && <details open={op === 'none'}><summary className="cursor-pointer text-sm font-medium">Restrictions</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
          {([['Séjour minimum', min, setMin], ['Séjour maximum', max, setMax]] as const).map(([l, s, set]) => <div key={l} className="flex items-end gap-2"><Field label={l} className="flex-1"><select className={field} value={s.mode} onChange={(e) => set({ ...s, mode: e.target.value as Stay['mode'] })}><option value="">Ne pas changer</option><option value="set">Définir</option><option value="clear">Retirer</option></select></Field>{s.mode === 'set' && <Field label="Nuits" className="w-20"><input inputMode="numeric" className={field} value={s.value} onChange={(e) => set({ ...s, value: e.target.value })} /></Field>}</div>)}
          {([['cta', 'Arrivée interdite (CTA)'], ['ctd', 'Départ interdit (CTD)'], ['stop', 'Vente fermée (stop sell)']] as const).map(([k, l]) => <Field key={k} label={l}><select className={field} value={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.value as Tri })}><option value="">Ne pas changer</option><option value="on">Activer</option><option value="off">Retirer</option></select></Field>)}
        </div><p className={cx('mt-2', muted)}>Les restrictions ne se propagent pas aux plans dérivés : cochez les plans concernés.</p></details>}
        <div className="space-y-1.5"><Check checked={cascade.plans} onChange={(v) => setCascade({ ...cascade, plans: v })}>Recalculer les plans dérivés</Check><Check checked={cascade.categories} onChange={(v) => setCascade({ ...cascade, categories: v })}>Appliquer les écarts de typologie réglés dans Plans tarifaires</Check></div>
        <Field label="Motif (conservé dans l'historique)"><input className={field} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>Simuler</button>
      </form>
    </Drawer>
  );
}
