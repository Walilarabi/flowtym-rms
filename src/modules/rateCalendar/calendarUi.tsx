import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { cx } from '../../components/ui/primitives';
import { addDaysIso, formatMoney } from '../../components/planning/planningUi';
import type { Cell, DemandNight, Lock, Marker, Night, RateSource, Source } from './types';

export type CalendarView = 'day' | 'week' | 'month' | 'year';
export type HeatMode = 'rate' | 'occupancy' | 'forecast' | 'gapReco' | 'gapCompset';
export const HEAT_LABELS: Record<HeatMode, string> = { rate: 'Tarif', occupancy: 'Occupation', forecast: 'Occupation prévue', gapReco: 'Écart à la recommandation', gapCompset: 'Écart au compset' };
export const HEAT_HELP: Record<HeatMode, string> = {
  rate: 'Tarif du plan affiché. Teinte relative au plus bas et au plus haut de la période.',
  occupancy: 'Chambres réservées sur chambres vendables, hôtel entier.',
  forecast: "Occupation finale prévue (médiane), hôtel entier. C'est une estimation.",
  gapReco: '(Tarif − recommandation) ÷ recommandation. Négatif : vendu sous la recommandation.',
  gapCompset: '(Tarif − médiane concurrente) ÷ médiane. Négatif : moins cher que les concurrents.',
};
export const SOURCE_LABELS: Record<Exclude<RateSource, null>, string> = { flowtym: 'saisi dans Flowtym', pms: 'relevé dans le PMS', derived: 'calculé depuis le plan de référence' };
export const WEEKDAYS: Array<[number, string, string]> = [[1, 'L', 'lundi'], [2, 'M', 'mardi'], [3, 'M', 'mercredi'], [4, 'J', 'jeudi'], [5, 'V', 'vendredi'], [6, 'S', 'samedi'], [0, 'D', 'dimanche']];
export const MARKER_LABELS: Record<Marker['kind'], string> = { event: 'Événement', holiday: 'Jour férié', bridge: 'Pont', school: 'Vacances scolaires' };
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const addMonths = (iso: string, n: number) => { const m = Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1 + n; return `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, '0')}-01`; };
const monday = (iso: string) => addDaysIso(iso, -((weekday(iso) + 6) % 7));

export function periodOf(view: CalendarView, anchor: string): { from: string; to: string; label: string } {
  if (view === 'day') return { from: anchor, to: anchor, label: new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${anchor}T00:00:00Z`)) };
  if (view === 'week') { const from = monday(anchor), to = addDaysIso(from, 6); return { from, to, label: `Du ${shortDate(from)} au ${shortDate(to)}` }; }
  const from = `${anchor.slice(0, 7)}-01`;
  if (view === 'month') return { from, to: addDaysIso(addMonths(from, 1), -1), label: monthLabel(from) };
  const to = addDaysIso(addMonths(from, 12), -1);
  return { from, to, label: `${monthLabel(from)} à ${monthLabel(to)}` };
}
export const shiftAnchor = (view: CalendarView, anchor: string, dir: 1 | -1) =>
  view === 'day' ? addDaysIso(anchor, dir) : view === 'week' ? addDaysIso(anchor, 7 * dir) : addMonths(anchor, view === 'month' ? dir : 12 * dir);
export const datesOf = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDaysIso(d, 1)) out.push(d); return out; };
export const shortDate = (iso: string) => iso.split('-').reverse().join('/');
export const span = (from: string, to: string) => from === to ? shortDate(from) : `${shortDate(from)} au ${shortDate(to)}`;
export const pct = (v: number | null | undefined, digits = 0) => v === null || v === undefined ? '—' : `${v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`;
export const signed = (v: number | null | undefined, digits = 0) => v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('fr-FR', { maximumFractionDigits: digits })}`;
export const money = (v: number | null | undefined, currency: string) => formatMoney(v, currency);
export const key = (roomTypeId: string, date: string) => `${roomTypeId}|${date}`;

export const lockFor = (locks: Lock[], roomTypeId: string, ratePlanId: string | null, date: string, today: string) =>
  locks.find((l) => date >= l.stayFrom && date <= l.stayTo && l.weekdays.includes(weekday(date)) && (!l.roomTypeId || l.roomTypeId === roomTypeId) && (!l.ratePlanId || l.ratePlanId === ratePlanId) && (!l.expiresOn || l.expiresOn >= today)) ?? null;

export function restrictionTags(c: Pick<Cell, 'minStay' | 'maxStay' | 'cta' | 'ctd' | 'stop'>): Array<{ text: string; title: string }> {
  const out: Array<{ text: string; title: string }> = [];
  if (c.stop) out.push({ text: 'Fermé', title: 'Vente fermée (stop sell)' });
  if (c.minStay) out.push({ text: `Min ${c.minStay}`, title: `Séjour minimum ${c.minStay} nuits` });
  if (c.maxStay) out.push({ text: `Max ${c.maxStay}`, title: `Séjour maximum ${c.maxStay} nuits` });
  if (c.cta) out.push({ text: 'CTA', title: 'Arrivée interdite (closed to arrival)' });
  if (c.ctd) out.push({ text: 'CTD', title: 'Départ interdit (closed to departure)' });
  return out;
}

export function heatValue(mode: HeatMode, c: Cell | undefined, n: Night | undefined, d: DemandNight | undefined): number | null {
  if (mode === 'occupancy') return d?.occupancyPct ?? null;
  if (mode === 'forecast') return d?.forecastPct ?? null;
  const rate = c?.rate ?? null;
  if (rate === null) return null;
  if (mode === 'rate') return rate;
  const ref = mode === 'gapReco' ? c?.recommendation?.rate : n?.compsetMedian;
  return ref ? (rate - ref) / ref * 100 : null;
}
export const heatText = (mode: HeatMode, v: number | null) => v === null ? '—' : mode === 'rate' ? Math.round(v).toLocaleString('fr-FR') : mode.startsWith('gap') ? `${signed(Math.round(v))} %` : pct(v);
const SEQ = ['bg-violet-50 dark:bg-violet-950/40', 'bg-violet-100 dark:bg-violet-900/50', 'bg-violet-200 dark:bg-violet-800/70', 'bg-violet-300 dark:bg-violet-700', 'bg-violet-400 dark:bg-violet-600'];
const DIV = ['bg-sky-300 dark:bg-sky-700', 'bg-sky-100 dark:bg-sky-900/60', 'bg-white dark:bg-slate-900', 'bg-amber-100 dark:bg-amber-900/50', 'bg-amber-300 dark:bg-amber-700'];
const NONE = 'bg-slate-50 dark:bg-slate-800/40';
export type HeatScale = { color: (v: number | null) => string; legend: Array<{ cls: string; label: string }> };
export function heatScale(mode: HeatMode, values: Array<number | null>): HeatScale {
  const none = { cls: NONE, label: 'Non disponible' };
  if (mode.startsWith('gap')) {
    const at = (v: number) => DIV[v <= -10 ? 0 : v < -3 ? 1 : v <= 3 ? 2 : v < 10 ? 3 : 4];
    return { color: (v) => v === null ? NONE : at(v), legend: [...['−10 % et plus bas', '−10 à −3 %', '±3 %', '+3 à +10 %', '+10 % et plus haut'].map((label, i) => ({ cls: DIV[i], label })), none] };
  }
  const known = values.filter((v): v is number => v !== null);
  const [lo, hi] = mode === 'rate' ? [known.length ? Math.min(...known) : 0, known.length ? Math.max(...known) : 0] : [0, 100];
  if (mode === 'rate' && known.length && lo === hi) return { color: (v) => v === null ? NONE : SEQ[1], legend: [{ cls: SEQ[1], label: `${Math.round(lo).toLocaleString('fr-FR')} sur toute la période` }, none] };
  const step = (hi - lo) / 5 || 1;
  const label = (i: number) => `${Math.round(lo + i * step).toLocaleString('fr-FR')} à ${Math.round(lo + (i + 1) * step).toLocaleString('fr-FR')}${mode === 'rate' ? '' : ' %'}`;
  return { color: (v) => v === null ? NONE : SEQ[Math.max(0, Math.min(4, Math.floor((v - lo) / step)))], legend: [...(known.length || mode !== 'rate' ? SEQ.map((cls, i) => ({ cls, label: label(i) })) : []), none] };
}

export const field = 'h-9 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
export const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400';
export const td = 'px-3 py-2 text-sm text-slate-800 dark:text-slate-200';
export const muted = 'text-xs text-slate-500 dark:text-slate-400';

export const Field: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, hint, className, children }) => (
  <label className={cx('block min-w-0', className)}>
    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">{label}</span>
    {children}
    {hint && <span className={cx('mt-1 block', muted)}>{hint}</span>}
  </label>
);
export const Check: React.FC<{ checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: React.ReactNode }> = ({ checked, onChange, disabled, children }) => (
  <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
    <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span>
  </label>
);
export const WeekdayMask: React.FC<{ value: number[]; onChange: (v: number[]) => void }> = ({ value, onChange }) => (
  <fieldset><legend className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-300">Jours de la semaine</legend>
    <div className="flex gap-1">{WEEKDAYS.map(([d, s, name]) => {
      const on = value.includes(d);
      return <button key={d} type="button" aria-pressed={on} aria-label={name} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d])}
        className={cx('h-9 w-9 rounded-lg border text-sm font-medium focus-visible:outline-2 focus-visible:outline-violet-500', on ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300')}>{s}</button>;
    })}</div></fieldset>
);
export const Alert: React.FC<{ tone?: 'error' | 'info' | 'warning'; children: React.ReactNode }> = ({ tone = 'error', children }) => (
  <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-lg border px-3 py-2 text-sm', { error: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100', info: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200', warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100' }[tone])}>{children}</div>
);
export const freshness = (s: Source | undefined) => !s?.source ? 'source non disponible' : `${s.source}${s.asOf ? `, au ${new Date(s.asOf).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}`;

/** Panneau latéral modal : focus piégé et Échap gérés par l'élément dialog natif. */
export const Drawer: React.FC<{ title: string; subtitle?: React.ReactNode; onClose: () => void; wide?: boolean; footer?: React.ReactNode; children: React.ReactNode }> = ({ title, subtitle, onClose, wide, footer, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}
      className={cx('m-0 ml-auto h-dvh max-h-none w-full bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40 dark:bg-slate-900 dark:text-slate-100', wide ? 'max-w-4xl' : 'max-w-xl')}>
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="min-w-0"><h2 className="text-base font-semibold">{title}</h2>{subtitle && <p className={cx('mt-0.5', muted)}>{subtitle}</p>}</div>
          <button type="button" aria-label="Fermer" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800"><X size={18} /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">{footer}</footer>}
      </div>
    </dialog>
  );
};
export const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
