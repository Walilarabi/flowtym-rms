import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { buttonClass, Panel } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { ModuleViewProps } from '../types';
import { Field, fmtStamp, inputClass, smallButton, useAction } from '../alerts/ui';
import type { AutomationResponse, Guardrails } from './types';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { data: AutomationResponse; onSaved: () => void };
export const GuardrailsForm: React.FC<Props> = ({ data, supabase, hotel, showToast, onSaved }) => {
  const keys = Object.keys(data.limits) as Array<keyof AutomationResponse['limits']>;
  const [values, setValues] = useState<Record<string, string>>({}), [locked, setLocked] = useState<Guardrails['lockedPeriods']>([]), [sensitive, setSensitive] = useState<Guardrails['sensitiveDates']>([]);
  const { busy, run } = useAction(showToast);
  // Relu à chaque enregistrement effectif, pas à chaque rafraîchissement de la page.
  useEffect(() => { setValues(Object.fromEntries(keys.map((k) => [k, String(data.guardrails[k] ?? '')]))); setLocked(data.guardrails.lockedPeriods ?? []); setSensitive(data.guardrails.sensitiveDates ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotel.id, data.guardrailsSavedAt]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const guardrails = { ...Object.fromEntries(keys.map((k) => [k, values[k] === '' ? null : Number(values[k])])), lockedPeriods: locked, sensitiveDates: sensitive };
    if (await run(() => hotelPost(supabase, hotel.id, 'automation/guardrails', { guardrails, version: data.version }), 'Garde-fous enregistrés')) onSaved();
  };
  const unit = (u: string) => u === 'devise' ? data.currency : u;
  return (
    <Panel title="Garde-fous" subtitle={data.guardrailsSavedAt ? `Enregistrés le ${fmtStamp(data.guardrailsSavedAt)}. Une seule règle en échec bloque la proposition.` : 'Valeurs suggérées, pas encore enregistrées : relisez-les puis enregistrez.'}>
      <form onSubmit={save}><fieldset disabled={!data.canManage} className="space-y-5"><legend className="sr-only">Limites applicables à chaque proposition</legend>
        <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">{keys.map((k) => { const l = data.limits[k]; return (
          <Field key={k} label={`${l.label} (${unit(l.unit)})`} hint={l.help}>{(id, h) => <input id={id} aria-describedby={h} type="number" required step="any" min={l.min} max={l.max} className={inputClass} value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />}</Field>); })}</div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div><h3 className="text-sm font-semibold text-slate-900 dark:text-white">Périodes verrouillées</h3><p className="text-xs text-slate-500 dark:text-slate-400">Aucun changement proposé n'y passe.</p>
            <ul className="mt-2 space-y-2">{locked.map((p, i) => { const set = (v: Partial<typeof p>) => setLocked(locked.map((x, j) => j === i ? { ...x, ...v } : x)); return (
              <li key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1.4fr_auto]"><input type="date" required aria-label={`Début de la période ${i + 1}`} className={inputClass} value={p.from} onChange={(e) => set({ from: e.target.value })} /><input type="date" required min={p.from} aria-label={`Fin de la période ${i + 1}`} className={inputClass} value={p.to} onChange={(e) => set({ to: e.target.value })} />
                <input aria-label={`Motif de la période ${i + 1}`} placeholder="Motif" maxLength={80} className={inputClass} value={p.label} onChange={(e) => set({ label: e.target.value })} />{data.canManage && <button type="button" aria-label={`Retirer la période ${i + 1}`} className={smallButton} onClick={() => setLocked(locked.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}</li>); })}</ul>
            {data.canManage && <button type="button" className={`${smallButton} mt-2`} onClick={() => setLocked([...locked, { from: '', to: '', label: '' }])}><Plus size={14} />Ajouter une période</button>}</div>
          <div><h3 className="text-sm font-semibold text-slate-900 dark:text-white">Dates sensibles</h3><p className="text-xs text-slate-500 dark:text-slate-400">Une décision individuelle y reste obligatoire.</p>
            <ul className="mt-2 space-y-2">{sensitive.map((d, i) => { const set = (v: Partial<typeof d>) => setSensitive(sensitive.map((x, j) => j === i ? { ...x, ...v } : x)); return (
              <li key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-2"><input type="date" required aria-label={`Date sensible ${i + 1}`} className={inputClass} value={d.date} onChange={(e) => set({ date: e.target.value })} /><input aria-label={`Motif de la date ${i + 1}`} placeholder="Motif" maxLength={80} className={inputClass} value={d.label} onChange={(e) => set({ label: e.target.value })} />
                {data.canManage && <button type="button" aria-label={`Retirer la date ${i + 1}`} className={smallButton} onClick={() => setSensitive(sensitive.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}</li>); })}</ul>
            {data.canManage && <button type="button" className={`${smallButton} mt-2`} onClick={() => setSensitive([...sensitive, { date: '', label: '' }])}><Plus size={14} />Ajouter une date</button>}</div>
        </div>
        {data.canManage && <button type="submit" disabled={busy} className={buttonClass.primary}>Enregistrer les garde-fous</button>}
      </fieldset></form>
    </Panel>);
};
