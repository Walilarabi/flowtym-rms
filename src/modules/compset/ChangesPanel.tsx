import React, { useState } from 'react';
import { Badge, EmptyState, Panel, buttonClass, type Tone } from '../../components/ui/primitives';
import { moment, money, night, signedPct, tdCls, thCls, type Analysis, type RateChange } from './compsetApi';

const KIND: Record<RateChange['kind'], { label: string; tone: Tone }> = {
  increase: { label: 'Hausse', tone: 'neutral' }, decrease: { label: 'Baisse', tone: 'neutral' }, sold_out: { label: 'Devenu complet', tone: 'warning' }, reopened: { label: 'De nouveau en vente', tone: 'accent' }, closed: { label: 'Fermé', tone: 'neutral' },
};
const PAGE = 50;

export const ChangesPanel: React.FC<{ data: Analysis; onOpenNight: (date: string) => void }> = ({ data, onOpenNight }) => {
  const [kind, setKind] = useState<'' | RateChange['kind']>('');
  const [limit, setLimit] = useState(PAGE);
  const name = new Map(data.members.map((m) => [m.competitorId, m.name]));
  const rows = data.changes.filter((c) => !kind || c.kind === kind), cur = data.criteria.currency;
  return (
    <Panel title="Variations depuis le relevé précédent" bodyClassName="p-0"
      subtitle={`Écart d'au moins ${data.thresholdPct} % entre les deux derniers relevés comparables d'une nuit, ou changement de disponibilité.`}
      actions={<label className="text-xs text-slate-600 dark:text-slate-300"><span className="sr-only">Type de variation</span>
        <select className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setLimit(PAGE); }}>
          <option value="">Toutes ({data.changes.length})</option>
          {(Object.keys(KIND) as RateChange['kind'][]).map((k) => <option key={k} value={k}>{KIND[k].label} ({data.changes.filter((c) => c.kind === k).length})</option>)}
        </select></label>}>
      {!rows.length ? <EmptyState title="Aucune variation" description="Il faut deux relevés comparables d'une même nuit pour détecter un écart." /> : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/60"><tr>{['Nuit', 'Concurrent', 'Variation'].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}{['Avant', 'Maintenant', 'Écart'].map((h) => <th key={h} scope="col" className={`${thCls} text-right`}>{h}</th>)}<th scope="col" className={thCls}>Relevés comparés</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.slice(0, limit).map((c) => (
                <tr key={`${c.date}${c.competitorId}`}>
                  <td className={tdCls}><button className="text-violet-700 hover:underline dark:text-violet-300" onClick={() => onOpenNight(c.date)}>{night(c.date)}</button></td>
                  <td className={tdCls}>{name.get(c.competitorId)}</td><td className={tdCls}><Badge tone={KIND[c.kind].tone}>{KIND[c.kind].label}</Badge></td>
                  <td className={`${tdCls} text-right tabular-nums`}>{money(c.from, cur)}</td><td className={`${tdCls} text-right tabular-nums`}>{money(c.to, cur)}</td><td className={`${tdCls} text-right tabular-nums`}>{signedPct(c.changePct)}</td>
                  <td className={`${tdCls} text-xs text-slate-600 dark:text-slate-400`}>{moment(c.previousAt)} puis {moment(c.observedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && <div className="flex justify-center border-t border-slate-100 p-3 dark:border-slate-800"><button className={buttonClass.secondary} onClick={() => setLimit(limit + PAGE)}>Afficher la suite ({rows.length - limit})</button></div>}
    </Panel>
  );
};
