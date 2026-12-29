/** Briques d'interface partagées par Alertes, Revenue Meeting et Automatisation. */
import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, RotateCw, X } from 'lucide-react';
import { Badge, buttonClass, cx, EmptyState, Panel, Skeleton, type Tone } from '../../components/ui/primitives';
import { NAV_GROUPS, type NavTab } from '../../components/layout/Sidebar';

const day = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
const dayYear = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const stamp = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fmtDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));
export const fmtDate = (iso: string) => dayYear.format(new Date(`${iso}T00:00:00Z`));
export const fmtStamp = (iso: string | null | undefined) => iso ? stamp.format(new Date(iso)) : 'inconnue';
export const fmtNumber = (v: number | null | undefined, digits = 0) => v === null || v === undefined ? 'n. d.' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits === 2 ? 2 : 0 }).format(v);
export const fmtSigned = (v: number | null | undefined, digits = 0, unit = '') => {
  if (v === null || v === undefined) return 'n. d.';
  // Arrondi d'abord : ni « -0 » ni « +0 ».
  const x = Math.round(v * 10 ** digits) / 10 ** digits || 0;
  return `${x > 0 ? '+' : ''}${fmtNumber(x, digits)}${unit}`;
};
export const fmtRange = (from: string, to: string | null) => to && to !== from ? `du ${fmtDay(from)} au ${fmtDay(to)}` : `du ${fmtDay(from)}`;
export const fmtMoney = (v: number | null | undefined, currency: string, digits = 0) => v === null || v === undefined ? 'n. d.' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: currency.trim(), maximumFractionDigits: digits }).format(v);

const NAV_LABELS = new Map<string, string>(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.label] as const)));
export const navLabel = (tab: string) => NAV_LABELS.get(tab) ?? null;
export const asNavTab = (tab: string): NavTab | null => NAV_LABELS.has(tab) ? tab as NavTab : null;

export type Priority = 'critique' | 'haute' | 'moyenne' | 'information';
export const PRIORITIES: Record<Priority, { label: string; plural: string; tone: Tone; bar: string }> = {
  critique: { label: 'Critique', plural: 'critiques', tone: 'negative', bar: 'bg-rose-600' }, haute: { label: 'Haute', plural: 'hautes', tone: 'warning', bar: 'bg-amber-500' },
  moyenne: { label: 'Moyenne', plural: 'moyennes', tone: 'accent', bar: 'bg-violet-500' }, information: { label: 'Information', plural: 'informations', tone: 'neutral', bar: 'bg-slate-400' },
};
export const PriorityBadge: React.FC<{ value: string }> = ({ value }) => { const p = PRIORITIES[value as Priority] ?? PRIORITIES.information; return <Badge tone={p.tone}>{p.label}</Badge>; };

const field = 'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
export const inputClass = `block w-full ${field}`;
export const selectClass = `max-w-full ${field}`;
export const dangerButton = 'inline-flex items-center gap-2 rounded-xl bg-rose-700 px-3 py-2 text-sm font-semibold text-white transition hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 disabled:cursor-not-allowed disabled:opacity-50';
export const smallButton = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800';

export const Field: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: (id: string, hintId: string | undefined) => React.ReactNode }> = ({ label, hint, className, children }) => {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
      {children(id, hint ? `${id}-h` : undefined)}
      {hint && <p id={`${id}-h`} className="mt-1 text-xs leading-snug text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
};

/** Boîte de dialogue native : focus piégé, Échap et retour du focus gérés par le navigateur. */
export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; error?: string | null }> = ({ title, onClose, children, footer, wide, error }) => {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={cx('m-auto max-h-[90vh] w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', wide ? 'max-w-3xl' : 'max-w-lg')}>
      <div className="flex max-h-[90vh] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <h2 id={id} className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:bg-slate-800"><X size={18} /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {error && <p role="alert" className="border-t border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">{error}</p>}
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">{footer}</footer>}
      </div>
    </dialog>
  );
};

export const LoadingPanel: React.FC<{ label: string }> = ({ label }) => (
  <Panel><div role="status" className="space-y-3"><span className="sr-only">{label}</span><Skeleton className="h-5 w-1/3" /><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div></Panel>
);
export const ErrorPanel: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <Panel><div role="alert"><EmptyState icon={<AlertTriangle size={18} />} title="Chargement impossible" description={message}
    action={<button type="button" onClick={onRetry} className={buttonClass.secondary}><RotateCw size={15} />Réessayer</button>} /></div></Panel>
);
export const Notice: React.FC<{ tone?: 'info' | 'warning' | 'danger'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div className={cx('rounded-xl border px-4 py-3 text-sm leading-relaxed', tone === 'danger' ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100'
    : tone === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100' : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300')}>{children}</div>
);
/** Lance une action. L'erreur va aussi dans `error` : une boîte de dialogue ouverte masque les notifications. */
export function useAction(showToast: (m: string) => void) {
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState<string | null>(null);
  const run = async (task: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true); setError(null);
    try { await task(); if (done) showToast(done); return true; }
    catch (e) { const m = e instanceof Error ? e.message : 'Action impossible'; setError(m); showToast(m); return false; }
    finally { setBusy(false); }
  };
  return { busy, run, error, clearError: () => setError(null) };
}
export const th = 'px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400';
export const td = 'px-3 py-2 text-sm text-slate-800 dark:text-slate-200';
