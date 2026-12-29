import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass, Panel } from '../../components/ui/primitives';
import { orgPost } from '../api';
import { dateFr, errorText, Field, Notice, num, ScrollTable, table, toNumber } from '../commercial/ui';
import type { Rate } from './usePortfolio';

type Props = { supabase: SupabaseClient; rates: Rate[]; canManage: boolean; currencies: string[]; target: string; today: string; onSaved: () => void };
export const FxPanel: React.FC<Props> = ({ supabase, rates, canManage, currencies, target, today, onSaved }) => {
  const [base, setBase] = useState(currencies.find((c) => c !== target) ?? ''), [quote, setQuote] = useState(target);
  const [rate, setRate] = useState(''), [date, setDate] = useState(today), [source, setSource] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const r = toNumber(rate), valid = /^[A-Z]{3}$/.test(base) && /^[A-Z]{3}$/.test(quote) && base !== quote && r !== null && r > 0 && !!date && source.trim().length >= 2;
  const save = async () => {
    setBusy(true); setError(null);
    try { await orgPost(supabase, 'portfolio/fx-rates', { base, quote, rate: r, date, source }); setRate(''); setSource(''); onSaved(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (currencies.length < 2 && !rates.length && !canManage) return null;
  return (
    <Panel title="Taux de change" subtitle="Saisis à la main, avec leur date et leur source. Aucun taux n'est récupéré automatiquement ; un taux enregistré ne se modifie pas, on en ajoute un plus récent." bodyClassName="p-0">
      {canManage && <form className="grid items-end gap-3 px-5 py-4 sm:grid-cols-3 lg:grid-cols-6" onSubmit={(e) => { e.preventDefault(); if (valid) save(); }}>
        <Field label="1 unité de">{(p) => <input {...p} maxLength={3} placeholder="CHF" value={base} onChange={(e) => setBase(e.target.value.toUpperCase())} />}</Field>
        <Field label="Vaut">{(p) => <input {...p} inputMode="decimal" placeholder="1,05" value={rate} onChange={(e) => setRate(e.target.value)} />}</Field>
        <Field label="En">{(p) => <input {...p} maxLength={3} value={quote} onChange={(e) => setQuote(e.target.value.toUpperCase())} />}</Field>
        <Field label="Date du taux">{(p) => <input {...p} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Source">{(p) => <input {...p} maxLength={120} placeholder="Banque centrale" value={source} onChange={(e) => setSource(e.target.value)} />}</Field>
        <button className={`${buttonClass.secondary} justify-self-start`} disabled={busy || !valid}>{busy ? 'Enregistrement…' : 'Ajouter'}</button>
      </form>}
      {error && <div className="px-5 pb-4"><Notice tone="error">{error}</Notice></div>}
      {rates.length ? <ScrollTable label="Taux de change saisis"><thead><tr>{['Paire', 'Taux', 'Date', 'Source', 'Saisi par'].map((h, i) => <th key={h} scope="col" className={i === 1 || i === 2 ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
        <tbody>{rates.slice(0, 20).map((x) => <tr key={x.id}><th scope="row" className={table.rowHead}>1 {x.base_currency} en {x.quote_currency}</th><td className={table.td}>{num(x.rate, 4)}</td><td className={table.td}>{dateFr(x.rate_date)}</td><td className={`${table.td} !text-left`}>{x.source}</td><td className={`${table.td} !text-left`}>{x.author ?? 'utilisateur'}</td></tr>)}</tbody></ScrollTable>
        : <p className="px-5 py-4 text-sm text-slate-600 dark:text-slate-300">Aucun taux saisi.{currencies.length < 2 && ' Tous vos hôtels ont la même devise : aucun taux n’est nécessaire.'}</p>}
    </Panel>
  );
};
