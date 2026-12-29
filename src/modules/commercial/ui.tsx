/** Petits éléments communs aux écrans Groupes, Budget et Portefeuille. */
import React, { useId } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { buttonClass, cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';

const cache = new Map<string, Intl.NumberFormat>();
const fmt = (key: string, options: Intl.NumberFormatOptions) => {
  let f = cache.get(key);
  if (!f) { f = new Intl.NumberFormat('fr-FR', { signDisplay: 'negative', ...options } as Intl.NumberFormatOptions); cache.set(key, f); }
  return f;
};
export const DASH = '–';
type N = number | null | undefined;
export const num = (v: N, digits = 0) => v === null || v === undefined ? DASH : fmt(`n${digits}`, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const money = (v: N, currency = 'EUR', digits = 0) => v === null || v === undefined ? DASH : fmt(`m${currency}${digits}`, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const pct = (v: N, digits = 1) => v === null || v === undefined ? DASH : `${num(v, digits)} %`;
export const signed = (v: N, format: (n: number) => string) => v === null || v === undefined ? DASH : `${v > 0 ? '+' : ''}${format(v)}`;
export const dateFr = (iso: string | null | undefined, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('fr-FR', { ...options, ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) }) : DASH;
export const dayFr = (iso: string) => dateFr(iso, { weekday: 'short', day: '2-digit', month: '2-digit' });
export const monthFr = (iso: string) => dateFr(iso, { month: 'short', year: 'numeric' });
export const dateTimeFr = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : DASH;
/** « 1 234,5 » ou « 1234.5 » → 1234.5 ; vide → null ; illisible → NaN. */
export const toNumber = (v: string): number | null => {
  const s = v.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  return s === '' ? null : /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? Number(s) : NaN;
};
export const variationTone = (v: N) => v === null || v === undefined || Math.abs(v) < 0.005 ? '!text-slate-600 dark:!text-slate-300' : v > 0 ? '!text-emerald-700 dark:!text-emerald-300' : '!text-rose-700 dark:!text-rose-300';

export const inputClass = 'h-9 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:bg-slate-50 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800/60';
export const Field: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: (props: { id: string; 'aria-describedby'?: string; className: string }) => React.ReactNode }> = ({ label, hint, className, children }) => {
  const id = useId();
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-h` : undefined, className: inputClass })}
      {hint && <p id={`${id}-h`} className="mt-1 text-xs leading-snug text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
};

export const table = {
  wrap: 'relative w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-violet-500',
  table: 'w-full border-collapse text-sm tabular-nums',
  th: 'whitespace-nowrap border-b border-slate-200 px-3 py-2 text-right text-xs font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400',
  thLeft: 'whitespace-nowrap border-b border-slate-200 px-3 py-2 text-left text-xs font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400',
  td: 'whitespace-nowrap border-b border-slate-100 px-3 py-2 text-right text-slate-700 dark:border-slate-800 dark:text-slate-200',
  rowHead: 'whitespace-nowrap border-b border-slate-100 px-3 py-2 text-left font-medium text-slate-900 dark:border-slate-800 dark:text-white',
  total: 'bg-slate-50 font-semibold dark:bg-slate-800/50',
};
/** Tableau dans son propre conteneur défilant, atteignable au clavier. */
export const ScrollTable: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className={table.wrap} role="region" aria-label={label} tabIndex={0}><table className={table.table}>{children}</table></div>
);

export const Notice: React.FC<{ tone?: 'info' | 'warning' | 'error'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div role={tone === 'error' ? 'alert' : undefined} className={cx('flex items-start gap-2 rounded-xl border px-3 py-2 text-sm leading-snug',
    tone === 'info' && 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200',
    tone === 'warning' && 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
    tone === 'error' && 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200')}>
    {tone === 'info' ? <Info size={16} className="mt-0.5 shrink-0" aria-hidden /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />}
    <div className="min-w-0">{children}</div>
  </div>
);
export const LoadError: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <Panel><EmptyState icon={<AlertTriangle size={18} />} title="Lecture impossible" description={message} action={<button type="button" className={buttonClass.secondary} onClick={onRetry}>Réessayer</button>} /></Panel>
);
export const LoadingBlock: React.FC<{ label: string }> = ({ label }) => (
  <div role="status" className="space-y-3"><span className="sr-only">{label}</span><Skeleton className="h-24 w-full" /><Skeleton className="h-72 w-full" /></div>
);
/** Choix exclusif, au clavier par Tab puis Entrée ; l'état est annoncé (aria-pressed). */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ id: T; label: string; disabled?: boolean; title?: string }>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} disabled={o.disabled} title={o.title} onClick={() => onChange(o.id)}
          className={cx('whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50',
            value === o.id ? 'bg-white text-violet-800 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:text-violet-200 dark:ring-slate-700' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{o.label}</button>
      ))}
    </div>
  );
}
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Action impossible';
