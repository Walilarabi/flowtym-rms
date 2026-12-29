import React, { useState } from 'react';
import { FlaskConical, Loader2 } from 'lucide-react';
import { Badge, EmptyState, Panel, buttonClass } from '../../components/ui/primitives';
import { FORECAST_MODELS, modelLabel } from '../../../supabase/functions/revenue-api/_shared/forecastModels.ts';
import type { BucketDiagnostics } from '../../../supabase/functions/revenue-api/_shared/forecastBacktest.ts';
import type { Evidence, LatestBacktest } from './types';
import { BUCKET_LABELS, DASH, dateTime, pct, rooms, rooms1, signed } from './format';
import { RowHead, Td, Th, tableClass, tbodyClass } from './Tables';

type Props = { buckets: BucketDiagnostics[] | null; evidence: Evidence; saved: LatestBacktest | null; savedError: string | null; canManage: boolean; running: boolean; onRun: () => void };
export const AccuracyPanel: React.FC<Props> = ({ buckets, evidence, saved, savedError, canManage, running, onRun }) => {
  const [detail, setDetail] = useState(false);
  const tested = buckets?.some((b) => b.procedure.pairs > 0) ?? false;
  return (
    <Panel title="Précision mesurée" bodyClassName="p-0"
      subtitle="Le passé est rejoué jour après jour : à chaque date, le calcul ne voit que ce qui était connu ce jour-là, puis il est comparé au réalisé.">
      <p className="border-b border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
        <span className="mr-2"><Badge tone="warning">{evidence.level === 'synthetique' ? 'Validé sur données synthétiques seulement' : 'Modèle implémenté, non validé statistiquement'}</Badge></span>{evidence.text}
      </p>
      {!tested ? <EmptyState compact title="Précision non mesurable" description="Il faut au moins 60 nuits réalisées, puis des nuits suivantes à vérifier." /> : (
        <>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Précision par délai, tableau défilant">
            <table className={tableClass}>
              <thead className="bg-slate-50 dark:bg-slate-800"><tr>
                <Th left>Délai avant la nuit</Th><Th left>Méthode retenue</Th><Th title="Somme des écarts absolus / chambres vendues, méthode retenue">Erreur (WAPE)</Th><Th title="La plus précise des trois références simples, sur les mêmes nuits">Meilleure référence</Th>
                <Th title="Erreur du calcul complet, choix de la méthode compris, sans connaître la suite : la mesure la plus honnête">Erreur en conditions réelles</Th><Th title="Positif : prévision trop haute">Biais</Th><Th title="Écart absolu moyen">Écart moyen</Th>
                <Th title="Part des nuits tombées entre P10 et P90. Visé : 80 %">Couverture (visé 80 %)</Th><Th title="Avec le prix de référence seul, sans les ventes déjà faites">Erreur recette</Th><Th>Nuits</Th><Th>Vérifications</Th>
              </tr></thead>
              <tbody className={tbodyClass}>{buckets!.map((b) => {
                const m = b.metrics[b.chosen], r = b.bestReference ? b.metrics[b.bestReference] : null;
                return (
                  <tr key={b.bucket}>
                    <RowHead>{BUCKET_LABELS[b.bucket]}</RowHead>
                    <Td left title={b.chosenReason}>{b.conclusive ? modelLabel(b.chosen) : <Badge tone="warning">Non concluant</Badge>}</Td>
                    <Td strong>{b.conclusive ? pct(m?.wape) : DASH}</Td><Td>{b.conclusive && r ? `${pct(r.wape)} (${modelLabel(b.bestReference)})` : DASH}</Td>
                    <Td strong>{b.conclusive ? pct(b.procedure.wape) : DASH}</Td><Td>{b.conclusive ? signed(b.procedure.biasPct, '%') : DASH}</Td><Td>{b.conclusive && b.procedure.mae !== null ? `${rooms1(b.procedure.mae)} ch.` : DASH}</Td>
                    <Td>{b.conclusive ? pct(b.procedure.coveragePct) : DASH}</Td><Td>{b.conclusive ? pct(b.procedure.revenueWape) : DASH}</Td><Td>{rooms(b.procedure.nights)}</Td><Td>{rooms(b.procedure.pairs)}</Td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <div className="space-y-2 px-5 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <p>Une méthode plus élaborée n’est retenue que si elle réduit l’erreur d’au moins 1 % face à la meilleure référence, sur les mêmes nuits. Sous 30 nuits, le résultat est « non concluant ». Plusieurs vérifications portent sur la même nuit : elles ne sont pas indépendantes.</p>
            <button type="button" aria-expanded={detail} className={buttonClass.link} onClick={() => setDetail(!detail)}>{detail ? 'Masquer le détail des méthodes' : 'Comparer toutes les méthodes'}</button>
          </div>
          {detail && (
            <div className="overflow-x-auto border-t border-slate-100 dark:border-slate-800" tabIndex={0} role="region" aria-label="Comparaison des méthodes, tableau défilant">
              <table className={tableClass}>
                <caption className="px-5 py-2 text-left text-xs text-slate-500 dark:text-slate-400">Erreur (WAPE) de chaque méthode, sur les mêmes nuits. Entre parenthèses : poids dans la combinaison.</caption>
                <thead className="bg-slate-50 dark:bg-slate-800"><tr><Th left>Méthode</Th>{buckets!.map((b) => <Th key={b.bucket}>{BUCKET_LABELS[b.bucket]}</Th>)}</tr></thead>
                <tbody className={tbodyClass}>{FORECAST_MODELS.map((model) => (
                  <tr key={model.key}>
                    <th scope="row" className="min-w-64 px-3 py-2 text-left font-medium text-slate-900 dark:text-white">{model.label}<span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{model.description}</span></th>
                    {buckets!.map((b) => { const m = b.metrics[model.key], w = b.weights[model.key]; return <Td key={b.bucket} strong={b.conclusive && b.chosen === model.key}>{m && b.conclusive ? `${pct(m.wape)}${w === undefined ? '' : ` (${rooms(w * 100)} %)`}` : DASH}{b.conclusive && b.chosen === model.key && <span className="block text-xs">retenue</span>}</Td>; })}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <p className="min-w-0 flex-1 basis-64">
        {savedError ? `Backtests enregistrés illisibles : ${savedError}` : saved?.latest ? `Dernier backtest enregistré le ${dateTime(saved.latest.evaluatedAt)} (${rooms(saved.latest.pairs)} vérifications, ${saved.history.length >= 12 ? '12 au moins' : saved.history.length} au journal). Il sert de référence au contrôle de dérive.` : 'Aucun backtest enregistré : le contrôle de dérive n’a pas encore de référence.'}
        </p>
        {canManage && <button type="button" className={buttonClass.secondary} disabled={running} onClick={onRun}>{running ? <Loader2 size={15} className="animate-spin" /> : <FlaskConical size={15} />}<span className="whitespace-nowrap">Enregistrer un backtest</span></button>}
      </div>
    </Panel>
  );
};
