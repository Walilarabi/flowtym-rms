import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, cx, EmptyState } from '../../components/ui/primitives';
import { parseOptionalNumber } from '../../components/planning/planningUi';
import { hotelPost } from '../api';
import type { Bound, CalendarData } from './types';
import { Alert, Drawer, errorText, Field, field, money, muted, shortDate, td, th } from './calendarUi';

type Form = { id: string | null; version: number | null; label: string; roomTypeId: string; stayFrom: string; stayTo: string; floor: string; ceiling: string };
const EMPTY: Form = { id: null, version: null, label: '', roomTypeId: '', stayFrom: '', stayTo: '', floor: '', ceiling: '' };

export default function LimitsDrawer({ supabase, hotelId, data, onClose, onChanged }: { supabase: SupabaseClient; hotelId: string; data: CalendarData; onClose: () => void; onChanged: (m: string) => void }) {
  const [form, setForm] = useState<Form>(EMPTY), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const code = new Map(data.config.roomTypes.map((r) => [r.id, r.code]));
  const send = async (bound: object, message: string) => {
    setBusy(true); setError(null);
    try { await hotelPost(supabase, hotelId, 'rate-calendar/bounds', { bound, reason }); setForm(EMPTY); setReason(''); onChanged(message); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const save = () => {
    const floor = parseOptionalNumber(form.floor), ceiling = parseOptionalNumber(form.ceiling);
    if (floor === 'invalid' || ceiling === 'invalid' || (floor === null && ceiling === null)) return setError('Saisissez un plancher, un plafond, ou les deux.');
    if (floor !== null && ceiling !== null && floor > ceiling) return setError('Le plancher dépasse le plafond.');
    if (!!form.stayFrom !== !!form.stayTo) return setError('Saisissez les deux dates, ou aucune.');
    void send({ ...form, roomTypeId: form.roomTypeId || null, stayFrom: form.stayFrom || null, stayTo: form.stayTo || null, floor, ceiling }, 'Borne enregistrée.');
  };
  const edit = (b: Bound) => { setError(null); setForm({ id: b.id, version: b.version, label: b.label, roomTypeId: b.roomTypeId ?? '', stayFrom: b.stayFrom ?? '', stayTo: b.stayTo ?? '', floor: b.floor?.toString() ?? '', ceiling: b.ceiling?.toString() ?? '' }); };
  return (
    <Drawer wide title="Planchers et plafonds" subtitle="Contrôlés par la base à chaque changement de tarif. Si plusieurs bornes s'appliquent, la plus stricte gagne." onClose={onClose}>
      {error && <Alert>{error}</Alert>}
      {!data.config.bounds.length ? <EmptyState compact title="Aucune borne définie" description="Aucun plancher ni plafond ne limite les tarifs aujourd'hui." /> :
        <div className="relative overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"><table className="w-full min-w-[40rem]"><caption className="sr-only">Bornes actives</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr>{['Libellé', 'Typologie', 'Période'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}<th scope="col" className={cx(th, 'text-right')}>Plancher</th><th scope="col" className={cx(th, 'text-right')}>Plafond</th><th scope="col" className={th}><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.config.bounds.map((b) => <tr key={b.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'text-left font-medium')}>{b.label}</th><td className={td}>{b.roomTypeId ? code.get(b.roomTypeId) : 'Toutes'}</td><td className={td}>{b.stayFrom ? `${shortDate(b.stayFrom)} au ${shortDate(b.stayTo!)}` : 'Toute date'}</td><td className={cx(td, 'text-right tabular-nums')}>{money(b.floor, data.currency)}</td><td className={cx(td, 'text-right tabular-nums')}>{money(b.ceiling, data.currency)}</td>
            <td className={cx(td, 'whitespace-nowrap text-right')}>{b.id === 'hotel' ? <span className={muted}>Fiche de l'hôtel</span> : <span className="inline-flex gap-3"><button type="button" className={buttonClass.link} onClick={() => edit(b)}>Modifier</button><button type="button" disabled={busy} className={buttonClass.link} onClick={() => void send({ ...b, isActive: false }, 'Borne désactivée.')}>Désactiver</button></span>}</td></tr>)}</tbody></table></div>}
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <h3 className="text-sm font-semibold">{form.id ? 'Modifier la borne' : 'Ajouter une borne'}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Libellé"><input required minLength={2} maxLength={120} className={field} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
          <Field label="Typologie"><select className={field} value={form.roomTypeId} onChange={(e) => setForm({ ...form, roomTypeId: e.target.value })}><option value="">Toutes</option>{data.config.roomTypes.filter((r) => r.isActive).map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}</select></Field>
          <Field label="Du (facultatif)"><input type="date" className={field} value={form.stayFrom} onChange={(e) => setForm({ ...form, stayFrom: e.target.value })} /></Field>
          <Field label="Au (facultatif)"><input type="date" min={form.stayFrom} className={field} value={form.stayTo} onChange={(e) => setForm({ ...form, stayTo: e.target.value })} /></Field>
          <Field label={`Plancher en ${data.currency}`}><input inputMode="decimal" className={field} value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} /></Field>
          <Field label={`Plafond en ${data.currency}`}><input inputMode="decimal" className={field} value={form.ceiling} onChange={(e) => setForm({ ...form, ceiling: e.target.value })} /></Field>
          <Field label="Motif (facultatif)" className="sm:col-span-2"><input className={field} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <p className={muted}>Une borne s'applique à tous les plans. Les tarifs déjà enregistrés hors borne ne changent pas ; ils sont signalés à la préparation de publication.</p>
        <div className="flex gap-2"><button type="submit" className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer la borne'}</button>{form.id && <button type="button" className={buttonClass.secondary} onClick={() => setForm(EMPTY)}>Annuler la modification</button>}</div>
      </form>
    </Drawer>
  );
}
