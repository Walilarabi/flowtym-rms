import React, { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, Panel, Skeleton, buttonClass } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import { ManualReading } from './ManualReading';
import { inputCls, labelCls, moment, money, night, num, sourceName, tdCls, thCls, type Analysis, type NightHistory } from './compsetApi';

const COLORS = ['#0f766e', '#b45309', '#1d4ed8', '#be185d', '#4d7c0f', '#475569', '#0e7490', '#9f1239'];
const STATE: Record<string, string> = { sold_out: 'Complet', closed: 'Fermé' };

export const NightPanel: React.FC<{
  supabase: SupabaseClient; hotelId: string; data: Analysis; date: string; onDate: (d: string) => void; params: Record<string, string | number | null>; canManage: boolean; onSaved: () => void; showToast: (m: string) => void;
}> = ({ supabase, hotelId, data, date, onDate, params, canManage, onSaved, showToast }) => {
  const [entry, setEntry] = useState(false);
  const h = useLoad(() => hotelGet<NightHistory>(supabase, hotelId, 'compset/history', { date, ...params }), [supabase, hotelId, date, JSON.stringify(params)]);
  const day = data.days.find((d) => d.date === date), cur = data.criteria.currency;
  const { points, rows } = useMemo(() => {
    if (!h.data) return { points: [], rows: [] };
    const all = [...h.data.series.flatMap((s) => s.points.map((p) => ({ key: s.competitorId, name: s.name, at: p.observedAt, rate: p.rate, state: p.state as string, source: p.source, channel: p.channel }))), ...h.data.own.map((p) => ({ key: 'own', name: 'Votre hôtel', at: p.observedAt, rate: p.rate as number | null, state: 'available', source: p.source, channel: null as string | null }))];
    const byTime = new Map<number, Record<string, number | null>>();
    for (const p of all) { const t = Date.parse(p.at); byTime.set(t, { ...(byTime.get(t) ?? { t }), [p.key]: p.rate }); }
    return { points: [...byTime.values()].sort((a, b) => a.t! - b.t!), rows: all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.name.localeCompare(b.name)) };
  }, [h.data]);
  return (
    <div className="space-y-6">
      <Panel title={`Nuit du ${night(date, true)}`} subtitle="Tous les relevés comparables aux critères choisis, du plus ancien au plus récent."
        actions={canManage && data.members.length > 0 && <button className={buttonClass.secondary} aria-expanded={entry} onClick={() => setEntry(!entry)}>{entry ? 'Fermer la saisie' : 'Saisir un relevé'}</button>}>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <label className={`${labelCls} w-44`}>Nuit<input type="date" required className={inputCls} value={date} onChange={(e) => e.target.value && onDate(e.target.value)} /></label>
          {day && <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {[['Votre tarif', money(day.own?.rate, cur)], ['Médiane', money(day.median, cur)], ['Moyenne pondérée', money(day.weightedAverage, cur)], ['Rang', day.rank === null ? '—' : `${day.rank} / ${day.rankOf}`], ['Indice', num(day.index)]].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-slate-600 dark:text-slate-400">{k}</dt><dd className="font-semibold tabular-nums text-slate-900 dark:text-white">{v}</dd></div>
            ))}
          </dl>}
        </div>
        {day?.unavailableReason && <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">Position indisponible : {day.unavailableReason}.</p>}
      </Panel>
      {entry && <ManualReading supabase={supabase} hotelId={hotelId} data={data} date={date} onSaved={() => { setEntry(false); h.reload(); onSaved(); }} showToast={showToast} />}
      <Panel title="Évolution des tarifs relevés" subtitle="Un point par relevé. Les courbes relient les relevés ; aucune valeur n'est estimée entre deux points.">
        {h.loading ? <Skeleton className="h-72" /> : h.error ? <EmptyState title="Historique indisponible" description={h.error} action={<button className={buttonClass.secondary} onClick={h.reload}>Réessayer</button>} />
          : !rows.length ? <EmptyState title="Aucun relevé pour cette nuit" description="Importez un fichier de relevés ou saisissez-en un." /> : (
            <div className="h-72" role="img" aria-label="Courbes des tarifs relevés ; les mêmes valeurs figurent dans le tableau suivant.">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.3} />
                  <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fontSize: 12, fill: '#64748b' }} minTickGap={40} tickFormatter={(t: number) => new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748b' }} width={52} domain={['auto', 'auto']} tickFormatter={(v: number) => num(v)} />
                  <Tooltip labelFormatter={(t) => moment(new Date(Number(t)).toISOString())} formatter={(v: unknown, n: unknown) => [money(Number(v), cur, 2), String(n)]} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {h.data!.series.filter((s) => s.points.some((p) => p.rate !== null)).map((s, i) => <Line key={s.competitorId} dataKey={s.competitorId} name={s.name} stroke={COLORS[i % COLORS.length]} strokeDasharray={i >= COLORS.length ? '4 3' : undefined} strokeWidth={1.5} dot={{ r: 3 }} connectNulls isAnimationActive={false} />)}
                  {h.data!.own.length > 0 && <Line dataKey="own" name="Votre hôtel" stroke="#7c3aed" strokeWidth={3} dot={{ r: 3 }} connectNulls isAnimationActive={false} />}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
      </Panel>
      {rows.length > 0 && <Panel title={`Relevés (${rows.length})`} bodyClassName="max-h-96 overflow-auto p-0">
        <table className="w-full">
          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800"><tr>{['Relevé le', 'Hôtel'].map((x) => <th key={x} scope="col" className={thCls}>{x}</th>)}<th scope="col" className={`${thCls} text-right`}>Tarif</th>{['Source', 'Canal'].map((x) => <th key={x} scope="col" className={thCls}>{x}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map((r, i) => <tr key={i}><td className={tdCls}>{moment(r.at)}</td><td className={tdCls}>{r.name}</td><td className={`${tdCls} text-right tabular-nums`}>{r.state === 'available' ? money(r.rate, cur, 2) : STATE[r.state] ?? r.state}</td><td className={tdCls}>{sourceName(r.source)}</td><td className={tdCls}>{r.channel ?? '—'}</td></tr>)}
          </tbody>
        </table>
      </Panel>}
    </div>
  );
};
