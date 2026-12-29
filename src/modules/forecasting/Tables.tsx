import React from 'react';
import { Badge, Panel, cx } from '../../components/ui/primitives';
import { modelLabel } from '../../../supabase/functions/revenue-api/_shared/forecastModels.ts';
import type { ForecastSummary } from '../../../supabase/functions/revenue-api/_shared/forecastDrift.ts';
import type { Night } from './types';
import { ADR_BASIS, DASH, day, money, month, pct, rooms, rooms1, signed } from './format';

export const Th: React.FC<{ children: React.ReactNode; left?: boolean; title?: string }> = ({ children, left, title }) =>
  <th scope="col" title={title} className={cx('whitespace-nowrap px-3 py-2 text-xs font-medium text-slate-500 dark:text-slate-400', left ? 'text-left' : 'text-right')}>{children}</th>;
export const Td: React.FC<{ children: React.ReactNode; left?: boolean; strong?: boolean; className?: string; title?: string }> = ({ children, left, strong, className, title }) =>
  <td title={title} className={cx('whitespace-nowrap px-3 py-2 tabular-nums', left ? 'text-left' : 'text-right', strong ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300', className)}>{children}</td>;
export const RowHead: React.FC<{ children: React.ReactNode }> = ({ children }) => <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-medium text-slate-900 dark:text-white">{children}</th>;
export const tableClass = 'w-full text-sm';
export const theadClass = 'sticky top-0 z-10 bg-slate-50 dark:bg-slate-800';
export const tbodyClass = 'divide-y divide-slate-100 dark:divide-slate-800';

const SummaryRow: React.FC<{ s: ForecastSummary; label: string; currency: string; foot?: boolean }> = ({ s, label, currency, foot }) => (
  <tr className={foot ? 'border-t border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60' : undefined}>
    <RowHead>{label}{s.forecastNights < s.nights && <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-300">{s.forecastNights}/{s.nights} nuits prévues</span>}</RowHead>
    <Td>{rooms(s.onTheBooks)}</Td><Td strong>{rooms(s.roomNights)}</Td><Td strong>{pct(s.occupancyPct)}</Td><Td strong>{money(s.adr, currency)}</Td><Td strong>{money(s.revenue, currency)}</Td>
    <Td>{signed(s.roomNightsVariationPct, '%')}</Td><Td>{signed(s.occupancyVariationPoints, 'pts')}</Td><Td>{signed(s.adrVariationPct, '%')}</Td><Td>{signed(s.revenueVariationPct, '%')}</Td>
    <Td>{s.comparedNights}/{s.nights}</Td>
  </tr>
);
export const MonthTable: React.FC<{ months: ForecastSummary[]; total: ForecastSummary; currency: string }> = ({ months, total, currency }) => (
  <Panel title="Synthèse mensuelle" subtitle="Valeurs attendues (P50) des nuits de l’horizon choisi. Un mois peut donc être partiel. Écarts N-1 à 364 jours, sur les seules nuits connues des deux côtés." bodyClassName="p-0">
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Synthèse mensuelle, tableau défilant">
      <table className={tableClass}>
        <thead className="bg-slate-50 dark:bg-slate-800"><tr>
          <Th left>Mois</Th><Th>Carnet</Th><Th>Nuitées prévues</Th><Th>Occupation</Th><Th>ADR</Th><Th title="Chiffre d’affaires hébergement">Recette</Th>
          <Th>Nuitées / N-1</Th><Th>Occ. / N-1</Th><Th>ADR / N-1</Th><Th>Recette / N-1</Th><Th>Nuits comparées</Th>
        </tr></thead>
        <tbody className={tbodyClass}>{months.map((m) => <SummaryRow key={m.key} s={m} label={month(m.key)} currency={currency} />)}</tbody>
        {months.length > 1 && <tfoot><SummaryRow s={total} label="Total" currency={currency} foot /></tfoot>}
      </table>
    </div>
  </Panel>
);

export const NightTable: React.FC<{ nights: Night[]; currency: string }> = ({ nights, currency }) => (
  <Panel title="Détail par nuit" bodyClassName="p-0"
    subtitle="P50 : valeur centrale. P10 et P90 : bornes visant 80 % des cas. Demande libre : ce que l’hôtel vendrait sans limite de chambres.">
    <div className="max-h-[30rem] overflow-auto" tabIndex={0} role="region" aria-label="Détail par nuit, tableau défilant">
      <table className={tableClass}>
        <thead className={theadClass}><tr>
          <Th left>Nuit</Th><Th title="Jours avant la nuit">Délai</Th><Th>Capacité</Th><Th>Carnet</Th><Th title="Carnet après annulations probables">Attendu</Th>
          <Th>P10</Th><Th>P50</Th><Th>P90</Th><Th>Demande libre</Th><Th>N-1</Th><Th>ADR</Th><Th>Recette</Th><Th left>Méthode ou motif</Th>
        </tr></thead>
        <tbody className={tbodyClass}>
          {nights.map((n) => (
            <tr key={n.date}>
              <RowHead>{day(n.date)}</RowHead><Td>J-{n.leadDays}</Td><Td>{rooms(n.capacity)}</Td><Td>{rooms(n.onTheBooks)}</Td><Td>{rooms1(n.expectedOnTheBooks)}</Td>
              <Td>{rooms1(n.p10)}</Td><Td strong>{rooms1(n.p50)}</Td><Td>{rooms1(n.p90)}</Td><Td>{rooms1(n.unconstrained)}</Td><Td>{n.lastYear ? rooms(n.lastYear.rooms) : DASH}</Td>
              <Td title={n.adrBasis ? ADR_BASIS[n.adrBasis] : undefined}>{money(n.adr, currency)}</Td><Td>{money(n.revenue, currency)}</Td>
              <Td left>{n.p50 === null
                ? <span className="text-amber-800 dark:text-amber-300">Indisponible : {n.reason}</span>
                : <span className="inline-flex items-center gap-1.5">{n.floored ? 'Carnet attendu' : modelLabel(n.model)}
                    {n.floored && <Badge title="Le carnet attendu dépasse le résultat du modèle : la prévision ne descend jamais dessous.">plancher</Badge>}
                    {n.intervalBasis === 'samples' && <Badge tone="warning" title="Trop peu de nuits vérifiées à ce délai : fourchette tirée des nuits comparables.">fourchette indicative</Badge>}
                  </span>}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </Panel>
);
