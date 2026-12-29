import React, { useMemo } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { capital, dayShort, dayTick, num, pct, signedNum } from './format';
import { axis, byWeek, ChartPanel, Legend, MAX_DAILY, niceTicks, ScrollTable, table as t, TipBox } from './kit';
import type { CommandNight, Overview } from './types';

type Point = { key: string; label: string; sold: number | null; band: [number, number] | null; p50: number | null; ly: number | null; capacity: number | null };
const mean = (v: Array<number | null>) => v.length && v.every((x) => x !== null) ? (v as number[]).reduce((a, b) => a + b, 0) / v.length : null;
/** Carnet N-1 au même délai ; réalisé N-1 pour une nuit passée. */
export const sameLead = (n: CommandNight) => n.past ? n.lastYear?.rooms ?? null : n.sameLeadRooms;
const point = (l: CommandNight[]): Point => {
  const ahead = l.filter((n) => !n.past), lo = mean(ahead.map((n) => n.p10)), hi = mean(ahead.map((n) => n.p90));
  return { key: l[0].date, label: l.length === 1 ? capital(dayShort(l[0].date)) : `${dayTick(l[0].date)} au ${dayTick(l[l.length - 1].date)}`, sold: mean(l.map((n) => n.rooms)), band: ahead.length < l.length || lo === null || hi === null ? null : [lo, hi], p50: ahead.length < l.length ? null : mean(l.map((n) => n.p50)), ly: mean(l.map(sameLead)), capacity: mean(l.map((n) => n.capacity)) };
};
export const NightChart: React.FC<{ data: Overview; stale: boolean; className?: string }> = ({ data: o, stale, className }) => {
  const weekly = o.nights.length > MAX_DAILY, points = useMemo(() => weekly ? byWeek(o.nights).map(point) : o.nights.map((n) => point([n])), [o.nights, weekly]);
  const r1 = (v: number | null) => v === null ? 'indisponible' : num(v, weekly ? 1 : Number.isInteger(v) ? 0 : 1);
  const has = { fc: points.some((p) => p.p50 !== null), ly: points.some((p) => p.ly !== null) }, max = Math.max(1, ...points.map((p) => Math.max(p.capacity ?? 0, p.sold ?? 0, p.ly ?? 0)));
  const ticks = niceTicks(0, max), lyGap = o.nights.filter((n) => sameLead(n) === null).length;
  const past = o.position.pastNights > 0 && o.position.futureNights > 0, mark = points.find((p) => p.key >= o.today)?.key;
  const why = (f: string) => o.unavailable.find((u) => u.field === f)?.reason;
  const notes = [!has.ly && (why('N-1') ?? 'Aucun carnet N-1 au même délai pour ces nuits.'), has.ly && lyGap > 0 && `N-1 au même délai inconnu pour ${lyGap} ${lyGap > 1 ? 'nuits' : 'nuit'} : ligne interrompue.`, !has.fc && o.stage === 'full' && o.position.futureNights > 0 && (o.filtered ? 'Prévision disponible à l’échelle de l’hôtel seulement.' : why('prévision') ?? 'Aucune prévision pour ces nuits.')].filter(Boolean);
  return (
    <ChartPanel className={className} stale={stale} title="Remplissage nuit par nuit" subtitle={`Chambres vendues${weekly ? ', moyenne par nuit de chaque semaine' : ''}, face à N-1 au même délai et à la prévision.`}
      chart={<>
        <Legend items={[{ label: 'Vendu', mark: 'h-2.5 w-2.5 rounded-sm bg-(--cc-sold)' }, ...(has.ly ? [{ label: 'N-1 même délai', mark: 'w-4 border-t-2 border-(--cc-ref)' }] : []), ...(has.fc ? [{ label: 'Prévision (P50)', mark: 'w-4 border-t-2 border-dashed border-(--cc-fc)' }, { label: 'Fourchette P10 à P90', mark: 'h-2.5 w-4 rounded-sm bg-(--cc-fc) opacity-25' }] : []), { label: 'Capacité', mark: 'h-px w-4 bg-(--cc-ink)' }]} />
        <div className="mt-2 h-64 w-full" role="img" aria-label={`Chambres vendues du ${dayShort(o.period.from)} au ${dayShort(o.period.to)}. Valeurs dans la vue Tableau.`}>
          <ResponsiveContainer>
            <ComposedChart data={points} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap={points.length > 40 ? 1 : '22%'}>
              <CartesianGrid vertical={false} stroke="var(--cc-grid)" />
              <XAxis dataKey="key" tickFormatter={dayTick} {...axis} axisLine={{ stroke: 'var(--cc-grid)' }} minTickGap={28} />
              <YAxis domain={[0, ticks[ticks.length - 1]]} ticks={ticks} interval={0} {...axis} axisLine={false} width={34} />
              <Tooltip cursor={{ fill: 'var(--cc-grid)', fillOpacity: 0.5 }} content={({ active, payload }) => { const p = active ? payload?.[0]?.payload as Point : null; return p && <TipBox title={p.label} rows={[['Vendu', r1(p.sold)], ['N-1 même délai', r1(p.ly)], ...(has.fc ? [['Prévision', r1(p.p50)], ['Fourchette', p.band ? `${r1(p.band[0])} à ${r1(p.band[1])}` : 'indisponible']] as Array<[string, string]> : []), ['Capacité', r1(p.capacity)]]} />; }} />
              <Bar dataKey="sold" fill="var(--cc-sold)" maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              {has.fc && <Area dataKey="band" stroke="none" fill="var(--cc-fc)" fillOpacity={0.22} isAnimationActive={false} activeDot={false} />}
              <Line dataKey="capacity" stroke="var(--cc-ink)" strokeWidth={1} dot={false} activeDot={false} isAnimationActive={false} />
              {has.fc && <Line dataKey="p50" stroke="var(--cc-fc)" strokeWidth={2} strokeDasharray="5 3" dot={points.length === 1} activeDot={false} isAnimationActive={false} />}
              {has.ly && <Line dataKey="ly" stroke="var(--cc-ref)" strokeWidth={2} dot={points.length === 1} activeDot={{ r: 4 }} isAnimationActive={false} />}
              {past && mark && <ReferenceLine x={mark} stroke="var(--cc-ref)" strokeDasharray="2 3" label={{ value: 'Aujourd’hui', position: 'insideTopLeft', fontSize: 12, fill: 'var(--cc-ink)' }} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {notes.length > 0 && <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{notes.join(' ')}</p>}
      </>}
      table={<ScrollTable label="Remplissage nuit par nuit" className="max-h-80">
        <thead><tr>{['Nuit', 'Vendu', 'Capacité', 'Occupation', 'N-1 même délai', 'Écart', 'Prévision', 'Fourchette'].map((h) => <th key={h} scope="col" className={t.th}>{h}</th>)}</tr></thead>
        <tbody>{o.nights.map((n) => { const ly = sameLead(n); return <tr key={n.date}><th scope="row" className={t.row}>{capital(dayShort(n.date))}</th><td className={t.td}>{num(n.rooms)}</td><td className={t.td}>{num(n.capacity)}</td><td className={t.td}>{pct(n.rooms !== null && n.capacity ? (n.rooms / n.capacity) * 100 : null, 0)}</td><td className={t.td}>{num(ly)}</td><td className={t.td}>{signedNum(n.rooms !== null && ly !== null ? n.rooms - ly : null)}</td><td className={t.td}>{n.past ? 'réalisé' : num(n.p50, 1)}</td><td className={t.td}>{n.past || n.p10 === null || n.p90 === null ? '' : `${num(n.p10)} à ${num(n.p90)}`}</td></tr>; })}</tbody>
      </ScrollTable>} />
  );
};
