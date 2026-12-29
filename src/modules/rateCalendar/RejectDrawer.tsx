import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { Alert, Drawer, errorText, Field, field } from './calendarUi';

export default function RejectDrawer({ supabase, hotelId, ids, onClose, onDone }: { supabase: SupabaseClient; hotelId: string; ids: string[]; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { await hotelPost(supabase, hotelId, 'rate-calendar/reject', { recommendationIds: ids, reason }); onDone(`${ids.length} recommandation(s) refusée(s). Les tarifs n'ont pas changé.`); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Drawer title={ids.length > 1 ? `Refuser ${ids.length} recommandations` : 'Refuser la recommandation'} onClose={onClose}
      footer={<><button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button><button type="button" className={buttonClass.primary} disabled={busy || reason.trim().length < 3} onClick={save}>{busy ? 'Enregistrement…' : 'Refuser'}</button></>}>
      {error && <Alert>{error}</Alert>}
      <p className="text-sm">Le tarif actuel est conservé. Le refus et son motif restent dans l'historique.</p>
      <Field label="Motif (obligatoire)"><input autoFocus className={field} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Drawer>
  );
}
