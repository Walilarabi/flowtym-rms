/** Briques communes aux blocs du centre de commande. */
import React, { useState } from 'react';
import { AlertTriangle, ChartNoAxesColumn, RotateCw, Table2 } from 'lucide-react';
import { cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';
import { smallButton } from '../alerts/ui';
import type { Block } from './useBlock';

/** Rôles de couleur, validés en clair et en sombre : vendu, prévision, en retrait, contexte. */
export const chartVars = '[--cc-grid:#e2e8f0] [--cc-ink:#64748b] [--cc-sold:#0d9488] [--cc-fc:#7c3aed] [--cc-loss:#c2410c] [--cc-ref:#475569] [--cc-surface:#ffffff] dark:[--cc-grid:#2e384f] dark:[--cc-ink:#98a6bd] dark:[--cc-fc:#8b5cf6] dark:[--cc-loss:#ea580c] dark:[--cc-ref:#bcc6d6] dark:[--cc-surface:#1c2231]';
export const axis = { tick: { fontSize: 12, fill: 'var(--cc-ink)' }, tickLine: false } as const;
/** Au-delà, une barre par nuit devient illisible : regroupement par semaine calendaire. */
export const MAX_DAILY = 62;
export function byWeek<T extends { date: string }>(nights: T[]): T[][] {
  const weeks: T[][] = [];
  for (const n of nights) { if (!weeks.length || new Date(`${n.date}T00:00:00Z`).getUTCDay() === 1) weeks.push([]); weeks[weeks.length - 1].push(n); }
  return weeks;
}

/** Graduations rondes contenant zéro et des chambres entières. */
export function niceTicks(low: number, high: number): number[] {
  const span = Math.max(1, high - low), raw = span / 5, k = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * k).find((s) => s >= raw) as number), a = Math.floor(low / step), b = Math.ceil(high / step);
  return Array.from({ length: b - a + 1 }, (_, i) => (a + i) * step);
}

export const table = {
  wrap: 'relative w-full overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500',
  table: 'w-full border-collapse text-sm tabular-nums text-slate-800 dark:text-slate-200',
  th: 'sticky top-0 z-[1] whitespace-nowrap border-b border-slate-200 bg-white px-3 py-2 text-right align-bottom text-xs font-medium text-slate-500 first:pl-5 first:text-left last:pr-5 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400',
  row: 'whitespace-nowrap border-b border-slate-100 px-3 py-1.5 text-left font-medium first:pl-5 dark:border-slate-800',
  td: 'whitespace-nowrap border-b border-slate-100 px-3 py-1.5 text-right last:pr-5 dark:border-slate-800',
};
export const ScrollTable: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({ label, className, children }) => (
  <div className={cx(table.wrap, className)} tabIndex={0} role="region" aria-label={label}><table className={table.table}>{children}</table></div>
);

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ id: T; label: React.ReactNode; name?: string; disabled?: boolean }>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} aria-label={o.name} title={o.name} disabled={o.disabled} onClick={() => onChange(o.id)}
          className={cx('inline-flex min-h-7 items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50',
            value === o.id ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-600 dark:text-white' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{o.label}</button>
      ))}
    </div>
  );
}
export const Legend: React.FC<{ items: Array<{ label: string; mark: string }> }> = ({ items }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
    {items.map((i) => <li key={i.label} className="flex items-center gap-1.5"><span aria-hidden className={cx('inline-block shrink-0', i.mark)} />{i.label}</li>)}
  </ul>
);
export const TipBox: React.FC<{ title: string; rows: Array<[string, string]> }> = ({ title, rows }) => (
  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-md dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
    <p className="mb-1 font-semibold text-slate-900 dark:text-white">{title}</p>
    <dl className="space-y-0.5">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-6"><dt>{k}</dt><dd className="font-semibold tabular-nums text-slate-900 dark:text-white">{v}</dd></div>)}</dl>
  </div>
);
/** Bloc avec bascule graphique / tableau : le tableau porte les mêmes valeurs. */
export const ChartPanel: React.FC<{ title: string; subtitle?: React.ReactNode; tools?: React.ReactNode; stale?: boolean; className?: string; chart: React.ReactNode; table: React.ReactNode }> = ({ title, subtitle, tools, stale, className, chart, table: rows }) => {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <Panel className={className} bodyClassName="p-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4">
        <div className="min-w-0 max-w-full flex-1 basis-52"><h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>{subtitle && <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{subtitle}</p>}</div>
        <div className="flex flex-wrap items-center gap-2">{tools}
          <Choice label={`Affichage : ${title}`} value={view} onChange={setView} options={[{ id: 'chart', label: <ChartNoAxesColumn size={15} aria-hidden />, name: 'Graphique' }, { id: 'table', label: <Table2 size={15} aria-hidden />, name: 'Tableau' }]} /></div>
      </div>
      <div className={cx(chartVars, 'mt-3 transition-opacity', stale && 'opacity-50')} aria-busy={stale}>{view === 'chart' ? <div className="px-5 pb-4">{chart}</div> : rows}</div>
    </Panel>
  );
};
export const BlockError: React.FC<{ title: string; message: string; onRetry: () => void; className?: string }> = ({ title, message, onRetry, className }) => (
  <Panel title={title} className={className}><div role="alert"><EmptyState compact icon={<AlertTriangle size={18} />} title="Chargement impossible" description={message}
    action={<button type="button" onClick={onRetry} className={smallButton}><RotateCw size={14} />Réessayer</button>} /></div></Panel>
);
export const BlockLoading: React.FC<{ title: string; lines?: number; height?: string; className?: string }> = ({ title, lines = 0, height = 'h-56', className }) => (
  <Panel title={title} className={className}><div role="status"><span className="sr-only">Chargement : {title}</span>{lines ? <div className="space-y-3">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-9" />)}</div> : <Skeleton className={height} />}</div></Panel>
);
/** État commun d'un bloc : erreur, attente, puis contenu (le précédent reste affiché, estompé). */
export function BlockGate<T>({ block, title, lines, height, className, children }: { block: Block<T>; title: string; lines?: number; height?: string; className?: string; children: (data: T, stale: boolean) => React.ReactNode }) {
  if (block.error) return <BlockError title={title} message={block.error} onRetry={block.reload} className={className} />;
  if (!block.data) return <BlockLoading title={title} lines={lines} height={height} className={className} />;
  return <>{children(block.data, block.stale)}</>;
}
export const Missing: React.FC<{ reason: string | null | undefined; compact?: boolean }> = ({ reason, compact }) => (
  <span className="block"><span className={cx('font-medium text-slate-500 dark:text-slate-400', compact ? 'text-xs' : 'text-sm')}>Indisponible</span>{reason && <span className="mt-0.5 block max-w-prose text-xs font-normal leading-snug text-slate-500 dark:text-slate-400">{reason}</span>}</span>
);
