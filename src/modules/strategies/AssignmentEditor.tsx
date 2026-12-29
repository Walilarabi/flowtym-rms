import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { Assignment, Overview } from './types';
import { Busy, Dialog, Notice, parseNumber, SelectField, TextField, useAction, WeekdayField } from './ui';

export function AssignmentEditor({ ov, initial, supabase, hotelId, onClose, onSaved }: { ov: Overview; initial: Partial<Assignment>; supabase: SupabaseClient; hotelId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ strategyId: initial.strategyId ?? ov.strategies[0]?.id ?? '', roomTypeId: initial.roomTypeId ?? '', dateFrom: initial.dateFrom ?? '', dateTo: initial.dateTo ?? '', priority: String(initial.priority ?? 0), reason: '' });
  const [weekdays, setWeekdays] = useState<number[]>(initial.weekdays ?? []);
  const { busy, error, setError, run } = useAction();
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = () => {
    const priority = parseNumber(f.priority);
    if (priority === null || !Number.isInteger(priority)) return setError('Priorité : nombre entier de 0 à 100.');
    void run(async () => { await hotelPost(supabase, hotelId, 'strategies/assignments/save', { ...f, id: initial.id ?? null, expectedVersion: initial.version, priority, weekdays }); onSaved(); });
  };
  return (
    <Dialog title={initial.id ? 'Modifier l\'affectation' : 'Affecter une stratégie'} subtitle="Sans date, jour ni typologie : toutes les nuits de l'hôtel." onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="Stratégie" value={f.strategyId} onChange={set('strategyId')} options={ov.strategies.filter((s) => !s.invalid).map((s) => ({ value: s.id, label: s.name }))} />
          <SelectField label="Typologie" value={f.roomTypeId} onChange={set('roomTypeId')} options={[{ value: '', label: 'Toutes' }, ...ov.roomTypes.map((r) => ({ value: r.id, label: r.name }))]} />
          <TextField label="Première nuit" type="date" value={f.dateFrom} onChange={set('dateFrom')} />
          <TextField label="Dernière nuit" type="date" value={f.dateTo} min={f.dateFrom || undefined} onChange={set('dateTo')} />
        </div>
        <WeekdayField value={weekdays} onChange={setWeekdays} />
        <TextField label="Priorité (0 à 100)" numeric value={f.priority} onChange={set('priority')} hint="La plus haute gagne quand plusieurs affectations couvrent la même nuit." className="sm:w-1/2" />
        <TextField label="Motif (facultatif, conservé au journal)" value={f.reason} onChange={set('reason')} maxLength={500} />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex justify-end gap-2"><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="submit" disabled={busy} className={buttonClass.primary}><Busy on={busy} />Enregistrer</button></div>
      </form>
    </Dialog>
  );
}
