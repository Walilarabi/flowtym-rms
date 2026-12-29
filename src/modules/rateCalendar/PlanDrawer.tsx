import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SETTINGS, PLAN_TYPE_LABELS, type PlanSettings, type PlanType, type SupplementBasis } from '../../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts';
import { buttonClass } from '../../components/ui/primitives';
import { parseOptionalNumber } from '../../components/planning/planningUi';
import { CALCULATION_MODE_LABELS, ROUNDING_LABELS, type CalculationMode, type PlanNature, type RatePlanRule, type RoundingRule } from '../../domain/tariffRules';
import { hotelPost } from '../api';
import { PriceWaterfall } from './PriceWaterfall';
import type { FullPlan, PlansData } from './types';
import { Alert, Check, Drawer, errorText, Field, field, muted } from './calendarUi';

const BASIS: Record<SupplementBasis, string> = { per_room_night: 'par chambre et nuit', per_adult_night: 'par adulte et nuit', per_person_night: 'par personne et nuit', per_stay: 'par séjour' };
const s = (v: number | string | null | undefined) => v === null || v === undefined ? '' : String(v);
type Extra = { name: string; amount: string; basis: SupplementBasis; vatPct: string };
const numbers = ['variationValue', 'floorAmount', 'ceilingAmount', 'minStayDefault', 'minLeadDays', 'maxLeadDays', 'maxStayDefault', 'baseAdults', 'singleAdjustValue', 'extraAdultAmount', 'extraChildAmount'] as const;
type NumKey = (typeof numbers)[number];
const toForm = (p: FullPlan | null) => ({
  code: s(p?.code), name: s(p?.name), roomTypeId: s(p?.roomTypeId), isActive: p?.isActive ?? true, isPublic: p?.isPublic ?? true, refundable: p ? p.refundable === null ? '' : p.refundable ? 'yes' : 'no' : '', mealPlan: s(p?.mealPlan),
  planNature: (p?.rule.planNature ?? 'derived') as PlanNature, reference: s(p?.rule.referenceRatePlanId), mode: (p?.rule.calculationMode ?? 'percent_minus') as CalculationMode, roundingRule: (p?.rule.roundingRule ?? 'nearest_euro') as RoundingRule, relationActive: p?.rule.relationActive ?? true,
  breakfastIncluded: p?.rule.breakfastIncluded ?? false, cancellationPolicy: s(p?.rule.cancellationPolicy), planType: (p?.settings.planType ?? 'other') as PlanType, validFrom: s(p?.settings.validFrom), validTo: s(p?.settings.validTo), channels: p?.settings.channels ?? [],
  singleAdjustMode: p?.settings.singleAdjustMode ?? 'none' as PlanSettings['singleAdjustMode'], supplements: (p?.settings.supplements ?? []).map((x): Extra => ({ name: x.name, amount: s(x.amount), basis: x.basis, vatPct: s(x.vatPct) })),
  variationValue: s(p?.rule.variationValue), floorAmount: s(p?.rule.floorAmount), ceilingAmount: s(p?.rule.ceilingAmount), minStayDefault: s(p?.rule.minStayDefault), minLeadDays: s(p?.settings.minLeadDays), maxLeadDays: s(p?.settings.maxLeadDays), maxStayDefault: s(p?.settings.maxStayDefault),
  baseAdults: s(p?.settings.baseAdults ?? 2), singleAdjustValue: s(p?.settings.singleAdjustValue), extraAdultAmount: s(p?.settings.extraAdultAmount), extraChildAmount: s(p?.settings.extraChildAmount),
});
type Form = ReturnType<typeof toForm>;
const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => <fieldset className="border-t border-slate-200 pt-4 first:border-0 first:pt-0 dark:border-slate-800"><legend className="float-left mb-3 w-full text-sm font-semibold">{title}</legend><div className="clear-both grid gap-3 sm:grid-cols-2">{children}</div></fieldset>;

export default function PlanDrawer({ supabase, hotelId, data, plan, onClose, onDone }: { supabase: SupabaseClient; hotelId: string; data: PlansData; plan: FullPlan | null; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState<Form>(() => toForm(plan)), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v })), id = plan?.id ?? 'new', derived = f.planNature === 'derived';
  const n = Object.fromEntries(numbers.map((k) => [k, parseOptionalNumber(f[k])])) as Record<NumKey, number | null | 'invalid'>, num = (k: NumKey) => n[k] === 'invalid' ? null : n[k] as number | null;
  const supplements = f.supplements.map((x) => ({ name: x.name || 'Supplément', basis: x.basis, amount: Number(parseOptionalNumber(x.amount)) || 0, vatPct: typeof parseOptionalNumber(x.vatPct) === 'number' ? parseOptionalNumber(x.vatPct) as number : null }));
  const settings: PlanSettings = { ...DEFAULT_SETTINGS, planType: f.planType, validFrom: f.validFrom || null, validTo: f.validTo || null, channels: f.channels, minLeadDays: num('minLeadDays'), maxLeadDays: num('maxLeadDays'), baseAdults: num('baseAdults') ?? 2, singleAdjustMode: f.singleAdjustMode, singleAdjustValue: num('singleAdjustValue'), extraAdultAmount: num('extraAdultAmount'), extraChildAmount: num('extraChildAmount'), supplements };
  const draft: RatePlanRule = { ratePlanId: id, code: f.code || 'Nouveau', name: f.name, isActive: true, planNature: f.planNature, referenceRatePlanId: derived ? f.reference || null : null, calculationMode: derived ? f.mode : null, variationValue: derived ? num('variationValue') : null, roundingRule: f.roundingRule, floorAmount: num('floorAmount'), ceilingAmount: num('ceilingAmount'), relationActive: f.relationActive };
  const rules = [...data.plans.filter((p) => p.id !== id).map((p) => p.rule), draft];
  const save = async () => {
    setError(null);
    if (numbers.some((k) => n[k] === 'invalid') || f.supplements.some((x) => typeof parseOptionalNumber(x.amount) !== 'number' || parseOptionalNumber(x.vatPct) === 'invalid')) return setError('Un montant saisi n\'est pas un nombre.');
    if (derived && (!f.reference || num('variationValue') === null)) return setError('Un plan dérivé exige une référence et une valeur.');
    setBusy(true);
    try {
      await hotelPost(supabase, hotelId, 'rate-plans/save', {
        plan: { id: plan?.id ?? null, code: f.code, name: f.name, roomTypeId: f.roomTypeId || null, isActive: f.isActive, isPublic: f.isPublic, refundable: f.refundable === '' ? null : f.refundable === 'yes', mealPlan: f.mealPlan || null },
        rule: { ...draft, version: plan?.rule.version ?? null, breakfastIncluded: f.breakfastIncluded, cancellationPolicy: f.cancellationPolicy, minStayDefault: num('minStayDefault') },
        settings: { ...settings, maxStayDefault: num('maxStayDefault'), version: plan?.settings.version ?? null }, reason,
      });
      onDone('Plan enregistré. Les tarifs déjà saisis ne changent pas.');
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  const input = (k: NumKey, label: string, hint?: string) => <Field label={label} hint={hint}><input inputMode="decimal" className={field} value={f[k]} onChange={(e) => set(k, e.target.value)} /></Field>;
  const channels = [['direct', 'Direct'], ...data.commissions.filter((c) => c.isActive || f.channels.includes(c.code)).map((c) => [c.code, c.label])];
  const cur = data.currency;
  return (
    <Drawer wide title={plan ? `Plan ${plan.code}` : 'Nouveau plan tarifaire'} subtitle="Enregistrer un plan ne modifie aucun tarif : ses effets passent par un lot simulé." onClose={onClose}
      footer={data.canEdit && <><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" form="plan-form" className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le plan'}</button></>}>
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form id="plan-form" onSubmit={(e) => { e.preventDefault(); void save(); }}><fieldset disabled={!data.canEdit} className="space-y-5">
          <Group title="Plan">
            <Field label="Code"><input required maxLength={30} className={field} value={f.code} onChange={(e) => set('code', e.target.value)} /></Field>
            <Field label="Type"><select className={field} value={f.planType} onChange={(e) => set('planType', e.target.value as PlanType)}>{Object.entries(PLAN_TYPE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Nom" className="sm:col-span-2"><input required maxLength={120} className={field} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="Typologie"><select className={field} value={f.roomTypeId} onChange={(e) => set('roomTypeId', e.target.value)}><option value="">Toutes</option>{data.roomTypes.filter((r) => r.isActive).map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}</select></Field>
            <Field label="Remboursable"><select className={field} value={f.refundable} onChange={(e) => set('refundable', e.target.value)}><option value="">Non précisé</option><option value="yes">Oui</option><option value="no">Non</option></select></Field>
            <Field label="Conditions d'annulation"><input maxLength={120} className={field} value={f.cancellationPolicy} onChange={(e) => set('cancellationPolicy', e.target.value)} /></Field>
            <Field label="Pension"><input maxLength={60} className={field} value={f.mealPlan} onChange={(e) => set('mealPlan', e.target.value)} /></Field>
            <div className="flex flex-wrap gap-x-5 gap-y-2 sm:col-span-2"><Check checked={f.isActive} onChange={(v) => set('isActive', v)}>Actif</Check><Check checked={f.isPublic} onChange={(v) => set('isPublic', v)}>Public</Check><Check checked={f.breakfastIncluded} onChange={(v) => set('breakfastIncluded', v)}>Petit-déjeuner inclus</Check></div>
          </Group>
          <Group title="Calcul du tarif">
            <Field label="Nature" className="sm:col-span-2"><select className={field} value={f.planNature} onChange={(e) => set('planNature', e.target.value as PlanNature)}><option value="reference">Référence (BAR)</option><option value="derived">Dérivé d'un autre plan</option><option value="independent">Indépendant</option></select></Field>
            {derived && <><Field label="Plan de référence"><select required className={field} value={f.reference} onChange={(e) => set('reference', e.target.value)}><option value="">Choisir</option>{data.plans.filter((p) => p.id !== id && p.isActive).map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}</select></Field>
              <Field label="Mode"><select className={field} value={f.mode} onChange={(e) => set('mode', e.target.value as CalculationMode)}>{Object.entries(CALCULATION_MODE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>{input('variationValue', f.mode.startsWith('percent') ? 'Valeur en %' : f.mode === 'multiplier' ? 'Coefficient' : `Valeur en ${cur}`)}
              <Field label="Arrondi"><select className={field} value={f.roundingRule} onChange={(e) => set('roundingRule', e.target.value as RoundingRule)}>{Object.entries(ROUNDING_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></>}
            {input('floorAmount', `Plancher du plan en ${cur}`)}{input('ceilingAmount', `Plafond du plan en ${cur}`)}
            {derived && <p className={`${muted} sm:col-span-2`}>L'arrondi est appliqué d'abord, puis le résultat est comparé au plancher et au plafond. Hors borne, la cellule est bloquée.</p>}
            {derived && <div className="sm:col-span-2"><Check checked={f.relationActive} onChange={(v) => set('relationActive', v)}>Recalculer automatiquement depuis la référence</Check></div>}
          </Group>
          <Group title="Conditions de vente">
            <Field label="Séjours du"><input type="date" className={field} value={f.validFrom} onChange={(e) => set('validFrom', e.target.value)} /></Field><Field label="au"><input type="date" min={f.validFrom} className={field} value={f.validTo} onChange={(e) => set('validTo', e.target.value)} /></Field>
            {input('minLeadDays', 'Réservable au moins (jours avant)')}{input('maxLeadDays', 'Réservable au plus (jours avant)')}{input('minStayDefault', 'Séjour minimum')}{input('maxStayDefault', 'Séjour maximum')}
            <div className="sm:col-span-2"><p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">Canaux de vente</p><div className="flex flex-wrap gap-x-5 gap-y-2">{channels.map(([k, l]) => <Check key={k} checked={f.channels.includes(k)} onChange={(on) => set('channels', on ? [...f.channels, k] : f.channels.filter((c) => c !== k))}>{l}</Check>)}</div></div>
          </Group>
          <Group title="Occupation">
            {input('baseAdults', 'Adultes inclus')}<Field label="Remise occupation simple"><select className={field} value={f.singleAdjustMode} onChange={(e) => set('singleAdjustMode', e.target.value as Form['singleAdjustMode'])}><option value="none">Aucune</option><option value="amount">Montant</option><option value="percent">Pourcentage</option></select></Field>
            {f.singleAdjustMode !== 'none' && input('singleAdjustValue', f.singleAdjustMode === 'percent' ? 'Remise en %' : `Remise en ${cur}`)}{input('extraAdultAmount', `Adulte supplémentaire en ${cur}`)}{input('extraChildAmount', `Enfant en ${cur}`)}
          </Group>
          <Group title="Suppléments et forfaits">
            {f.supplements.map((x, i) => { const change = (over: Partial<Extra>) => set('supplements', f.supplements.map((y, j) => j === i ? { ...y, ...over } : y)); return <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-3 sm:col-span-2 dark:border-slate-700">
              <Field label="Nom"><input required maxLength={80} className={field} value={x.name} onChange={(e) => change({ name: e.target.value })} /></Field><Field label={`Montant en ${cur}`}><input required inputMode="decimal" className={field} value={x.amount} onChange={(e) => change({ amount: e.target.value })} /></Field>
              <Field label="Base"><select className={field} value={x.basis} onChange={(e) => change({ basis: e.target.value as SupplementBasis })}>{Object.entries(BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field><Field label="TVA en %"><input inputMode="decimal" className={field} value={x.vatPct} onChange={(e) => change({ vatPct: e.target.value })} /></Field>
              <button type="button" className={`${buttonClass.link} justify-self-start`} onClick={() => set('supplements', f.supplements.filter((_, j) => j !== i))}>Retirer</button></div>; })}
            {f.supplements.length < 20 && <button type="button" className={`${buttonClass.link} justify-self-start sm:col-span-2`} onClick={() => set('supplements', [...f.supplements, { name: '', amount: '', basis: 'per_room_night', vatPct: '' }])}>Ajouter un supplément</button>}
          </Group>
          <Field label="Motif (facultatif)"><input maxLength={500} className={field} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </fieldset></form>
        <div className="lg:sticky lg:top-0 lg:self-start"><PriceWaterfall data={data} planId={id} rules={rules} settings={settings} roomTypeId={f.roomTypeId || null} /></div>
      </div>
    </Drawer>
  );
}
