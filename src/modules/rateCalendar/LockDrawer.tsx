import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { addDaysIso } from '../../components/planning/planningUi';
import { hotelPost } from '../api';
import type { CalendarData, Target } from './types';
import { Alert, Check, Drawer, errorText, Field, field, muted, shortDate } from './calendarUi';

/** Nuits consécutives d'une même typologie : un seul verrou. */
export function lockRanges(targets: Target[]): Array<{ roomTypeId: string; stayFrom: string; stayTo: string }> {
  const out: Array<{ roomTypeId: string; stayFrom: string; stayTo: string }> = [];
  for (const t of [...targets].sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId) || a.stayDate.localeCompare(b.stayDate))) {
    const last = out[out.length - 1];
    if (last && last.roomTypeId === t.roomTypeId && addDaysIso(last.stayTo, 1) === t.stayDate) last.stayTo = t.stayDate;
    else out.push({ roomTypeId: t.roomTypeId, stayFrom: t.stayDate, stayTo: t.stayDate });
  }
  return out;
}

export default function LockDrawer({ supabase, hotelId, data, targets, onClose, onDone }: { supabase: SupabaseClient; hotelId: string; data: CalendarData; targets: Target[]; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState(''), [expiresOn, setExpiresOn] = useState(''), [onlyPlan, setOnlyPlan] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const ranges = lockRanges(targets), code = new Map(data.config.roomTypes.map((r) => [r.id, r.code])), plan = data.config.plans.find((p) => p.id === data.ratePlanId);
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await hotelPost(supabase, hotelId, 'rate-calendar/locks', { locks: ranges.map((r) => ({ ...r, ratePlanId: onlyPlan ? data.ratePlanId : null })), reason, expiresOn: expiresOn || null });
      onDone(`${targets.length} nuit(s) verrouillée(s).`);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Drawer title="Verrouiller des nuits" subtitle={`${targets.length} nuit(s) sélectionnée(s)`} onClose={onClose}
      footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="button" className={buttonClass.primary} disabled={busy || reason.trim().length < 3} onClick={save}>{busy ? 'Enregistrement…' : 'Verrouiller'}</button></>}>
      {error && <Alert>{error}</Alert>}
      <p className="text-sm">Le tarif et les restrictions ne pourront plus changer, ni à la main, ni en lot, ni par l'automatisation, tant que le verrou n'est pas levé.</p>
      <Field label="Motif (obligatoire)"><input autoFocus className={field} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Field label="Dernier jour de validité du verrou (facultatif)" hint="Sans date, le verrou reste actif jusqu'à sa levée."><input type="date" min={data.today} className={field} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></Field>
      {plan && <Check checked={onlyPlan} onChange={setOnlyPlan}>Verrouiller seulement le plan {plan.code} (sinon tous les plans)</Check>}
      <ul className={muted}>{ranges.slice(0, 20).map((r) => <li key={r.roomTypeId + r.stayFrom}>{code.get(r.roomTypeId)} : {r.stayFrom === r.stayTo ? shortDate(r.stayFrom) : `${shortDate(r.stayFrom)} au ${shortDate(r.stayTo)}`}</li>)}{ranges.length > 20 && <li>et {ranges.length - 20} autres périodes</li>}</ul>
    </Drawer>
  );
}
