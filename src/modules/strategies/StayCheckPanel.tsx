import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, buttonClass, Panel } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import type { RestrictionsData, StayCheck } from './types';
import { Busy, dateFr, day, muted, Notice, parseNumber, SelectField, TextField, useAction } from './ui';

export function StayCheckPanel({ supabase, hotelId, data }: { supabase: SupabaseClient; hotelId: string; data: RestrictionsData }) {
  const [f, setF] = useState({ arrival: data.from, nights: '1', roomTypeId: data.selected.roomTypeId, ratePlanId: data.selected.ratePlanId, channel: data.selected.channel ?? '' });
  const [r, setR] = useState<{ of: string; check: StayCheck } | null>(null), { busy, error, setError, run } = useAction();
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = (form = f) => {
    const nights = parseNumber(form.nights);
    if (nights === null || !Number.isInteger(nights)) return setError('Nombre de nuits entier attendu.');
    void run(async () => { setR(null); setR({ of: JSON.stringify(form), check: await hotelPost<StayCheck>(supabase, hotelId, 'restrictions/evaluate', { ...form, nights }) }); });
  };
  return (
    <Panel title="Ce séjour est-il vendable ?" subtitle="Contrôle toutes les restrictions que le séjour rencontre, y compris celles des nuits qu'il traverse.">
      <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextField label="Arrivée" type="date" value={f.arrival} min={data.today} onChange={set('arrival')} required />
        <TextField label="Nuits" numeric value={f.nights} onChange={set('nights')} required />
        <SelectField label="Typologie" value={f.roomTypeId} onChange={set('roomTypeId')} options={data.roomTypes.map((x) => ({ value: x.id, label: x.name }))} />
        <SelectField label="Plan tarifaire" value={f.ratePlanId} onChange={set('ratePlanId')} options={data.ratePlans.map((x) => ({ value: x.id, label: x.code }))} />
        <SelectField label="Canal" value={f.channel} onChange={set('channel')} options={[{ value: '', label: 'Hors règles par canal' }, ...data.channels.map((c) => ({ value: c, label: c }))]} />
        <button type="submit" disabled={busy} className={buttonClass.secondary}><Busy on={busy} />Vérifier</button>
      </form>
      <div aria-live="polite" className="mt-3 space-y-2">
        {error && <Notice tone="error">{error}</Notice>}
        {r && r.of === JSON.stringify(f) && <>
          <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={r.check.sellable ? 'positive' : 'negative'}>{r.check.sellable ? 'Vendable' : 'Refusé'}</Badge>Du {dateFr(r.check.arrival)} au {dateFr(r.check.departure)}</p>
          {r.check.violations.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-sm">{r.check.violations.map((v, i) => <li key={i}>{v.message}</li>)}</ul>}
          {r.check.alternatives.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm">Séjours proches acceptés :{r.check.alternatives.map((a) => <button key={a.arrival + a.nights} type="button" className={buttonClass.link} onClick={() => { const next = { ...f, arrival: a.arrival, nights: String(a.nights) }; setF(next); submit(next); }}>{day(a.arrival)}, {a.nights} nuit(s)</button>)}</div>}
          <p className={muted}>{r.check.note}</p>
        </>}
      </div>
    </Panel>
  );
}
