import React, { useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Panel, cx } from '../../components/ui/primitives';
import type { Night } from './types';
import { day, rooms1, shortDay } from './format';

type Point = { key: string; label: string; nights: number; band: [number, number] | null; p50: number | null; otb: number | null; expected: number | null; lastYear: number | null; capacity: number | null };
const mean = (v: Array<number | null>) => (v.length && v.every((x) => x !== null) ? (v as number[]).reduce((a, b) => a + b, 0) / v.length : null);
function point(list: Night[]): Point {
  const lo = mean(list.map((n) => n.p10)), hi = mean(list.map((n) => n.p90));
  return {
    key: list[0].date, nights: list.length,
    label: list.length === 1 ? day(list[0].date) : `${shortDay(list[0].date)} au ${day(list[list.length - 1].date)}`,
    band: lo === null || hi === null ? null : [lo, hi], p50: mean(list.map((n) => n.p50)), otb: mean(list.map((n) => n.onTheBooks)), expected: mean(list.map((n) => n.expectedOnTheBooks)),
    lastYear: mean(list.map((n) => n.lastYear?.rooms ?? null)), capacity: mean(list.map((n) => n.capacity)),
  };
}
const SERIES = [
  { key: 'p50', label: 'Prévision (P50)', swatch: 'h-0.5 bg-(--fc-p50)' },
  { key: 'band', label: 'Fourchette P10 à P90', swatch: 'h-3 rounded-sm bg-(--fc-p50) opacity-20' },
  { key: 'otb', label: 'Carnet', swatch: 'h-0.5 bg-(--fc-otb)' },
  { key: 'expected', label: 'Carnet attendu après annulations', swatch: 'border-t-2 border-dashed border-(--fc-otb)' },
  { key: 'lastYear', label: 'N-1 (364 jours avant)', swatch: 'border-t-2 border-dotted border-(--fc-ref)' },
  { key: 'capacity', label: 'Capacité vendable', swatch: 'h-px bg-(--fc-ref)' },
] as const;

const Tip: React.FC<{ active?: boolean; payload?: Array<{ payload: Point }> }> = ({ active, payload }) => {
  const p = active ? payload?.[0]?.payload : null;
  if (!p) return null;
  const line = (label: string, v: string) => <div className="flex justify-between gap-6"><dt>{label}</dt><dd className="font-semibold tabular-nums text-slate-900 dark:text-white">{v}</dd></div>;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 shadow-md dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
      <p className="mb-1 font-semibold text-slate-900 dark:text-white">{p.label}</p>
      <dl className="space-y-0.5">
        {line('Prévision', rooms1(p.p50))}{line('Fourchette', p.band ? `${rooms1(p.band[0])} à ${rooms1(p.band[1])}` : 'indisponible')}{line('Carnet', rooms1(p.otb))}{line('Carnet attendu', rooms1(p.expected))}{line('N-1', rooms1(p.lastYear))}{line('Capacité', rooms1(p.capacity))}
      </dl>
    </div>
  );
};

export const ForecastChart: React.FC<{ nights: Night[] }> = ({ nights }) => {
  const [choice, setChoice] = useState<'night' | 'week' | null>(null);
  const grain = choice ?? (nights.length > 120 ? 'week' : 'night');
  const data = useMemo(() => {
    if (grain === 'night') return nights.map((n) => point([n]));
    // Semaines calendaires : un regroupement par 7 nuits lisse le rythme hebdomadaire.
    const weeks: Night[][] = [];
    nights.forEach((n) => { const monday = new Date(`${n.date}T00:00:00Z`).getUTCDay() === 1; if (!weeks.length || monday) weeks.push([]); weeks[weeks.length - 1].push(n); });
    return weeks.map(point);
  }, [nights, grain]);
  const max = Math.max(1, ...data.map((d) => d.capacity ?? 0), ...data.map((d) => d.otb ?? 0));
  const unit = grain === 'week' ? 'moyenne par nuit de chaque semaine' : 'par nuit';
  return (
    <Panel title="Chambres vendues" subtitle={`Chambres, ${unit}. Le détail chiffré est dans le tableau par nuit.`}
      actions={<div role="group" aria-label="Regroupement du graphique" className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
        {([['night', 'Nuit'], ['week', 'Semaine']] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={grain === k} onClick={() => setChoice(k)}
            className={cx('rounded-md px-2.5 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-violet-500', grain === k ? 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200' : 'text-slate-600 dark:text-slate-300')}>{l}</button>
        ))}
      </div>}>
      <div className="[--fc-grid:#e2e8f0] [--fc-ink:#64748b] [--fc-otb:#0d9488] [--fc-p50:#7c3aed] [--fc-ref:#64748b] dark:[--fc-grid:#1e293b] dark:[--fc-ink:#94a3b8] dark:[--fc-p50:#8b5cf6] dark:[--fc-ref:#94a3b8]">
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
          {SERIES.map((s) => <li key={s.key} className="flex items-center gap-1.5"><span aria-hidden className={cx('inline-block w-4', s.swatch)} />{s.label}</li>)}
        </ul>
        <div className="h-72 w-full" role="img" aria-label={`Prévision du ${day(nights[0].date)} au ${day(nights[nights.length - 1].date)}, ${unit}. Valeurs dans le tableau par nuit.`}>
          <ResponsiveContainer>
            <ComposedChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--fc-grid)" />
              <XAxis dataKey="key" tickFormatter={shortDay} tick={{ fontSize: 12, fill: 'var(--fc-ink)' }} tickLine={false} axisLine={{ stroke: 'var(--fc-grid)' }} minTickGap={36} />
              <YAxis domain={[0, Math.ceil(max / 10) * 10]} allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--fc-ink)' }} tickLine={false} axisLine={false} width={36} />
              <Tooltip content={<Tip />} cursor={{ stroke: 'var(--fc-ref)', strokeWidth: 1 }} />
              <Area dataKey="band" stroke="none" fill="var(--fc-p50)" fillOpacity={0.16} isAnimationActive={false} />
              <Line dataKey="capacity" stroke="var(--fc-ref)" strokeWidth={1} dot={false} isAnimationActive={false} />
              <Line dataKey="lastYear" stroke="var(--fc-ref)" strokeWidth={1.5} strokeDasharray="1 4" strokeLinecap="round" dot={false} isAnimationActive={false} />
              <Line dataKey="expected" stroke="var(--fc-otb)" strokeWidth={1.5} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
              <Line dataKey="otb" stroke="var(--fc-otb)" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line dataKey="p50" stroke="var(--fc-p50)" strokeWidth={2} dot={data.length === 1} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {grain === 'week' && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">La fourchette hebdomadaire est la moyenne des bornes de chaque nuit : elle est plus large que l’incertitude réelle sur le total de la semaine.</p>}
      </div>
    </Panel>
  );
};
