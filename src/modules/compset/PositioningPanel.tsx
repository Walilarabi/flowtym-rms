import React from 'react';
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, KpiTile, Panel } from '../../components/ui/primitives';
import { money, night, num, tdCls, thCls, type Analysis } from './compsetApi';

/** Tarif de l'hôtel face à la médiane et à la plage du compset, sur 30, 60 et 90 jours. */
export const PositioningPanel: React.FC<{ data: Analysis }> = ({ data }) => {
  const cur = data.criteria.currency;
  const series = data.days.map((d) => ({ date: night(d.date), own: d.own?.stopSell ? null : d.own?.rate ?? null, median: d.median, range: d.minimum === null ? null : [d.minimum, d.maximum] }));
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {data.positioning.map((p) => (
          <KpiTile key={p.horizon} label={`Indice moyen, ${p.horizon} prochaines nuits`} value={p.averageIndex === null ? null : num(p.averageIndex, 1)}
            unavailableReason={p.complete ? 'Aucune nuit comparable sur cet horizon' : `Affichez au moins ${p.horizon} nuits`}
            hint={`${p.compared} nuit(s) comparables sur ${p.nights}. 100 = au niveau de la médiane.`} />
        ))}
      </div>
      <Panel title="Votre tarif face au compset" subtitle="Plage du minimum au maximum et médiane des concurrents disponibles et frais.">
        {series.some((s) => s.median !== null || s.own !== null) ? (
          <div className="h-80" role="img" aria-label="Courbe de votre tarif, de la médiane et de la plage du compset ; les valeurs sont dans la grille.">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" strokeOpacity={0.3} />
                <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#64748b' }} minTickGap={32} />
                <YAxis tick={{ fontSize: 12, fill: '#64748b' }} width={52} domain={['auto', 'auto']} tickFormatter={(v: number) => num(v)} />
                <Tooltip formatter={(v: unknown, name: unknown) => [Array.isArray(v) ? `${num(v[0])} – ${money(v[1], cur)}` : money(Number(v), cur), String(name)]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area dataKey="range" name="Plage du compset" legendType="rect" stroke="none" fill="#64748b" fillOpacity={0.18} isAnimationActive={false} />
                <Line dataKey="median" name="Médiane du compset" stroke="#64748b" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                <Line dataKey="own" name="Votre tarif" stroke="#7c3aed" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : <EmptyState title="Rien à tracer" description="Aucun tarif connu sur la période." />}
      </Panel>
      <Panel title="Répartition des nuits" subtitle="Aligné : indice entre 98 et 102." bodyClassName="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60"><tr><th scope="col" className={thCls}>Horizon</th>{['Au-dessus', 'Aligné', 'En dessous', 'Non comparable'].map((h) => <th key={h} scope="col" className={`${thCls} text-right`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.positioning.map((p) => (
              <tr key={p.horizon}><th scope="row" className={`${tdCls} text-left font-medium`}>{p.horizon} nuits</th>
                {(p.complete ? [p.above, p.aligned, p.below, p.nights - p.compared] : [null, null, null, null]).map((v, i) => <td key={i} className={`${tdCls} text-right tabular-nums`}>{num(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
};
