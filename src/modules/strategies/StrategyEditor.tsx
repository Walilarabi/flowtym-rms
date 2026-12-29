import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { OBJECTIVE_LABELS, parseStrategyParams } from '../../../supabase/functions/revenue-api/_shared/pricingStrategy.ts';
import { hotelPost } from '../api';
import type { Overview, Strategy, StrategyKind, StrategyParams } from './types';
import { Busy, Dialog, Notice, numberText, parseNumber, SelectField, TextField, useAction } from './ui';

const NUMERIC = ['floor', 'ceiling', 'maxChangePct', 'intensity', 'ladderPct', 'ladderStepPct'] as const;
type Texts = Record<typeof NUMERIC[number], string>;
const textsOf = (p: StrategyParams) => Object.fromEntries(NUMERIC.map((k) => [k, numberText(p[k])])) as Texts;

export function StrategyEditor({ ov, strategy, supabase, hotelId, onClose, onSaved }: { ov: Overview; strategy: Strategy | null; supabase: SupabaseClient; hotelId: string; onClose: () => void; onSaved: () => void }) {
  const model = (k: StrategyKind) => ov.catalog.find((c) => c.kind === k)!;
  const [kind, setKind] = useState<StrategyKind>(strategy?.kind ?? 'balanced');
  const start = strategy?.params ?? model(strategy?.kind ?? 'balanced').params;
  const [name, setName] = useState(strategy?.name ?? ''), [reason, setReason] = useState('');
  const [texts, setTexts] = useState<Texts>(textsOf(start)), [choice, setChoice] = useState({ objective: start.objective, rounding: start.rounding, robustness: start.robustness });
  const { busy, error, setError, run } = useAction();
  const pick = (k: StrategyKind) => { const p = model(k).params; setKind(k); setTexts(textsOf(p)); setChoice({ objective: p.objective, rounding: p.rounding, robustness: p.robustness }); };
  const field = (k: typeof NUMERIC[number], label: string, hint?: string) => <TextField label={label} numeric value={texts[k]} onChange={(v) => setTexts({ ...texts, [k]: v })} hint={hint} />;
  const seeks = choice.objective !== 'engine', entry = model(kind);
  const submit = () => {
    const values = Object.fromEntries(NUMERIC.map((k) => [k, parseNumber(texts[k])])) as Record<typeof NUMERIC[number], number | null>;
    if (Object.values(values).some((v) => Number.isNaN(v))) return setError('Un nombre est illisible. Exemple attendu : 120 ou 7,5.');
    if (values.intensity === null || values.ladderPct === null || values.ladderStepPct === null) return setError('Amplitude et échelle de prix sont obligatoires.');
    const params = { ...values, ...choice }, check = parseStrategyParams(kind, params);
    if (!check.ok) return setError(check.error);
    void run(async () => { await hotelPost(supabase, hotelId, 'strategies/save', { id: strategy?.id ?? null, expectedVersion: strategy?.version, name, kind, params, reason }); onSaved(); });
  };
  return (
    <Dialog title={strategy ? `Modifier « ${strategy.name} »` : 'Nouvelle stratégie'} subtitle="Prend effet dès la prochaine simulation, sur les dates où elle est affectée." onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nom" value={name} onChange={setName} required maxLength={80} />
          <SelectField label="Modèle" value={kind} onChange={(v) => pick(v as StrategyKind)} options={ov.catalog.map((c) => ({ value: c.kind, label: c.label + (c.unavailableReason ? ' (indisponible)' : ''), disabled: !!c.unavailableReason && c.kind !== strategy?.kind }))} />
        </div>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">{entry.description}{entry.unavailableReason ? ` ${entry.unavailableReason}` : ''}</p>
        {ov.catalog.some((c) => c.unavailableReason) && <Notice>{ov.catalog.filter((c) => c.unavailableReason).map((c) => `${c.label} : ${c.unavailableReason}`).join(' ')}</Notice>}
        {kind === 'custom' && <SelectField label="Objectif" value={choice.objective} onChange={(v) => setChoice({ ...choice, objective: v as StrategyParams['objective'] })} options={Object.entries(OBJECTIVE_LABELS).map(([value, label]) => ({ value, label }))} />}
        <div className="grid gap-4 sm:grid-cols-3">
          {field('floor', `Tarif minimal (${ov.currency})`, choice.objective === 'occupancy' ? 'Obligatoire pour cet objectif.' : 'Vide : plancher de l\'hôtel.')}
          {field('ceiling', `Tarif maximal (${ov.currency})`, 'Vide : plafond de l\'hôtel.')}
          {field('maxChangePct', 'Variation maximale (%)', 'Vide : limite de l\'hôtel.')}
          {field('intensity', 'Amplitude (× moteur)', '1 : mouvements du moteur ; 0 : aucun.')}
          <SelectField label="Arrondi" value={choice.rounding} onChange={(v) => setChoice({ ...choice, rounding: v as StrategyParams['rounding'] })} options={[{ value: 'cent', label: 'Au centime' }, { value: 'euro', label: 'À l\'unité' }, { value: 'five', label: 'Au multiple de 5' }]} />
        </div>
        {seeks && <div className="grid gap-4 sm:grid-cols-3">
          {field('ladderPct', 'Échelle étudiée (± %)', 'Autour de la proposition du moteur.')}
          {field('ladderStepPct', 'Pas de l\'échelle (%)')}
          <SelectField label="Règle de décision" value={choice.robustness} onChange={(v) => setChoice({ ...choice, robustness: v as StrategyParams['robustness'] })} hint={choice.robustness === 'no_regret' ? 'S\'écarte du moteur seulement si aucun scénario de sensibilité n\'y perd.' : 'Suit le scénario central ; peut perdre dans les autres.'}
            options={[{ value: 'no_regret', label: 'Sans regret' }, { value: 'central', label: 'Scénario central' }]} />
        </div>}
        <TextField label="Motif (facultatif, conservé au journal)" value={reason} onChange={setReason} maxLength={500} />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" disabled={busy} className={buttonClass.primary}><Busy on={busy} />Enregistrer</button></div>
      </form>
    </Dialog>
  );
}
