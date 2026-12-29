import React, { useState } from 'react';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { ModuleViewProps } from '../types';
import type { AlertsResponse } from './types';
import { Field, inputClass, Modal, Notice, useAction } from './ui';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { settings: AlertsResponse['settings']; canManage: boolean; onClose: () => void; onSaved: () => void };
export const ThresholdsModal: React.FC<Props> = ({ settings, canManage, supabase, hotel, showToast, onClose, onSaved }) => {
  const specs = Object.entries(settings.specs);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(specs.map(([k, s]) => [k, String(settings.overrides[k] ?? s.default)])));
  const [disabled, setDisabled] = useState(new Set(settings.disabledRules));
  const { busy, run, error } = useAction(showToast);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Seuls les écarts aux valeurs par défaut sont enregistrés.
    const thresholds = Object.fromEntries(specs.filter(([k, s]) => Number(values[k]) !== s.default).map(([k]) => [k, values[k] === '' ? null : Number(values[k])]));
    if (await run(() => hotelPost(supabase, hotel.id, 'alerts/settings', { thresholds, disabledRules: [...disabled], version: settings.version }), 'Seuils enregistrés')) onSaved();
  };
  return (
    <Modal wide error={error} title="Seuils et règles d'alerte" onClose={onClose} footer={<>
      {canManage && <button type="button" className={buttonClass.secondary} onClick={() => { setValues(Object.fromEntries(specs.map(([k, s]) => [k, String(s.default)]))); setDisabled(new Set()); }}>Valeurs par défaut</button>}
      <button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button>
      {canManage && <button type="submit" form="alert-thresholds" disabled={busy} className={buttonClass.primary}>Enregistrer et réévaluer</button>}</>}>
      <form id="alert-thresholds" onSubmit={save} className="space-y-6">
        <Notice>Ces réglages ne concernent que {hotel.name}. Les valeurs par défaut sont des hypothèses de départ : ajustez-les après quelques semaines d'usage.</Notice>
        {settings.invalid && <Notice tone="warning">Réglage enregistré invalide, valeurs par défaut appliquées : {settings.invalid.join(' ; ')}</Notice>}
        <fieldset disabled={!canManage}><legend className="text-sm font-semibold">Seuils</legend>
          <div className="mt-3 grid gap-x-5 gap-y-4 sm:grid-cols-2">{specs.map(([k, s]) => (
            <Field key={k} label={s.label} hint={`${s.unit}, de ${s.min} à ${s.max}. Par défaut ${s.default}.`}>{(id, h) => <input id={id} aria-describedby={h} type="number" required min={s.min} max={s.max} step="any" className={inputClass} value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />}</Field>))}</div>
        </fieldset>
        <fieldset disabled={!canManage}><legend className="text-sm font-semibold">Règles actives</legend>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Désactiver une règle referme ses alertes en cours à la prochaine évaluation.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">{Object.entries(settings.rules).map(([code, label]) => (
            <label key={code} className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200"><input type="checkbox" className="h-4 w-4 accent-violet-600" checked={!disabled.has(code)}
              onChange={(e) => { const next = new Set(disabled); if (e.target.checked) next.delete(code); else next.add(code); setDisabled(next); }} />{label}</label>))}</div>
        </fieldset>
      </form>
    </Modal>
  );
};
