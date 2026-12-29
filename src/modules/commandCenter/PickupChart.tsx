import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '../../components/ui/primitives';
import { sumKnown } from '../../../supabase/functions/revenue-api/_shared/commandCenter.ts';
import { capital, dayShort, dayTick, money, plural, signed, signedNum } from './format';
import { axis, byWeek, ChartPanel, Choice, Legend, MAX_DAILY, niceTicks, ScrollTable, table as t, TipBox } from './kit';
import type { CommandNight, Detail, Overview } from './types';

type W = '1' | '7' | '30';
const pick = (w: W) => (n: CommandNight) => w === '1' ? n.pickup1 : w === '7' ? n.pickup7 : n.pickup30;
export const PickupChart: React.FC<{ data: Overview; detail: Detail | null; stale: boolean; className?: string }> = ({ data: o, detail, stale, className }) => {
  const [w, setW] = useState<W>('7'), kpi = o.kpis[`pickup${w}`], ahead = useMemo(() => o.nights.filter((n) => !n.past), [o.nights]), weekly = ahead.length > MAX_DAILY;
  const points = useMemo(() => (weekly ? byWeek(ahead) : ahead.map((n) => [n])).map((l) => ({ key: l[0].date, label: l.length === 1 ? capital(dayShort(l[0].date)) : `${dayTick(l[0].date)} au ${dayTick(l[l.length - 1].date)}`, value: sumKnown(l, pick(w)) })), [ahead, weekly, w]);
  const known = points.some((p) => p.value !== null), revenue = detail?.pickupRevenue[w], since = w === '1' ? 'depuis hier' : `en ${w} jours`;
  const total = kpi?.value !== null && kpi?.value !== undefined ? `${signedNum(kpi.value)} ${Math.abs(kpi.value) >= 2 ? 'nuitées' : 'nuitée'} ${since}${revenue !== null && revenue !== undefined ? `, ${signed(revenue, (n) => money(n, o.currency))} de CA` : ''}.` : known ? 'Total indisponible : une nuit au moins n’est pas comparable.' : `Remontée ${since} indisponible.`;
  const ticks = niceTicks(Math.min(0, ...points.map((p) => p.value ?? 0)), Math.max(2, ...points.map((p) => p.value ?? 0)));
  const none = <EmptyState compact title="Remontée indisponible" description={kpi?.reason ?? 'Aucune nuit à venir dans la période.'} />;
  return (
    <ChartPanel className={className} stale={stale} title="Remontée par nuit de séjour" subtitle={<>{total}{weekly && ' Regroupée par semaine de séjour.'}</>}
      tools={<Choice label="Fenêtre de remontée" value={w} onChange={setW} options={[{ id: '1', label: '1 j', name: '1 jour' }, { id: '7', label: '7 j', name: '7 jours' }, { id: '30', label: '30 j', name: '30 jours' }]} />}
      chart={!known ? none : <>
        <Legend items={[{ label: 'Nuitées gagnées', mark: 'h-2.5 w-2.5 rounded-sm bg-(--cc-sold)' }, { label: 'Nuitées perdues', mark: 'h-2.5 w-2.5 rounded-sm bg-(--cc-loss)' }]} />
        <div className="mt-2 h-60 w-full" role="img" aria-label={`Remontée nette ${since} par nuit de séjour. ${total} Valeurs dans la vue Tableau.`}>
          <ResponsiveContainer>
            <BarChart data={points} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap={points.length > 40 ? 1 : '22%'}>
              <CartesianGrid vertical={false} stroke="var(--cc-grid)" />
              <XAxis dataKey="key" tickFormatter={dayTick} {...axis} axisLine={false} minTickGap={28} />
              <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} interval={0} tickFormatter={(v: number) => signedNum(v)} {...axis} axisLine={false} width={34} />
              <Tooltip cursor={{ fill: 'var(--cc-grid)', fillOpacity: 0.5 }} content={({ active, payload }) => { const p = active ? payload?.[0]?.payload as (typeof points)[number] : null; return p && <TipBox title={p.label} rows={[[`Remontée ${since}`, p.value === null ? 'indisponible' : signed(p.value, (n) => plural(n, 'nuitée'))]]} />; }} />
              <ReferenceLine y={0} stroke="var(--cc-ink)" />
              <Bar dataKey="value" maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false}>{points.map((p) => <Cell key={p.key} fill={(p.value ?? 0) < 0 ? 'var(--cc-loss)' : 'var(--cc-sold)'} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div></>}
      table={!ahead.length ? none : <ScrollTable label="Remontée par nuit de séjour" className="max-h-80">
        <thead><tr>{['Nuit', '1 jour', '7 jours', '30 jours', 'Vendu'].map((h) => <th key={h} scope="col" className={t.th}>{h}</th>)}</tr></thead>
        <tbody>{ahead.map((n) => <tr key={n.date}><th scope="row" className={t.row}>{capital(dayShort(n.date))}</th>{[n.pickup1, n.pickup7, n.pickup30].map((v, i) => <td key={i} className={t.td}>{signedNum(v)}</td>)}<td className={t.td}>{n.rooms ?? 'n. d.'}</td></tr>)}</tbody>
      </ScrollTable>} />
  );
};
