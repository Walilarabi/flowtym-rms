import React from 'react';
import { KpiTile, Panel } from '../../components/ui/primitives';
import { age, moment, num, sourceName, tdCls, thCls, type Analysis } from './compsetApi';

export const QualityPanel: React.FC<{ data: Analysis }> = ({ data }) => {
  const q = data.quality, name = new Map(data.members.map((m) => [m.competitorId, m.name])), pct = (v: number | null) => (v === null ? null : `${num(v, 1)} %`);
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiTile label="Couverture" value={pct(q.coveragePct)} unavailableReason="Aucun concurrent actif" hint="Nuits × concurrents avec au moins un relevé comparable." />
        <KpiTile label="Fraîcheur" value={pct(q.freshPct)} unavailableReason="Aucun relevé" hint={`Part des relevés affichés de moins de ${age(data.criteria.maxAgeHours)}.`} />
        <KpiTile label="Comparabilité" value={pct(q.comparablePct)} unavailableReason="Aucun relevé" hint={`${num(q.comparable)} relevés comparables sur ${num(q.observations)}, lus sur ${data.lookbackDays} jours.`} />
      </div>
      <Panel title="Par concurrent" bodyClassName="overflow-x-auto p-0">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800/60"><tr><th scope="col" className={thCls}>Concurrent</th>{['Nuits relevées', 'Couverture', 'Relevés frais', 'Âge médian', 'Approchés'].map((h) => <th key={h} scope="col" className={`${thCls} text-right`}>{h}</th>)}<th scope="col" className={thCls}>Dernier relevé</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {q.rows.map((r) => (
              <tr key={r.competitorId}>
                <th scope="row" className={`${tdCls} text-left font-medium`}>{name.get(r.competitorId)}</th>
                {[`${num(r.observed)} / ${num(r.expected)}`, pct(r.coveragePct) ?? '—', num(r.fresh), age(r.medianAgeHours), num(r.approximate)].map((v, i) => <td key={i} className={`${tdCls} text-right tabular-nums`}>{v}</td>)}
                <td className={tdCls}>{moment(r.lastObservedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="Relevés écartés" subtitle="Un relevé écarté reste enregistré : il ne correspond pas aux critères choisis.">
        <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
          {q.exclusions.map((e) => <li key={e.reason}><span className="tabular-nums">{num(e.count)}</span> : {e.label}</li>)}
          {!q.exclusions.length && <li>Aucun relevé du groupe n'a été écarté.</li>}
          {q.outsideGroup > 0 && <li><span className="tabular-nums">{num(q.outsideGroup)}</span> : concurrent hors du groupe ou nom non reconnu (voir les réglages).</li>}
          {q.unspecified > 0 && <li><span className="tabular-nums">{num(q.unspecified)}</span> relevé(s) gardé(s) malgré une information manquante (durée, personnes, canal, conditions ou catégorie).</li>}
        </ul>
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">Sources lues : {data.sources.length ? data.sources.map(sourceName).join(', ') : 'aucune'}.</p>
      </Panel>
    </div>
  );
};
