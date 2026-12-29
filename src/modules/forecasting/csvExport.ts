import { toCsv, type CsvValue } from '../../domain/safeCsv';
import { modelLabel } from '../../../supabase/functions/revenue-api/_shared/forecastModels.ts';
import type { LiveForecast } from './types';
import { ADR_BASIS } from './format';

export function forecastCsv(d: LiveForecast, hotelName: string): string {
  const rows: CsvValue[][] = [
    ['Hôtel', hotelName], ['Prévision calculée le', d.asOf], ['Version du modèle', d.modelVersion], ['Nature', 'prévision'], ['Preuve', d.evidence.text], [],
    ['Nuit', 'Délai (jours)', 'Capacité', 'Carnet', 'Carnet attendu', 'P10', 'P50', 'P90', 'Demande non contrainte', 'ADR', `Recette (${d.currency})`, 'N-1 chambres', 'N-1 recette', 'Modèle', 'Intervalle', 'Base ADR', 'Motif si indisponible'],
    ...d.nights.map((n): CsvValue[] => [n.date, n.leadDays, n.capacity, n.onTheBooks, n.expectedOnTheBooks, n.p10, n.p50, n.p90, n.unconstrained, n.adr, n.revenue, n.lastYear?.rooms, n.lastYear?.revenue,
      n.model ? modelLabel(n.model) : '', n.intervalBasis === 'backtest' ? 'mesuré par backtest' : n.intervalBasis === 'samples' ? 'ordre de grandeur' : '', n.adrBasis ? ADR_BASIS[n.adrBasis] : '', n.reason]),
  ];
  return toCsv(rows);
}
export function downloadCsv(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
