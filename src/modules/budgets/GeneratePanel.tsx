import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BudgetLine } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';
import { buttonClass, Panel } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { errorText, Field, Notice, toNumber } from '../commercial/ui';
import type { GeneratedResponse } from './model';

type Props = { supabase: SupabaseClient; hotelId: string; year: number; first: boolean; extra: React.ReactNode; onReady: (lines: BudgetLine[], assumptions: Record<string, unknown>, missing: number) => void };
export const GeneratePanel: React.FC<Props> = ({ supabase, hotelId, year, first, extra, onReady }) => {
  const [source, setSource] = useState(first ? 'last_year' : 'landing');
  const [rooms, setRooms] = useState('0'), [adr, setAdr] = useState('0');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const r = toNumber(rooms) ?? 0, a = toNumber(adr) ?? 0, valid = [r, a].every((v) => Number.isFinite(v) && v >= -80 && v <= 200);
  const generate = async () => {
    setBusy(true); setError(null);
    try {
      const g = await hotelPost<GeneratedResponse>(supabase, hotelId, 'budgets/generate', { year, source, roomsPct: r, adrPct: a });
      onReady(g.months.filter((m) => m.rooms !== null).map((m) => ({ month: m.month, segment: 'total', rooms_sold: m.rooms as number, room_revenue: m.revenue as number })), { ...g.assumptions, basis: Object.fromEntries(g.months.map((m) => [m.month, m.basis])) }, g.missing);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title={first ? `Préparer le budget ${year}` : `Nouvelle reprévision ${year}`} subtitle="Le point de départ est calculé, les croissances sont vos hypothèses. Rien n'est enregistré avant votre validation.">
      <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); if (valid) generate(); }}>
        <Field label="Point de départ">{(p) => <select {...p} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="last_year">Atterrissage {year - 1}</option><option value="landing">Atterrissage {year} à ce jour</option><option value="budget">{first ? 'Objectifs importés' : 'Budget en vigueur'}</option></select>}</Field>
        <Field label="Croissance des nuitées (%)">{(p) => <input {...p} inputMode="decimal" value={rooms} onChange={(e) => setRooms(e.target.value)} />}</Field>
        <Field label="Croissance de l'ADR (%)">{(p) => <input {...p} inputMode="decimal" value={adr} onChange={(e) => setAdr(e.target.value)} />}</Field>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <button className={buttonClass.primary} disabled={busy || !valid}>{busy ? 'Calcul…' : 'Générer une proposition'}</button>
          <button type="button" className={buttonClass.secondary} onClick={() => onReady([], { source: 'manual' }, 12)}>Grille vide</button>{extra}</div>
      </form>
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Les nuitées sont ramenées au nombre de jours du mois visé (29 février compris) et plafonnées à la capacité. Le décalage des jours de semaine et des jours fériés n'est pas corrigé.</p>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    </Panel>
  );
};
