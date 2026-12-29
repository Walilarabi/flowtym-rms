/** Briques d'interface et formats du module Stratégies & restrictions. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { buttonClass, cx, EmptyState, Skeleton } from '../../components/ui/primitives';
import type { Loadable } from '../api';
import type { Range } from './types';

// ------------------------------------------------------------------ formats
export const DASH = '—';
export const num = (v: number | null | undefined, digits = 0) => v === null || v === undefined ? DASH : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(v);
export const money = (v: number | null | undefined, currency = 'EUR', digits?: number) => v === null || v === undefined ? DASH
  : new Intl.NumberFormat('fr-FR', { style: 'currency', currency, minimumFractionDigits: digits ?? (Number.isInteger(v) ? 0 : 2), maximumFractionDigits: digits ?? 2 }).format(v);
export const signed = (v: number | null | undefined, format: (n: number) => string) => v === null || v === undefined ? DASH : v === 0 ? format(0) : `${v > 0 ? '+' : '−'}${format(Math.abs(v))}`;
export const pct = (v: number | null | undefined, digits = 1) => v === null || v === undefined ? DASH : `${num(v, digits)} %`;
export const rangeText = (r: Range | null | undefined, format: (n: number) => string) => r ? `de ${signed(r.low, format)} à ${signed(r.high, format)}` : DASH;
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
export const day = (d: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }).format(utc(d));
export const dateFr = (d: string | null) => d ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(utc(d)) : DASH;
export const instant = (iso: string | null | undefined, timeZone?: string) => iso ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso)) : DASH;
/** Lundi d'abord ; valeurs 0 = dimanche … 6 = samedi, comme la base. */
export const WEEKDAYS = [[1, 'lun.'], [2, 'mar.'], [3, 'mer.'], [4, 'jeu.'], [5, 'ven.'], [6, 'sam.'], [0, 'dim.']] as const;
export const weekdaysText = (w: number[] | null) => w ? WEEKDAYS.filter(([d]) => w.includes(d)).map(([, l]) => l).join(' ') : 'tous les jours';
export const periodText = (a: string | null, b: string | null) => a ? a === b ? dateFr(a) : `du ${dateFr(a)} au ${dateFr(b)}` : 'sans limite de dates';

/** Saisie française : virgule décimale et signe moins typographique. '' = vide (null), NaN = illisible. */
export const parseNumber = (s: string): number | null => {
  const t = s.trim().replace(/[\s\u202f\u00a0]/g, '').replace(',', '.').replace('−', '-');
  return t === '' ? null : /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
};
export const numberText = (v: number | null | undefined) => v === null || v === undefined ? '' : String(v).replace('.', ',');

// ------------------------------------------------------------------ champs
export const inputClass = 'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-violet-500 focus:outline-2 focus:outline-violet-500 disabled:bg-slate-50 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-900';
export const Field: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: (id: string, describedBy?: string) => React.ReactNode }> = ({ label, hint, className, children }) => {
  const id = useId();
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">{label}</label>
      {children(id, hint ? `${id}-h` : undefined)}
      {hint && <p id={`${id}-h`} className="mt-1 text-xs leading-snug text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
};
export const TextField: React.FC<{ label: string; value: string; onChange: (v: string) => void; hint?: React.ReactNode; type?: 'text' | 'date'; numeric?: boolean; min?: string; max?: string; required?: boolean; className?: string; maxLength?: number }> =
  ({ label, value, onChange, hint, type = 'text', numeric, min, max, required, className, maxLength }) => (
    <Field label={label} hint={hint} className={className}>{(id, d) => (
      <input id={id} aria-describedby={d} type={type} inputMode={numeric ? 'decimal' : undefined} value={value} min={min} max={max} required={required} maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)} className={cx(inputClass, (numeric || type === 'date') && 'tabular-nums')} />
    )}</Field>
  );
export const SelectField: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string; disabled?: boolean }>; hint?: React.ReactNode; className?: string }> =
  ({ label, value, onChange, options, hint, className }) => (
    <Field label={label} hint={hint} className={className}>{(id, d) => (
      <select id={id} aria-describedby={d} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
    )}</Field>
  );
export const WeekdayField: React.FC<{ value: number[]; onChange: (v: number[]) => void }> = ({ value, onChange }) => (
  <fieldset>
    <legend className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-300">Jours concernés (aucun coché : tous)</legend>
    <div className="flex flex-wrap gap-x-3 gap-y-1.5">
      {WEEKDAYS.map(([d, l]) => (
        <label key={d} className="inline-flex items-center gap-1.5 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" className="h-4 w-4 accent-violet-600" checked={value.includes(d)} onChange={(e) => onChange(e.target.checked ? [...value, d] : value.filter((x) => x !== d))} />{l}
        </label>
      ))}
    </div>
  </fieldset>
);

// ------------------------------------------------------------------ messages, chargement
export const Notice: React.FC<{ tone?: 'warning' | 'error' | 'info'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div role={tone === 'error' ? 'alert' : undefined} className={cx('flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed', {
    info: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200',
    warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
    error: 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200',
  }[tone])}>
    {tone !== 'info' && <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />}
    <div className="min-w-0">{children}</div>
  </div>
);
export function Loaded<T>({ state, children, lines = 4 }: { state: Loadable<T>; children: (data: T) => React.ReactNode; lines?: number }) {
  if (state.error) return <EmptyState compact icon={<AlertTriangle size={18} />} title="Lecture impossible" description={state.error} action={<button type="button" className={buttonClass.secondary} onClick={state.reload}>Réessayer</button>} />;
  if (!state.data) return <div role="status" aria-label="Chargement" className="space-y-2">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-9" />)}</div>;
  return <div aria-busy={state.loading} className={cx('min-w-0 transition-opacity', state.loading && 'opacity-60')}>{children(state.data)}</div>;
}
/** Exécute une écriture : un seul envoi à la fois, erreur affichée sur place. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), running = useRef(false);
  const run = async (fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Action impossible'); } finally { running.current = false; setBusy(false); }
  };
  return { busy, error, setError, run };
}
export const Busy: React.FC<{ on: boolean }> = ({ on }) => on ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null;

/** Fenêtre modale native : focus piégé, Échap ferme, retour du focus au déclencheur. */
export const Dialog: React.FC<{ title: string; subtitle?: React.ReactNode; onClose: () => void; wide?: boolean; children: React.ReactNode }> = ({ title, subtitle, onClose, wide, children }) => {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => { d?.close(); }; }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={cx('m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', wide ? 'max-w-4xl' : 'max-w-xl')}>
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-100 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="min-w-0"><h2 id={id} className="text-base font-semibold">{title}</h2>{subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}</div>
        <button type="button" aria-label="Fermer" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800"><X size={16} /></button>
      </header>
      <div className="p-5">{children}</div>
    </dialog>
  );
};

// ------------------------------------------------------------------ tableaux
export const TableWrap: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({ label, className, children }) => (
  <div role="region" aria-label={label} tabIndex={0} className={cx('relative w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-violet-500', className)}><table className="w-full border-collapse text-sm">{children}</table></div>
);
export const Th: React.FC<{ right?: boolean; children?: React.ReactNode }> = ({ right, children }) => (
  <th scope="col" className={cx('whitespace-nowrap border-b border-slate-200 px-3 py-2 first:pl-5 last:pr-5 text-xs font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400', right ? 'text-right' : 'text-left')}>{children}</th>
);
export const Td: React.FC<{ right?: boolean; className?: string; title?: string; children?: React.ReactNode }> = ({ right, className, title, children }) => (
  <td title={title} className={cx('border-b border-slate-100 px-3 py-2 align-top first:pl-5 last:pr-5 dark:border-slate-800', right && 'whitespace-nowrap text-right tabular-nums', className)}>{children}</td>
);
export const RowTh: React.FC<{ children: React.ReactNode }> = ({ children }) => <th scope="row" className="border-b border-slate-100 px-3 py-2 first:pl-5 text-left align-top font-medium dark:border-slate-800">{children}</th>;
export const muted = 'text-xs text-slate-500 dark:text-slate-400';
