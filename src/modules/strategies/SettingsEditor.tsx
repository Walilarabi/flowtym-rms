import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { Overview, YieldSettings } from './types';
import { Busy, Dialog, Notice, num, numberText, parseNumber, TextField, useAction } from './ui';

type Key = Exclude<keyof YieldSettings, 'version'>;
const KEYS: Key[] = ['variableCostPerRoom', 'commissionPct', 'walkCost', 'elasticityLow', 'elasticityCentral', 'elasticityHigh', 'overbookingMaxPct', 'overbookingMinSample'];

export function SettingsEditor({ ov, supabase, hotelId, onClose, onSaved }: { ov: Overview; supabase: SupabaseClient; hotelId: string; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState(() => Object.fromEntries(KEYS.map((k) => [k, numberText(ov.settings[k])])) as Record<Key, string>), [reason, setReason] = useState('');
  const { busy, error, setError, run } = useAction();
  const f = (k: Key, label: string, hint?: string) => <TextField label={label} numeric value={t[k]} onChange={(v) => setT({ ...t, [k]: v })} hint={hint} />;
  const d = ov.defaultElasticity;
  const submit = () => {
    const values = Object.fromEntries(KEYS.map((k) => [k, parseNumber(t[k])])) as Record<Key, number | null>;
    if (Object.values(values).some((v) => Number.isNaN(v))) return setError('Un nombre est illisible. Exemple attendu : 22 ou −1,2.');
    if (values.overbookingMaxPct === null || values.overbookingMinSample === null) return setError('Plafond et effectif minimal de surréservation obligatoires.');
    void run(async () => { await hotelPost(supabase, hotelId, 'strategies/settings', { ...values, expectedVersion: ov.settings.version ?? undefined, reason }); onSaved(); });
  };
  return (
    <Dialog title="Hypothèses économiques" subtitle="Laissez vide ce que vous ne connaissez pas : aucun chiffre n'est supposé à votre place." onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid gap-4 sm:grid-cols-3">
          {f('variableCostPerRoom', `Coût variable (${ov.currency})`, 'Par chambre occupée et par nuit : ménage, linge, énergie, produits.')}
          {f('commissionPct', 'Commission (%)', ov.economics.sources.commission ? `Vide : ${ov.economics.sources.commission}.` : 'Vide : inconnue.')}
          {f('walkCost', `Coût de délogement (${ov.currency})`, 'Par client : relogement, transport, geste commercial.')}
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Sensibilité de la demande au prix (élasticité)</legend>
          <div className="grid gap-4 sm:grid-cols-3">{f('elasticityLow', 'Peu sensible')}{f('elasticityCentral', 'Centrale')}{f('elasticityHigh', 'Très sensible')}</div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Vides : {num(d.low, 2)} / {num(d.central, 2)} / {num(d.high, 2)}, hypothèse de départ. {ov.elasticity.basis === 'measured' ? 'Une valeur mesurée est active et prime sur cette saisie.' : 'Une valeur mesurée par la calibration primera sur cette saisie.'}</p>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {f('overbookingMaxPct', 'Plafond de surréservation (% de la capacité)')}
          {f('overbookingMinSample', 'Réservations observées exigées')}
        </div>
        <TextField label="Motif (facultatif, conservé au journal)" value={reason} onChange={setReason} maxLength={500} />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" disabled={busy} className={buttonClass.primary}><Busy on={busy} />Enregistrer</button></div>
      </form>
    </Dialog>
  );
}
