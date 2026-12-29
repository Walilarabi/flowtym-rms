import React from 'react';
import { Badge, cx, Panel, type Tone } from '../../components/ui/primitives';
import type { RestrictionNight, RestrictionsData } from './types';
import { day, instant, muted, num } from './ui';

export const PRESSURE: Record<RestrictionNight['pressure'], { label: string; tone: Tone }> = {
  compression: { label: 'Compression', tone: 'negative' }, tight: { label: 'Tendue', tone: 'warning' }, normal: { label: 'Normale', tone: 'neutral' }, low: { label: 'Creuse', tone: 'accent' }, unknown: { label: 'Inconnue', tone: 'neutral' },
};
const cell = 'border-b border-l border-slate-100 px-1.5 py-1.5 text-center tabular-nums dark:border-slate-800';

/** Grille nuit par nuit : une colonne par date, comme une grille de disponibilités. */
export function RestrictionGrid({ data }: { data: RestrictionsData }) {
  const stranded = new Map(data.stranded.map((s) => [s.date, s]));
  const yes = (v: boolean) => v ? <strong className="font-semibold text-rose-700 dark:text-rose-300">Fermé</strong> : <span className="text-slate-400" aria-label="ouvert">·</span>;
  const nights = (v: number | null) => v === null ? <span className="text-slate-400" aria-label="aucune">·</span> : <strong className="font-semibold">{v} n.</strong>;
  const rows: Array<[string, string, (n: RestrictionNight) => React.ReactNode]> = [
    ['Demande prévue', 'Part de la capacité que la demande remplirait sans limite de chambres', (n) => n.loadPct === null ? '—' : `${n.loadPct} %`],
    ['Pression', '95 % et plus : compression ; 85 % : tendue ; moins de 60 % : creuse', (n) => <Badge tone={PRESSURE[n.pressure].tone}>{PRESSURE[n.pressure].label}</Badge>],
    ['Chambres libres', 'Typologie choisie, d\'après les réservations', (n) => n.roomsLeft === null ? '—' : num(n.roomsLeft)],
    ['Durée min., arrivée', 'Séjours qui arrivent ce jour-là', (n) => nights(n.restrictions.minStayArrival)],
    ['Durée min., tout séjour', 'Tout séjour qui couvre cette nuit', (n) => nights(n.restrictions.minStayThrough)],
    ['Durée max.', 'Lue à la date d\'arrivée', (n) => nights(n.restrictions.maxStay)],
    ['Arrivées', 'Fermé : aucune arrivée ce jour-là', (n) => yes(n.restrictions.closedToArrival)],
    ['Départs', 'Fermé : aucun départ ce jour-là', (n) => yes(n.restrictions.closedToDeparture)],
    ['Vente', 'Fermé : nuit invendable', (n) => yes(n.restrictions.stopSell)],
    ['Nuit isolée', 'Nuit libre qu\'aucun séjour ne peut acheter, ou trou d\'une ou deux nuits', (n) => { const s = stranded.get(n.date); return s ? <Badge tone="warning">{s.cause === 'restrictions' ? 'Bloquée' : 'Trou'}</Badge> : <span className="text-slate-400" aria-label="non">·</span>; }],
  ];
  return (
    <Panel title="Restrictions en vigueur et pression de la demande" bodyClassName="p-0"
      subtitle={`Restrictions enregistrées dans FLOWTYM pour la typologie, le plan et le canal choisis. Réservations du ${instant(data.sources.reservationsAsOf)}.`}>
      <div role="region" aria-label="Restrictions par nuit" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-violet-500">
        <table className="border-collapse text-xs">
          <thead><tr>
            <th scope="col" className="sticky left-0 z-10 min-w-32 border-b border-slate-200 bg-white pl-5 pr-3 py-2 text-left font-medium text-slate-500 sm:min-w-44 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">Nuit du</th>
            {data.nights.map((n) => <th key={n.date} scope="col" className="min-w-20 border-b border-l border-slate-200 px-1.5 py-2 font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300">{day(n.date)}</th>)}
          </tr></thead>
          <tbody>{rows.map(([label, help, render]) => (
            <tr key={label}><th scope="row" title={help} className="sticky left-0 z-10 border-b border-slate-100 bg-white pl-5 pr-3 py-1.5 text-left font-medium dark:border-slate-800 dark:bg-slate-900">{label}</th>
              {data.nights.map((n) => <td key={n.date} className={cell}>{render(n)}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
      <dl className={cx('grid gap-x-6 gap-y-1 px-5 py-3 sm:grid-cols-2 lg:grid-cols-3', muted)}>
        {rows.filter(([l]) => ['Demande prévue', 'Pression', 'Chambres libres', 'Durée min., arrivée', 'Durée min., tout séjour', 'Nuit isolée'].includes(l)).map(([l, h]) => <div key={l}><dt className="inline font-medium text-slate-600 dark:text-slate-300">{l} : </dt><dd className="inline">{h.toLowerCase()}.</dd></div>)}
      </dl>
    </Panel>
  );
}
