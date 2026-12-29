import React, { useId, useState } from 'react';
import { FilterX } from 'lucide-react';
import { cx } from '../../components/ui/primitives';
import { smallButton } from '../alerts/ui';
import { COMPARISONS, HORIZONS, resolvePeriod, type ComparisonKey, type HorizonKey } from '../../../supabase/functions/revenue-api/_shared/commandCenter.ts';
import type { Detail, Filter } from './types';

const field = 'h-9 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const Select: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; disabled?: boolean; active?: boolean; className?: string; describedBy?: string }> = ({ label, value, onChange, options, disabled, active, className, describedBy }) => {
  const id = useId();
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">{label}</label>
      <select id={id} value={value} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} className={cx(field, 'w-full', active && 'border-violet-500 ring-1 ring-violet-500 dark:border-violet-400')}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </div>
  );
};
export type View = { horizon: HorizonKey; from: string; to: string; compare: ComparisonKey };
export const NO_FILTER: Filter = { roomTypeId: '', segment: '', channel: '' };
const HORIZON_LIST = Object.entries(HORIZONS) as Array<[HorizonKey, string]>;

export const Toolbar: React.FC<{ view: View; today: string; filter: Filter; options: Detail['options'] | null; onView: (v: View) => void; onFilter: (f: Filter) => void }> = ({ view, today, filter, options, onView, onFilter }) => {
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null), [error, setError] = useState<string | null>(null);
  const explainId = useId(), custom = draft !== null || view.horizon === 'custom', dates = draft ?? { from: view.from, to: view.to };
  const pick = (h: HorizonKey) => {
    setError(null);
    if (h === 'custom') { const p = resolvePeriod(view.horizon, today, view.from, view.to); setDraft(p.ok ? { from: p.value.from, to: p.value.to } : { from: today, to: today }); return; }
    setDraft(null); onView({ ...view, horizon: h, from: '', to: '' });
  };
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const p = resolvePeriod('custom', today, dates.from, dates.to);
    if (p.ok === false) { setError(p.error); return; }
    setError(null); setDraft(null); onView({ ...view, horizon: 'custom', ...dates });
  };
  const set = (k: keyof Filter) => (v: string) => onFilter({ ...filter, [k]: v }), any = Object.values(filter).some(Boolean);
  return (
    <div className="space-y-3">
      <div className="hidden lg:block">
        <div role="group" aria-label="Horizon" className="flex gap-1 border-b border-slate-200 dark:border-slate-800">
          {HORIZON_LIST.map(([k, l]) => { const on = custom ? k === 'custom' : view.horizon === k; return (
            <button key={k} type="button" aria-pressed={on} onClick={() => pick(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500',
              on ? 'border-violet-600 text-violet-800 dark:border-violet-400 dark:text-violet-200' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{l}</button>); })}
        </div>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-6 lg:flex">
        <Select className="md:col-span-3 lg:hidden" label="Horizon" value={custom ? 'custom' : view.horizon} onChange={(v) => pick(v as HorizonKey)} options={HORIZON_LIST} />
        <Select className="md:col-span-3 lg:w-64" label="Comparer à" describedBy={explainId} value={view.compare} onChange={(v) => onView({ ...view, compare: v as ComparisonKey })} options={(Object.keys(COMPARISONS) as ComparisonKey[]).map((k) => [k, COMPARISONS[k].label])} />
        <Select className="md:col-span-2 lg:w-44" label="Typologie" disabled={!options} active={!!filter.roomTypeId} value={filter.roomTypeId} onChange={set('roomTypeId')} options={[['', 'Toutes'], ...(options?.roomTypes ?? []).map((t) => [t.id, t.name] as [string, string])]} />
        <Select className="md:col-span-2 lg:w-40" label="Segment" disabled={!options} active={!!filter.segment} value={filter.segment} onChange={set('segment')} options={[['', 'Tous'], ...(options?.segments ?? []).map((s) => [s, s] as [string, string])]} />
        <Select className="md:col-span-2 lg:w-44" label="Canal" disabled={!options} active={!!filter.channel} value={filter.channel} onChange={set('channel')} options={[['', 'Tous'], ...(options?.channels ?? []).map((s) => [s, s] as [string, string])]} />
        {any && <button type="button" onClick={() => onFilter(NO_FILTER)} className={cx(smallButton, 'h-9 justify-center md:col-span-2')}><FilterX size={15} aria-hidden />Effacer les filtres</button>}
      </div>
      {custom && (
        <form onSubmit={apply} className="flex flex-wrap items-end gap-3">
          {(['from', 'to'] as const).map((k) => (
            <label key={k} className="text-xs font-medium text-slate-600 dark:text-slate-300">{k === 'from' ? 'Première nuit' : 'Dernière nuit'}
              <input type="date" required value={dates[k]} aria-invalid={!!error} onChange={(e) => { setError(null); setDraft({ ...dates, [k]: e.target.value }); }} className={cx(field, 'mt-1 block tabular-nums')} /></label>
          ))}
          <button type="submit" disabled={!draft} className={cx(smallButton, 'h-9')}>Appliquer</button>
          {error && <p role="alert" className="w-full text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        </form>
      )}
      <p id={explainId} className="max-w-[120ch] text-xs leading-relaxed text-slate-500 dark:text-slate-400">{COMPARISONS[view.compare].explain}</p>
    </div>
  );
};
