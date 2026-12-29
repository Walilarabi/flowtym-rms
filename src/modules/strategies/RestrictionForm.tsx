import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { DraftSimulation, RatePlan, RestrictionDraft, RestrictionSimulation, RoomType } from './types';
import { Busy, dateFr, Dialog, money, muted, Notice, num, numberText, parseNumber, periodText, RowTh, SelectField, signed, TableWrap, Td, Th, TextField, useAction, WeekdayField } from './ui';

export type RestrictionTarget = { id?: string; version?: number; key?: string; draft: Partial<RestrictionDraft> };
export type RestrictionScope = { roomTypes: RoomType[]; ratePlans: RatePlan[]; channels: string[]; today: string };
const ORIGINS: Record<RestrictionDraft['origin'], string> = { compression: 'compression prévue', orphan_night: 'nuits isolées', late_cancellation: 'annulations tardives', room_protection: 'protection de chambres', manual: 'saisie manuelle' };
export const originLabel = (o: RestrictionDraft['origin']) => ORIGINS[o] ?? o;
export const restrictionText = (d: Pick<RestrictionDraft, 'minStayArrival' | 'minStayThrough' | 'maxStay' | 'closedToArrival' | 'closedToDeparture' | 'stopSell'>) => [
  d.minStayArrival && `${d.minStayArrival} nuits min. à l'arrivée`, d.minStayThrough && `${d.minStayThrough} nuits min. pour tout séjour`, d.maxStay && `${d.maxStay} nuit(s) max.`,
  d.closedToArrival && 'arrivées fermées', d.closedToDeparture && 'départs fermés', d.stopSell && 'vente fermée'].filter(Boolean).join(', ');

export function SimulationResult({ s, orphaned, currency }: { s: Omit<RestrictionSimulation, 'byLos'> & { byLos?: RestrictionSimulation['byLos'] }; orphaned?: string[]; currency: string }) {
  const eur = (n: number) => money(n, currency, 0), one = (n: number) => num(n, 1);
  return (
    <div className="space-y-3">
      <p className="text-sm">{s.weeks === 0 ? 'Aucune semaine comparable : effet inconnu.' : s.conclusive ? `D'après ${num(s.sample)} séjours de l'an passé sur ${num(s.weeks)} semaine(s) comparable(s), en moyenne par semaine :` : `Échantillon trop faible (${num(s.sample)} séjour(s)) : à lire comme un ordre de grandeur, non concluant.`}</p>
      {s.weeks > 0 && <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className={muted}>Séjours refusés</dt><dd className="font-semibold tabular-nums">{one(s.refusedStays)} sur {one(s.requests)}</dd></div>
        <div><dt className={muted}>Nuitées refusées</dt><dd className="font-semibold tabular-nums">{one(s.refusedNights)}</dd></div>
        <div><dt className={muted}>Dont sur nuits tendues</dt><dd className="font-semibold tabular-nums">{one(s.refusedNightsOnTight)}</dd></div>
        <div><dt className={muted}>Revenu net estimé</dt><dd className="font-semibold tabular-nums">{s.netRevenue.low === null || s.netRevenue.high === null ? 'inconnu' : s.netRevenue.low === s.netRevenue.high ? signed(s.netRevenue.low, eur) : `${signed(s.netRevenue.low, eur)} à ${signed(s.netRevenue.high, eur)}`}</dd></div>
      </dl>}
      {!!s.byLos?.length && <TableWrap label="Séjours refusés par durée"><thead><tr><Th>Durée</Th><Th right>Demandes</Th><Th right>Refusées</Th></tr></thead><tbody>{s.byLos.map((b) => <tr key={b.nights}><RowTh>{b.nights} nuit(s)</RowTh><Td right>{one(b.requests)}</Td><Td right>{one(b.refused)}</Td></tr>)}</tbody></TableWrap>}
      {!!orphaned?.length && <Notice tone="warning">Rend {num(orphaned.length)} nuit(s) impossible(s) à acheter : {orphaned.slice(0, 8).map(dateFr).join(', ')}{orphaned.length > 8 ? '…' : ''}.</Notice>}
      {s.notes.length > 0 && <ul className={`list-disc space-y-0.5 pl-5 ${muted}`}>{s.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}

export function RestrictionForm({ target, scope, currency, supabase, hotelId, onClose, onSaved }: { target: RestrictionTarget; scope: RestrictionScope; currency: string; supabase: SupabaseClient; hotelId: string; onClose: () => void; onSaved: () => void }) {
  const d = target.draft;
  const [f, setF] = useState({
    label: d.label ?? '', dateFrom: d.dateFrom ?? scope.today, dateTo: d.dateTo ?? scope.today, roomTypeId: d.roomTypeId ?? '', ratePlanId: d.ratePlanId ?? '', channel: d.channel ?? '', reason: d.reason ?? '', reviewDate: d.reviewDate ?? '',
    minStayArrival: numberText(d.minStayArrival), minStayThrough: numberText(d.minStayThrough), maxStay: numberText(d.maxStay),
  });
  const [flags, setFlags] = useState({ closedToArrival: !!d.closedToArrival, closedToDeparture: !!d.closedToDeparture, stopSell: !!d.stopSell }), [weekdays, setWeekdays] = useState<number[]>(d.weekdays ?? []);
  const [result, setResult] = useState<{ of: string; data: DraftSimulation } | null>(null);
  const sim = useAction(), save = useAction();
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const body = { ...f, ...flags, weekdays, minStayArrival: parseNumber(f.minStayArrival), minStayThrough: parseNumber(f.minStayThrough), maxStay: parseNumber(f.maxStay), reviewDate: f.reviewDate || null, origin: d.origin ?? 'manual', key: target.key ?? null };
  const effect = JSON.stringify([f.dateFrom, f.dateTo, f.roomTypeId, f.ratePlanId, f.channel, f.minStayArrival, f.minStayThrough, f.maxStay, flags, weekdays]);
  const readable = () => [body.minStayArrival, body.minStayThrough, body.maxStay].every((v) => v === null || Number.isInteger(v));
  const check = (a: typeof sim) => readable() || (a.setError('Durées de séjour : nombres entiers.'), false);
  const inCalendar = !f.channel && !f.minStayThrough;
  return (
    <Dialog wide title={target.id ? 'Modifier la proposition' : 'Restriction de séjour'} subtitle="Enregistrée d'abord comme proposition ; elle s'applique dans FLOWTYM après acceptation." onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (check(save)) void save.run(async () => { await hotelPost(supabase, hotelId, 'restrictions/save', { ...body, id: target.id ?? null, expectedVersion: target.version }); onSaved(); }); }}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField label="Première nuit" type="date" value={f.dateFrom} min={scope.today} onChange={set('dateFrom')} required />
          <TextField label="Dernière nuit" type="date" value={f.dateTo} min={f.dateFrom} onChange={set('dateTo')} required />
          <SelectField label="Typologie" value={f.roomTypeId} onChange={set('roomTypeId')} options={[{ value: '', label: 'Toutes' }, ...scope.roomTypes.map((r) => ({ value: r.id, label: r.name }))]} />
          <SelectField label="Plan tarifaire" value={f.ratePlanId} onChange={set('ratePlanId')} options={[{ value: '', label: 'Tous' }, ...scope.ratePlans.map((r) => ({ value: r.id, label: `${r.code}, ${r.name}` }))]} />
        </div>
        <WeekdayField value={weekdays} onChange={setWeekdays} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField label="Durée minimale à l'arrivée" numeric value={f.minStayArrival} onChange={set('minStayArrival')} hint="Vise les séjours qui commencent ces jours-là." />
          <TextField label="Durée minimale, tout séjour" numeric value={f.minStayThrough} onChange={set('minStayThrough')} hint="Vise aussi les séjours qui traversent ces nuits." />
          <TextField label="Durée maximale" numeric value={f.maxStay} onChange={set('maxStay')} hint="Lue à la date d'arrivée." />
          <SelectField label="Canal" value={f.channel} onChange={set('channel')} options={[{ value: '', label: 'Tous' }, ...[...new Set([...scope.channels, ...(f.channel ? [f.channel] : [])])].map((c) => ({ value: c, label: c }))]} />
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm"><legend className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-300">Fermetures</legend>
          {([['closedToArrival', 'Arrivées fermées'], ['closedToDeparture', 'Départs fermés'], ['stopSell', 'Vente fermée']] as const).map(([k, l]) => <label key={k} className="inline-flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-violet-600" checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.target.checked })} />{l}</label>)}
        </fieldset>
        <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-live="polite">
          <button type="button" disabled={sim.busy} className={buttonClass.secondary} onClick={() => { if (check(sim)) void sim.run(async () => setResult({ of: effect, data: await hotelPost<DraftSimulation>(supabase, hotelId, 'restrictions/simulate', body) })); }}><Busy on={sim.busy} />Simuler l'effet</button>
          {sim.error && <div className="mt-3"><Notice tone="error">{sim.error}</Notice></div>}
          {result && result.of !== effect && <p className={`mt-3 ${muted}`}>Critères modifiés depuis la dernière simulation.</p>}
          {result && result.of === effect && <div className="mt-3"><SimulationResult s={result.data.simulation} orphaned={result.data.orphaned} currency={currency} />{result.data.comparable.weeks > 0 && <p className={`mt-2 ${muted}`}>Séjours comparés : {periodText(result.data.comparable.from, result.data.comparable.to)}.</p>}</div>}
        </div>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <TextField label="Intitulé" value={f.label} onChange={set('label')} required maxLength={120} />
          <TextField label="À réexaminer le" type="date" value={f.reviewDate} min={scope.today} max={f.dateTo} onChange={set('reviewDate')} hint="Vide : date calculée selon le délai." />
        </div>
        <TextField label="Motif" value={f.reason} onChange={set('reason')} required maxLength={1000} />
        <Notice>{inCalendar ? 'À l\'acceptation, la restriction s\'inscrit dans le calendrier tarifaire FLOWTYM.' : 'Le calendrier tarifaire ne sait pas représenter une règle par canal ou « tout séjour » : elle sera conservée à part et prise en compte dans ce module.'} Rien n'est transmis au PMS ni aux canaux : reportez-la vous-même.</Notice>
        {save.error && <Notice tone="error">{save.error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" disabled={save.busy} className={buttonClass.primary}><Busy on={save.busy} />Enregistrer la proposition</button></div>
      </form>
    </Dialog>
  );
}
