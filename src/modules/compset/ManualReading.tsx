import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAuth } from '../../auth/AuthProvider';
import { Panel, buttonClass } from '../../components/ui/primitives';
import { loadIngestionHotel, runIngestion } from '../../services/manualIngestionRepository';
import { inputCls, labelCls, night, thCls, type Analysis } from './compsetApi';

type Line = { status: '' | 'available' | 'sold_out' | 'closed'; rate: string };

/** Saisie manuelle d'un relevé : même chemin que les imports (job, idempotence, annulation depuis l'historique). */
export const ManualReading: React.FC<{ supabase: SupabaseClient; hotelId: string; data: Analysis; date: string; onSaved: () => void; showToast: (m: string) => void }> = ({ supabase, hotelId, data, date, onSaved, showToast }) => {
  const { user } = useAuth();
  const c = data.criteria;
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [common, setCommon] = useState({ channel: c.channel ?? '', room: c.referenceLabel ?? '', plan: c.plan ?? '', los: String(c.los ?? 1), guests: String(c.guests ?? 2) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const line = (id: string): Line => lines[id] ?? { status: '', rate: '' };
  const set = (id: string, patch: Partial<Line>) => setLines({ ...lines, [id]: { ...line(id), ...patch } });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const chosen = data.members.map((m) => ({ m, l: line(m.competitorId) })).filter((x) => x.l.status);
    if (!chosen.length) { setError('Indiquez la disponibilité d\'au moins un concurrent.'); return; }
    const bad = chosen.find((x) => x.l.status === 'available' && !(Number(x.l.rate.replace(',', '.')) > 0));
    if (bad) { setError(`${bad.m.name} : un tarif supérieur à 0 est nécessaire.`); return; }
    if (!user) return;
    setBusy(true);
    try {
      const observedAt = new Date().toISOString(), text = (v: string) => v.trim() || null;
      const res = await runIngestion(supabase, {
        hotel: await loadIngestionHotel(supabase, hotelId), userId: user.id, dataset: 'competitor_rates', sourceSystem: 'manual', transport: 'manual', observedAt, rowsRead: chosen.length, rowsRejected: 0, issues: [],
        records: chosen.map(({ m, l }) => ({
          natural_key: `${m.name}|${date}`, competitor_name: m.name, stay_date: date, availability_status: l.status, rate_amount: l.status === 'available' ? Number(l.rate.replace(',', '.')) : null,
          room_type_label: text(common.room), rate_plan_label: text(common.plan), los_nights: Number(common.los), guests_count: Number(common.guests), breakfast_included: null, refundable: null, channel: text(common.channel), currency: c.currency,
        })),
      });
      showToast(`${res.inserted} relevé(s) enregistré(s). Annulable depuis l'historique des imports.`);
      onSaved();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const field = (key: keyof typeof common, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={labelCls}>{label}<input className={inputCls} value={common[key]} onChange={(e) => setCommon({ ...common, [key]: e.target.value })} {...extra} /></label>
  );
  return (
    <Panel title={`Saisir un relevé pour le ${night(date, true)}`} subtitle="Tarifs publics que vous avez constatés vous-même, à l'instant. Laissez vide un concurrent non vérifié.">
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {field('channel', 'Canal consulté', { required: true, maxLength: 80 })}{field('room', 'Chambre vue', { required: true, maxLength: 120 })}{field('plan', 'Conditions', { maxLength: 120 })}
          {field('los', 'Nuits', { type: 'number', min: 1, max: 60, required: true })}{field('guests', 'Personnes', { type: 'number', min: 1, max: 20, required: true })}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr>{['Concurrent', 'Disponibilité', `Tarif (${c.currency})`].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
            <tbody>
              {data.members.map((m) => { const l = line(m.competitorId); return (
                <tr key={m.competitorId}>
                  <th scope="row" className="px-3 py-1 text-left text-sm font-medium text-slate-800 dark:text-slate-200">{m.name}</th>
                  <td className="min-w-36 px-3 py-1"><select aria-label={`Disponibilité de ${m.name}`} className={inputCls} value={l.status} onChange={(e) => set(m.competitorId, { status: e.target.value as Line['status'] })}><option value="">Non vérifié</option><option value="available">Disponible</option><option value="sold_out">Complet</option><option value="closed">Fermé</option></select></td>
                  <td className="min-w-28 px-3 py-1"><input aria-label={`Tarif de ${m.name}`} inputMode="decimal" className={inputCls} disabled={l.status !== 'available'} value={l.status === 'available' ? l.rate : ''} onChange={(e) => set(m.competitorId, { rate: e.target.value })} /></td>
                </tr>); })}
            </tbody>
          </table>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        <button className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le relevé'}</button>
      </form>
    </Panel>
  );
};
