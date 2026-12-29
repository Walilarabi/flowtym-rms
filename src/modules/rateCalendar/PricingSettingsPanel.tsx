import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, cx, Panel } from '../../components/ui/primitives';
import { parseOptionalNumber } from '../../components/planning/planningUi';
import { CALCULATION_MODE_LABELS, ROUNDING_LABELS, type CalculationMode, type RoundingRule } from '../../domain/tariffRules';
import { hotelPost } from '../api';
import type { PlansData } from './types';
import { Alert, Check, errorText, Field, field, muted, td, th } from './calendarUi';

const s = (v: number | null | undefined) => v === null || v === undefined ? '' : String(v);
const slug = (label: string) => label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

export default function PricingSettingsPanel({ supabase, hotelId, data, onSaved }: { supabase: SupabaseClient; hotelId: string; data: PlansData; onSaved: (m: string) => void }) {
  const t = data.taxes, rooms = data.roomTypes.filter((r) => r.isActive);
  const [tax, setTax] = useState({ included: t?.pricesIncludeVat == null ? '' : t.pricesIncludeVat ? 'ttc' : 'ht', vat: s(t?.vatPct), mode: t?.touristTaxMode ?? 'unknown', value: s(t?.touristTaxValue), cap: s(t?.touristTaxCap), children: t?.touristTaxChildren ?? false });
  const [channels, setChannels] = useState(data.commissions.map((c) => ({ ...c, pct: s(c.pct), isNew: false })));
  const [diffs, setDiffs] = useState(() => rooms.map((r) => { const d = data.differentials.find((x) => x.roomTypeId === r.id); return { roomTypeId: r.id, code: r.code, rank: s(d?.rank), reference: d?.referenceRoomTypeId ?? '', mode: (d?.mode ?? 'percent_plus') as CalculationMode, value: s(d?.value), rounding: (d?.rounding ?? 'nearest_euro') as RoundingRule }; }));
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const n = (raw: string, label: string) => { const v = parseOptionalNumber(raw); if (v === 'invalid') throw new Error(`${label} : nombre attendu.`); return v; };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const commissions = channels.map((c) => ({ code: c.isNew ? slug(c.label) : c.code, label: c.label, pct: n(c.pct, `Commission ${c.label}`), basis: c.basis, isActive: c.isActive }));
      const differentials = diffs.filter((d) => d.rank || d.reference).map((d) => { const value = n(d.value, `Écart ${d.code}`); if (d.reference && value === null) throw new Error(`Écart ${d.code} : valeur manquante.`); return { roomTypeId: d.roomTypeId, rank: n(d.rank, `Rang ${d.code}`), referenceRoomTypeId: d.reference || null, mode: d.mode, value, rounding: d.rounding }; });
      await hotelPost(supabase, hotelId, 'rate-plans/pricing-settings', { taxes: { version: t?.version ?? null, pricesIncludeVat: tax.included === '' ? null : tax.included === 'ttc', vatPct: n(tax.vat, 'TVA'), touristTaxMode: tax.mode, touristTaxValue: n(tax.value, 'Taxe de séjour'), touristTaxCap: tax.mode === 'percent' ? n(tax.cap, 'Plafond de taxe') : null, touristTaxChildren: tax.children }, commissions, differentials, reason });
      onSaved('Réglages de prix enregistrés.');
    } catch (x) { setError(errorText(x)); setBusy(false); }
  };
  const cell = cx(td, 'px-2 first:pl-0'), head = cx(th, 'px-2 first:pl-0');
  return (
    <Panel title="Taxes, commissions et écarts de typologie" subtitle="Valeurs saisies par l'hôtel. Une valeur vide reste inconnue : aucun taux n'est supposé.">
      <form onSubmit={save}><fieldset disabled={!data.canEdit || busy} className="space-y-6">
        {error && <Alert>{error}</Alert>}
        <section><h3 className="mb-3 text-sm font-semibold">Taxes</h3><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Les tarifs saisis sont"><select className={field} value={tax.included} onChange={(e) => setTax({ ...tax, included: e.target.value })}><option value="">Non précisé</option><option value="ttc">TTC</option><option value="ht">HT</option></select></Field>
          <Field label="TVA hébergement en %"><input inputMode="decimal" className={field} value={tax.vat} onChange={(e) => setTax({ ...tax, vat: e.target.value })} /></Field>
          <Field label="Taxe de séjour"><select className={field} value={tax.mode} onChange={(e) => setTax({ ...tax, mode: e.target.value as typeof tax.mode })}><option value="unknown">Non saisie</option><option value="none">Aucune</option><option value="fixed">Montant fixe par personne et nuit</option><option value="percent">Pourcentage du prix HT par personne</option></select></Field>
          {(tax.mode === 'fixed' || tax.mode === 'percent') && <Field label={tax.mode === 'fixed' ? `Montant en ${data.currency}` : 'Taux en %'}><input required inputMode="decimal" className={field} value={tax.value} onChange={(e) => setTax({ ...tax, value: e.target.value })} /></Field>}
          {tax.mode === 'percent' && <Field label={`Plafond par personne en ${data.currency} (facultatif)`}><input inputMode="decimal" className={field} value={tax.cap} onChange={(e) => setTax({ ...tax, cap: e.target.value })} /></Field>}
          {(tax.mode === 'fixed' || tax.mode === 'percent') && <div className="self-end pb-2"><Check checked={tax.children} onChange={(v) => setTax({ ...tax, children: v })}>Due aussi par les enfants</Check></div>}</div></section>
        <section><h3 className="mb-2 text-sm font-semibold">Commissions par canal</h3>
          {channels.length > 0 && <div className="relative overflow-x-auto"><table className="w-full min-w-[34rem]"><caption className="sr-only">Commissions</caption><thead><tr>{['Canal', 'Commission en %', 'Calculée sur', 'Actif'].map((h) => <th key={h} scope="col" className={head}>{h}</th>)}<th scope="col" className={head}><span className="sr-only">Actions</span></th></tr></thead><tbody>{channels.map((c, i) => { const change = (over: Partial<typeof c>) => setChannels(channels.map((x, j) => j === i ? { ...x, ...over } : x)); return <tr key={i}>
            <td className={cell}><input required minLength={2} aria-label="Nom du canal" className={field} value={c.label} onChange={(e) => change({ label: e.target.value })} /></td><td className={cell}><input required inputMode="decimal" aria-label={`Commission ${c.label}`} className={field} value={c.pct} onChange={(e) => change({ pct: e.target.value })} /></td>
            <td className={cell}><select aria-label={`Base de la commission ${c.label}`} className={field} value={c.basis} onChange={(e) => change({ basis: e.target.value as 'ttc' | 'ht' })}><option value="ttc">Prix TTC</option><option value="ht">Prix HT</option></select></td><td className={cell}><input type="checkbox" aria-label={`${c.label} actif`} className="h-4 w-4 accent-violet-600" checked={c.isActive} onChange={(e) => change({ isActive: e.target.checked })} /></td><td className={cell}>{c.isNew && <button type="button" className={buttonClass.link} onClick={() => setChannels(channels.filter((_, j) => j !== i))}>Retirer</button>}</td></tr>; })}</tbody></table></div>}
          <button type="button" className={cx('mt-2', buttonClass.link)} onClick={() => setChannels([...channels, { code: '', label: '', pct: '', basis: 'ttc', isActive: true, isNew: true }])}>Ajouter un canal</button></section>
        <section><h3 className="text-sm font-semibold">Écarts de typologie</h3><p className={cx('mb-2 mt-0.5', muted)}>Rang 1 : catégorie la plus simple. L'écart est appliqué par un lot quand l'option « écarts de typologie » est cochée.</p>
          <div className="relative overflow-x-auto"><table className="w-full min-w-[46rem]"><caption className="sr-only">Rang et écart de chaque typologie</caption><thead><tr>{['Typologie', 'Rang', 'Par rapport à', 'Mode', 'Valeur', 'Arrondi'].map((h) => <th key={h} scope="col" className={head}>{h}</th>)}</tr></thead><tbody>{diffs.map((d, i) => { const change = (over: Partial<typeof d>) => setDiffs(diffs.map((x, j) => j === i ? { ...x, ...over } : x)); return <tr key={d.roomTypeId}>
            <th scope="row" className={cx(cell, 'text-left font-semibold')}>{d.code}</th><td className={cx(cell, 'w-20')}><input inputMode="numeric" aria-label={`Rang ${d.code}`} className={field} value={d.rank} onChange={(e) => change({ rank: e.target.value })} /></td>
            <td className={cell}><select aria-label={`Référence de ${d.code}`} className={field} value={d.reference} onChange={(e) => change({ reference: e.target.value })}><option value="">Aucune</option>{rooms.filter((r) => r.id !== d.roomTypeId).map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}</select></td>
            <td className={cell}><select disabled={!d.reference} aria-label={`Mode ${d.code}`} className={field} value={d.mode} onChange={(e) => change({ mode: e.target.value as CalculationMode })}>{Object.entries(CALCULATION_MODE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td><td className={cx(cell, 'w-24')}><input disabled={!d.reference} inputMode="decimal" aria-label={`Valeur ${d.code}`} className={field} value={d.value} onChange={(e) => change({ value: e.target.value })} /></td>
            <td className={cell}><select disabled={!d.reference} aria-label={`Arrondi ${d.code}`} className={field} value={d.rounding} onChange={(e) => change({ rounding: e.target.value as RoundingRule })}>{Object.entries(ROUNDING_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td></tr>; })}</tbody></table></div></section>
        {data.canEdit && <div className="flex flex-wrap items-end gap-3"><Field label="Motif (facultatif)" className="min-w-56 flex-1"><input maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><button type="submit" className={buttonClass.primary}>{busy ? 'Enregistrement…' : 'Enregistrer les réglages'}</button></div>}
      </fieldset></form>
    </Panel>
  );
}
