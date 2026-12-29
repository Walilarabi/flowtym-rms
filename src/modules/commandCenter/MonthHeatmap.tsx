import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cx, EmptyState, Skeleton } from '../../components/ui/primitives';
import { monthEnd, shiftMonth } from '../../../supabase/functions/revenue-api/_shared/budgetForecast.ts';
import { hotelGet } from '../api';
import { smallButton } from '../alerts/ui';
import { capital, dayLong, dayShort, monthLong, num, pct, signedNum } from './format';
import { ChartPanel, Choice, ScrollTable, table as t } from './kit';
import { sameLead } from './NightChart';
import type { CommandNight, Filter, Overview } from './types';
import { useBlock } from './useBlock';

type Mode = 'occupancy' | 'pace';
/** Séquentiel (une teinte) pour l'occupation, divergent autour d'un gris pour l'avance. Le chiffre est toujours écrit. */
const OCC = ['bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100', 'bg-[#cdeae6] text-slate-900 dark:bg-[#1d4a4b] dark:text-white', 'bg-[#8fd0c8] text-slate-900 dark:bg-[#1a6360] dark:text-white', 'bg-[#4fb3a9] text-slate-950 dark:bg-[#127a73] dark:text-white', 'bg-[#0b7a70] text-white dark:bg-[#5cc9bd] dark:text-[#0b1d1c]', 'bg-[#07524c] text-white dark:bg-[#a5ebe2] dark:text-[#0b1d1c]'];
const OCC_LABELS = ['< 30', '30', '50', '70', '85', '95 % et plus'];
const PACE = ['bg-[#c2410c] text-white dark:bg-[#c2410c]', 'bg-[#f6c9ae] text-slate-900 dark:bg-[#6b3a26] dark:text-white', 'bg-slate-100 text-slate-900 dark:bg-slate-700 dark:text-slate-100', 'bg-[#8fd0c8] text-slate-900 dark:bg-[#1a6360] dark:text-white', 'bg-[#0b7a70] text-white dark:bg-[#0f8f85]'];
const PACE_LABELS = ['Retard fort', 'Retard', 'Proche', 'Avance', 'Avance forte'];
const occStep = (v: number) => v >= 95 ? 5 : v >= 85 ? 4 : v >= 70 ? 3 : v >= 50 ? 2 : v >= 30 ? 1 : 0;
/** Écart rapporté à la capacité : 10 points ou plus = fort, moins de 5 points = proche. */
const paceStep = (gap: number, capacity: number | null) => { const p = capacity ? (gap / capacity) * 100 : 0; return p <= -10 ? 0 : p <= -5 ? 1 : p < 5 ? 2 : p < 10 ? 3 : 4; };
const occ = (n: CommandNight) => n.rooms !== null && n.capacity ? (n.rooms / n.capacity) * 100 : null;
const gap = (n: CommandNight) => { const ly = sameLead(n); return n.rooms === null || ly === null ? null : n.rooms - ly; };

export const MonthHeatmap: React.FC<{ supabase: SupabaseClient; hotelId: string; today: string; filter: Filter; enabled: boolean; className?: string }> = ({ supabase, hotelId, today, filter, enabled, className }) => {
  const first = `${today.slice(0, 7)}-01`, [month, setMonth] = useState(today.slice(8) > '20' ? shiftMonth(first, 1) : first), [mode, setMode] = useState<Mode>('occupancy'), [active, setActive] = useState<string | null>(null);
  const block = useBlock(JSON.stringify([month, filter]), () => hotelGet<Overview>(supabase, hotelId, 'command-center/overview', { horizon: 'custom', from: month, to: monthEnd(month), stage: 'position', ...filter }), enabled);
  const nights = block.stale ? [] : block.data?.nights ?? [], lead = (new Date(`${month}T00:00:00Z`).getUTCDay() + 6) % 7, days = Number(monthEnd(month).slice(8));
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => { const day = i - lead + 1; return day < 1 || day > days ? null : `${month.slice(0, 8)}${String(day).padStart(2, '0')}`; });
  const at = new Map(nights.map((n) => [n.date, n])), current = active && active.startsWith(month.slice(0, 7)) ? active : today.startsWith(month.slice(0, 7)) ? today : month;
  const noCapacity = nights.length > 0 && nights.every((n) => occ(n) === null), noPace = nights.length > 0 && nights.every((n) => gap(n) === null);
  const describe = (n: CommandNight) => { const g = gap(n), o = occ(n); return `${num(n.rooms)} ${n.past ? 'réalisées' : 'vendues'}${n.capacity !== null ? ` sur ${num(n.capacity)}` : ''}${o !== null ? ` (${pct(o, 0)})` : ''}, ${g === null ? 'N-1 indisponible' : `${signedNum(g)} face ${n.past ? 'au réalisé N-1' : 'à N-1 au même délai'}`}`; };
  const move = (e: React.KeyboardEvent, date: string) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!by) return;
    e.preventDefault(); const next = Number(date.slice(8)) + by; if (next < 1 || next > days) return;
    const id = `${month.slice(0, 8)}${String(next).padStart(2, '0')}`; setActive(id); (e.currentTarget.closest('table')?.querySelector(`[data-date="${id}"]`) as HTMLElement | null)?.focus();
  };
  const shown = at.get(current), step = (n: CommandNight) => { if (mode === 'occupancy') { const o = occ(n); return o === null ? null : { cls: OCC[occStep(o)], text: num(o) }; } const g = gap(n); return g === null ? null : { cls: PACE[paceStep(g, n.capacity)], text: signedNum(g) }; };
  const reason = mode === 'occupancy' ? noCapacity ? block.data?.kpis.occupancy?.reason : null : noPace ? block.data?.kpis.pace?.reason : null;
  const nav = 'rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800';
  const scale = mode === 'occupancy' ? OCC.map((c, i) => [c, OCC_LABELS[i]]) : PACE.map((c, i) => [c, PACE_LABELS[i]]);
  return (
    <ChartPanel className={className} title="Mois en un coup d’œil" subtitle={mode === 'occupancy' ? 'Occupation de chaque nuit, en %.' : 'Chambres d’écart avec N-1, même date de réservation.'}
      tools={<Choice label="Mesure du calendrier" value={mode} onChange={setMode} options={[{ id: 'occupancy', label: 'Occupation' }, { id: 'pace', label: 'Avance' }]} />}
      chart={<>
        <div className="mb-2 flex items-center justify-between"><button type="button" className={nav} aria-label="Mois précédent" disabled={month <= shiftMonth(first, -24)} onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} /></button>
          <p aria-live="polite" className="text-sm font-semibold text-slate-900 dark:text-white">{capital(monthLong(month))}</p>
          <button type="button" className={nav} aria-label="Mois suivant" disabled={month >= shiftMonth(first, 11)} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} /></button></div>
        {block.error ? <div role="alert" className="py-8 text-center text-sm text-slate-600 dark:text-slate-300"><p>{block.error}</p><button type="button" onClick={block.reload} className={cx(smallButton, 'mt-3')}>Réessayer</button></div> : reason ? <EmptyState compact title={mode === 'occupancy' ? 'Occupation indisponible' : 'Avance indisponible'} description={reason} action={<button type="button" className={smallButton} onClick={() => setMode(mode === 'occupancy' ? 'pace' : 'occupancy')}>{mode === 'occupancy' ? 'Voir l’avance sur N-1' : 'Voir l’occupation'}</button>} /> : (
          <table className="w-full table-fixed border-separate border-spacing-0.5 text-center tabular-nums" aria-busy={block.loading}>
            <caption className="sr-only">{capital(monthLong(month))}, {mode === 'occupancy' ? 'occupation en pourcentage' : 'écart de chambres avec N-1'}. Flèches pour se déplacer.</caption>
            <thead><tr>{['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'].map((d) => <th key={d} scope="col" className="pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">{d}</th>)}</tr></thead>
            <tbody>{Array.from({ length: cells.length / 7 }, (_, w) => <tr key={w}>{cells.slice(w * 7, w * 7 + 7).map((date, i) => {
              if (!date) return <td key={i} />;
              const n = at.get(date), s = n && step(n);
              if (!n) return <td key={i}><Skeleton className="h-11 rounded-md" /></td>;
              return <td key={i}><button type="button" data-date={date} tabIndex={date === current ? 0 : -1} aria-label={`${capital(dayLong(date))} : ${describe(n)}`} onFocus={() => setActive(date)} onMouseEnter={() => setActive(date)} onClick={() => setActive(date)} onKeyDown={(e) => move(e, date)}
                className={cx('flex h-11 w-full flex-col items-center justify-center rounded-md leading-tight focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-violet-500', s?.cls ?? 'border border-dashed border-slate-300 text-slate-500 dark:border-slate-600 dark:text-slate-400', date === today && 'ring-2 ring-violet-600 ring-offset-1 ring-offset-white dark:ring-violet-400 dark:ring-offset-slate-900')}>
                <span className="text-xs">{Number(date.slice(8))}</span><span className="text-[13px] font-semibold">{s?.text ?? <><span aria-hidden>?</span></>}</span></button></td>;
            })}</tr>)}</tbody>
          </table>)}
        {!reason && !block.error && <><p className="mt-2 min-h-9 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{shown ? <><span className="font-semibold text-slate-900 dark:text-white">{capital(dayShort(current))}</span> : {describe(shown)}.</> : null}</p>
        <ul aria-label="Échelle" className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">{scale.map(([c, l]) => <li key={l} className="flex items-center gap-1"><span aria-hidden className={cx('h-3 w-3 rounded-sm', c)} />{l}</li>)}</ul></>}
      </>}
      table={<ScrollTable label={`Détail de ${monthLong(month)}`} className="max-h-96"><thead><tr>{['Nuit', 'Vendu', 'Capacité', 'Occupation', 'N-1 même délai', 'Écart'].map((h) => <th key={h} scope="col" className={t.th}>{h}</th>)}</tr></thead>
        <tbody>{nights.map((n) => <tr key={n.date}><th scope="row" className={t.row}>{capital(dayShort(n.date))}</th><td className={t.td}>{num(n.rooms)}</td><td className={t.td}>{num(n.capacity)}</td><td className={t.td}>{pct(occ(n), 0)}</td><td className={t.td}>{num(sameLead(n))}</td><td className={t.td}>{signedNum(gap(n))}</td></tr>)}</tbody></ScrollTable>} />
  );
};
