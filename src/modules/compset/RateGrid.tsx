import React from 'react';
import { Download } from 'lucide-react';
import { buildExport, type ExportColumn, type ExportFormat } from '../../domain/ingestion/exportData';
import { downloadText } from '../../components/ingestion/ingestionUi';
import { Badge, EmptyState, Panel, buttonClass, cx } from '../../components/ui/primitives';
import { age, isWeekend, moment, money, night, num, signedPct, sourceName, type Analysis, type RateCell, type RateDay } from './compsetApi';

const STATE_LABEL: Record<string, string> = { sold_out: 'Complet', closed: 'Fermé', missing: 'Pas de relevé', inactive: 'Hors période', available: 'Disponible' };

function describe(c: RateCell, name: string, currency: string): string {
  if (!c.observedAt) return `${name} : ${STATE_LABEL[c.state].toLowerCase()}`;
  return [
    `${name} : ${c.state === 'available' ? money(c.rate, currency, 2) : STATE_LABEL[c.state]}`, `Relevé le ${moment(c.observedAt)} (${age(c.ageHours)})`, `Source : ${sourceName(c.source)}`, `Canal : ${c.channel ?? 'non précisé'}`,
    `Chambre : ${c.roomLabel ?? 'non précisée'}${c.approximate ? ' (comparable approximatif)' : ''}`, `Conditions : ${c.planLabel ?? 'non précisées'}`,
    `Petit-déjeuner : ${c.breakfast === null ? 'non précisé' : c.breakfast ? 'inclus' : 'non inclus'}`, `Annulation : ${c.refundable === null ? 'non précisée' : c.refundable ? 'remboursable' : 'non remboursable'}`,
    ...(c.previous ? [`Relevé précédent : ${c.previous.state === 'available' ? money(c.previous.rate, currency, 2) : STATE_LABEL[c.previous.state]} le ${moment(c.previous.observedAt)}`] : []),
  ].join('\n');
}

const Cell: React.FC<{ cell: RateCell; name: string; currency: string }> = ({ cell: c, name, currency }) => {
  const title = describe(c, name, currency);
  const change = c.state === 'available' && c.previous?.state === 'available' && c.previous.rate && c.rate ? 100 * (c.rate - c.previous.rate) / c.previous.rate : null;
  return (
    <td title={title} className={cx('whitespace-nowrap border-l border-slate-100 px-3 py-1.5 text-right text-sm tabular-nums dark:border-slate-800', c.stale && 'opacity-70')}>
      {c.state === 'available' ? <span className="text-slate-900 dark:text-slate-100">{money(c.rate, currency)}</span>
        : c.state === 'sold_out' ? <Badge tone="warning">Complet</Badge>
          : c.state === 'closed' ? <Badge>Fermé</Badge>
            : <span className="text-xs text-slate-500 dark:text-slate-400">{c.state === 'missing' ? <><span aria-hidden>—</span><span className="sr-only">Pas de relevé</span></> : 'hors période'}</span>}
      <span className="block text-xs text-slate-500 dark:text-slate-400">
        {c.stale ? `ancien, ${age(c.ageHours)}` : [change && signedPct(change), c.approximate && 'approché'].filter(Boolean).join(', ') || '\u00a0'}
      </span>
    </td>
  );
};

export function exportGrid(data: Analysis, format: ExportFormat) {
  const cols: ExportColumn<RateDay>[] = [
    { header: 'Date de séjour', value: (d) => d.date }, { header: 'Tarif hôtel', value: (d) => d.own?.rate ?? null }, { header: 'Source tarif hôtel', value: (d) => d.own?.source ?? null },
    { header: 'Médiane', value: (d) => d.median }, { header: 'Minimum', value: (d) => d.minimum }, { header: 'Maximum', value: (d) => d.maximum }, { header: 'Moyenne pondérée', value: (d) => d.weightedAverage },
    { header: 'Rang', value: (d) => d.rank }, { header: 'Rang sur', value: (d) => d.rankOf }, { header: 'Indice de position', value: (d) => (d.index === null ? null : Math.round(d.index * 10) / 10) }, { header: 'Complets', value: (d) => d.soldOut }, { header: 'Sans relevé', value: (d) => d.missing },
    ...data.members.flatMap((m, i): ExportColumn<RateDay>[] => [
      { header: m.name, value: (d) => { const c = d.cells[i]; return c.state === 'available' ? c.rate : STATE_LABEL[c.state]; } },
      { header: `${m.name} - relevé le`, value: (d) => d.cells[i].observedAt }, { header: `${m.name} - source`, value: (d) => d.cells[i].source }, { header: `${m.name} - canal`, value: (d) => d.cells[i].channel },
    ]),
  ];
  const c = data.criteria;
  const { content, mime } = buildExport(format, data.days, cols, 'Rate shopper', [
    `Groupe : ${data.group.name}`, `Période : ${data.from} au ${data.to}`, `Analyse du ${moment(data.asOf)}`, `Critères : ${c.los ?? 'toutes'} nuit(s), ${c.guests ?? 'toutes'} personne(s), canal ${c.channel ?? 'tous'}, conditions ${c.plan ?? 'toutes'}`,
    `Relevés de plus de ${c.maxAgeHours} h exclus des calculs`, `Devise : ${c.currency}`,
  ]);
  downloadText(`rate-shopper-${data.from}-${data.to}.${format}`, content, mime);
}

export const RateGrid: React.FC<{ data: Analysis; onOpenNight: (date: string) => void; onSettings: () => void }> = ({ data, onOpenNight, onSettings }) => {
  const cur = data.criteria.currency;
  if (!data.members.length) return <Panel><EmptyState title="Aucun concurrent déclaré" description="La grille compare votre tarif à celui des hôtels que vous déclarez." action={<button className={buttonClass.primary} onClick={onSettings}>Déclarer le compset</button>} /></Panel>;
  const head = 'sticky top-0 z-10 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  const val = 'whitespace-nowrap px-3 py-1.5 text-right text-sm tabular-nums text-slate-800 dark:text-slate-200';
  return (
    <Panel title="Grille tarifaire" bodyClassName="p-0"
      subtitle={`${data.group.name}, ${data.members.length} concurrent(s). Tarifs en ${cur}, pour ${data.criteria.los ?? 'toute durée de'} nuit(s) et ${data.criteria.guests ?? 'tout nombre de'} personne(s).`}
      actions={<div className="flex gap-2">{(['xlsx', 'csv'] as const).map((f) => <button key={f} className={buttonClass.secondary} onClick={() => exportGrid(data, f)}><Download size={14} aria-hidden /> {f === 'xlsx' ? 'Excel' : 'CSV'}</button>)}</div>}>
      <div className="max-h-[70vh] overflow-auto" tabIndex={0} role="region" aria-label="Grille des tarifs par nuit et par concurrent">
        <table className="w-full border-collapse">
          <thead><tr>
            <th scope="col" className={cx(head, 'left-0 z-20 text-left')}>Nuit</th>
            <th scope="col" className={cx(head, 'text-right')}>Votre tarif</th><th scope="col" className={cx(head, 'text-right')}>Médiane</th><th scope="col" className={cx(head, 'text-right')}>Min. – max.</th>
            <th scope="col" className={cx(head, 'text-right')}>Rang</th><th scope="col" className={cx(head, 'text-right')}>Indice</th>
            {data.members.map((m) => <th key={m.competitorId} scope="col" title={m.name} className={cx(head, 'min-w-28 max-w-40 border-l border-slate-200 text-right dark:border-slate-700')}><span className="line-clamp-2">{m.name}</span></th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.days.map((d) => (
              <tr key={d.date}>
                <th scope="row" className={cx('sticky left-0 z-[5] whitespace-nowrap px-3 py-1.5 text-left text-sm font-medium', isWeekend(d.date) ? 'bg-slate-50 dark:bg-slate-800' : 'bg-white dark:bg-slate-900')}>
                  <button className="rounded text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300" aria-label={`Détail de la nuit du ${night(d.date, true)}`} onClick={() => onOpenNight(d.date)}>{night(d.date)}</button>
                </th>
                <td className={cx(val, 'font-semibold')} title={d.own ? `Source : ${d.own.source}, ${moment(d.own.asOf)}` : undefined}>{d.own?.stopSell ? <Badge>Vente fermée</Badge> : d.own?.rate != null ? money(d.own.rate, cur) : <span className="font-normal text-slate-500">Inconnu</span>}</td>
                <td className={val}>{money(d.median, cur)}</td>
                <td className={val}>{d.minimum === null ? '—' : `${num(d.minimum)} – ${money(d.maximum, cur)}`}</td>
                <td className={val} title={d.unavailableReason ?? undefined}>{d.rank === null ? <span aria-label={d.unavailableReason ?? 'Indisponible'}>—</span> : `${d.rank} / ${d.rankOf}`}</td>
                <td className={val} title={d.unavailableReason ?? undefined}>{d.index === null ? <span aria-label={d.unavailableReason ?? 'Indisponible'}>—</span> : num(d.index)}</td>
                {d.cells.map((c, i) => <Cell key={c.competitorId} cell={c} name={data.members[i].name} currency={cur} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-x-6 gap-y-1 border-t border-slate-100 px-5 py-3 text-xs text-slate-600 sm:grid-cols-2 dark:border-slate-800 dark:text-slate-300">
        <div><dt className="inline font-medium">Médiane, min., max. :</dt> <dd className="inline">concurrents disponibles, relevé de moins de {age(data.criteria.maxAgeHours)}.</dd></div>
        <div><dt className="inline font-medium">Rang :</dt> <dd className="inline">1 = tarif le plus élevé, votre hôtel compris.</dd></div>
        <div><dt className="inline font-medium">Indice :</dt> <dd className="inline">votre tarif / médiane × 100. Il faut {data.minimumHotels} concurrents comparables.</dd></div>
        <div><dt className="inline font-medium">Cellules :</dt> <dd className="inline">le pourcentage est l'écart au relevé précédent ; « — » signifie qu'aucun relevé n'existe, « Complet » qu'un relevé l'indique.</dd></div>
      </dl>
    </Panel>
  );
};
