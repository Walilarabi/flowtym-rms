import React, { useState } from 'react';
import { Badge, buttonClass, cx, KpiTile, Panel } from '../../components/ui/primitives';
import { dateFr, dateTimeFr, dayFr, Field, money, Notice, num, pct, ScrollTable, Segmented, signed, table, toNumber, variationTone } from '../commercial/ui';
import { PROPOSAL, type AnalysisResult } from './model';

type Props = { result: AnalysisResult; stored: boolean; stale: boolean; busy: boolean; canShift: boolean; onShift: (days: number) => void; onScenarios: (rates: number[], sizes: number[]) => void };
const parseList = (s: string) => s.split(/[;\s]+/).map((x) => toNumber(x)).filter((x): x is number => x !== null && Number.isFinite(x) && x > 0);

export const GroupResult: React.FC<Props> = ({ result, stored, stale, busy, canShift, onShift, onScenarios }) => {
  const { analysis: a, context: c, scenarios, alternatives } = result;
  const cur = c.currency, p = PROPOSAL[a.proposal];
  const [view, setView] = useState<'prudent' | 'central'>('prudent');
  const [rates, setRates] = useState(scenarios[0]?.cells.map((x) => x.rate).join(' ; ') ?? '');
  const [sizes, setSizes] = useState(scenarios.map((x) => x.sizePct).join(' ; '));
  const r = parseList(rates), s = parseList(sizes);
  return (
    <div className="space-y-4">
      <Panel title="Proposition de l'analyse" subtitle={`${stored ? 'Analyse enregistrée' : 'Simulation non enregistrée'}, calculée le ${dateTimeFr(c.computedAt)}. La décision reste la vôtre.`} actions={<Badge tone={p.tone}>{p.label}</Badge>}>
        {stale && <div className="mb-3"><Notice tone="warning">La saisie a changé depuis ce calcul. Relancez l'analyse.</Notice></div>}
        <p className="text-base font-semibold text-slate-900 dark:text-white">{p.label}{a.targetRate !== null && a.proposal === 'negotiate' && ` à ${money(a.targetRate, cur)} minimum par chambre payante`}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">{a.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
        {result.typeWarnings.length > 0 && <div className="mt-3"><Notice tone="warning">Typologies à vérifier : {result.typeWarnings.join(' ')}</Notice></div>}
      </Panel>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Tarif minimal, demande haute" value={a.cases ? money(a.cases.prudent.minimumRate, cur, 2) : null} unavailableReason={a.reasons[0]} hint={a.cases ? `Demande médiane : ${money(a.cases.central.minimumRate, cur, 2)}. Couvre coûts et individuels déplacés.` : undefined} />
        <KpiTile label="Seuil de rentabilité seul" value={money(a.group.breakEvenRate, cur, 2)} hint="Couvre les seuls coûts connus du groupe, sans le déplacement." />
        <KpiTile label="Valeur nette, demande haute" value={a.cases?.prudent.netValue == null ? null : signed(a.cases.prudent.netValue, (v) => money(v, cur))} unavailableReason={a.cases ? 'Aucun tarif proposé' : 'Calcul impossible'} hint={a.cases ? `Demande médiane : ${signed(a.cases.central.netValue, (v) => money(v, cur))}` : undefined} />
        <KpiTile label="Coût d'opportunité" value={a.cases ? money(a.cases.prudent.displacedContribution, cur) : null} unavailableReason="Calcul impossible" hint={a.cases ? `${num(a.cases.prudent.displacedRooms, 1)} nuitées individuelles déplacées en demande haute, ${num(a.cases.central.displacedRooms, 1)} en médiane` : undefined} />
      </div>
      <Panel title="D'où vient la valeur" subtitle="Contribution = ce qui reste après commission, distribution et coûts variables connus.">
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {([
            [`CA hébergement (${num(a.paidRoomNights)} nuitées payantes sur ${num(a.roomNights)})`, money(a.group.roomRevenue, cur)], ['Commission du groupe', signed(a.group.commission === null ? null : -a.group.commission, (v) => money(v, cur))],
            ['Coûts variables connus', signed(-a.group.variableCosts, (v) => money(v, cur))], ['Contribution restauration et séminaire', money(a.group.ancillaryContribution, cur)],
            ['Contribution nette du groupe', money(a.group.netContribution, cur)], ['Prix moyen individuel prévu sur le séjour', `${money(c.transientAdr, cur)}${c.rateVsTransientPct === null ? '' : ` (tarif du groupe ${signed(c.rateVsTransientPct, (v) => pct(v))})`}`],
          ] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b border-slate-100 pb-2 dark:border-slate-800"><dt className="text-slate-600 dark:text-slate-300">{k}</dt><dd className="text-right font-medium tabular-nums text-slate-900 dark:text-white">{v}</dd></div>)}
        </dl>
        {a.dataGaps.length > 0 && <div className="mt-4"><Notice tone="warning"><span className="font-medium">Données manquantes</span><ul className="mt-1 list-disc space-y-0.5 pl-4">{a.dataGaps.map((g) => <li key={g}>{g}</li>)}</ul></Notice></div>}
        <details className="mt-3 text-sm text-slate-600 dark:text-slate-300"><summary className="cursor-pointer font-medium">Hypothèses et sources</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">{a.assumptions.map((x) => <li key={x}>{x}</li>)}
            <li>Distribution des individuels : {c.distributionPct === null ? 'inconnue' : pct(c.distributionPct)} ({c.distributionSource}).</li>
            <li>Carnet : {c.reservationsSource ?? 'aucune source'}, export du {dateTimeFr(c.reservationsAsOf)}. Prévision : modèle {c.forecastModel}.</li></ul></details>
      </Panel>
      <Panel title="Nuit par nuit" bodyClassName="p-0" subtitle="Déplacés : individuels que le groupe empêche de loger, en demande médiane puis haute.">
        <ScrollTable label="Analyse par nuit">
          <thead><tr>{['Nuit', 'Capacité', 'Réservées', 'Autres groupes', 'Libres', 'Groupe', 'Demande individuelle', 'Déplacés', 'Prix moyen prévu', 'Coût (dem. haute)'].map((h, i) => <th key={h} scope="col" className={i ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
          <tbody>{a.nights.map((n) => <tr key={n.date}>
            <th scope="row" className={table.rowHead}>{dayFr(n.date)}</th>
            <td className={table.td}>{num(n.capacity)}</td><td className={table.td}>{num(n.booked)}</td>
            <td className={table.td}>{num(n.otherConfirmed)}{n.otherOptions > 0 && ` + ${n.otherOptions} en option`}</td>
            <td className={table.td}>{num(n.free)}</td><td className={cx(table.td, 'font-semibold')}>{num(n.groupRooms)}{(n.shortfall ?? 0) > 0 && <span className="ml-1 text-rose-700 dark:text-rose-300">({n.shortfall} de trop)</span>}</td>
            {n.reason && n.demand.central === null ? <td colSpan={4} className={cx(table.td, 'text-amber-800 dark:text-amber-200')}>Non calculé : {n.reason}</td> : <>
              <td className={table.td}>{num(n.demand.central, 1)} / {num(n.demand.prudent, 1)}</td><td className={table.td}>{num(n.displacedRooms.central, 1)} / {num(n.displacedRooms.prudent, 1)}</td>
              <td className={table.td}>{money(n.transientAdr, cur)}</td><td className={table.td}>{money(n.displacedContribution.prudent, cur)}</td></>}
          </tr>)}</tbody>
        </ScrollTable>
      </Panel>
      {scenarios.length > 0 && <Panel title="Tarifs et tailles comparés" subtitle="Valeur nette du groupe face aux individuels déplacés. Restauration et séminaire suivent la taille." bodyClassName="p-0"
        actions={<Segmented label="Cas affiché" value={view} onChange={setView} options={[{ id: 'prudent', label: 'Demande haute' }, { id: 'central', label: 'Demande médiane' }]} />}>
        <ScrollTable label="Valeur nette par tarif et par taille">
          <thead><tr><th scope="col" className={table.thLeft}>Taille du bloc</th>{scenarios[0].cells.map((x) => <th key={x.rate} scope="col" className={table.th}>{money(x.rate, cur)}</th>)}<th scope="col" className={table.th}>Minimum (dem. haute)</th></tr></thead>
          <tbody>{scenarios.map((row) => <tr key={row.sizePct}>
            <th scope="row" className={table.rowHead}>{num(row.sizePct)} % <span className="font-normal text-slate-500 dark:text-slate-400">({num(row.roomNights)} nuitées, {num(row.peakRooms)} ch. au plus)</span></th>
            {row.feasible ? row.cells.map((x) => <td key={x.rate} className={cx(table.td, variationTone(x.netValue[view]))}>{signed(x.netValue[view], (v) => money(v, cur))}</td>) : <td colSpan={row.cells.length} className={cx(table.td, 'text-rose-700 dark:text-rose-300')}>Ne tient pas sans déloger</td>}
            <td className={table.td}>{money(row.minimumRate, cur, 2)}</td></tr>)}</tbody>
        </ScrollTable>
        <form className="flex flex-wrap items-end gap-3 px-5 py-4" onSubmit={(e) => { e.preventDefault(); if (r.length && s.length) onScenarios(r, s); }}>
          <Field label="Tarifs à comparer (8 au plus)" className="w-full sm:w-64">{(f) => <input {...f} value={rates} onChange={(e) => setRates(e.target.value)} />}</Field>
          <Field label="Tailles en % (6 au plus)" className="w-full sm:w-56">{(f) => <input {...f} value={sizes} onChange={(e) => setSizes(e.target.value)} />}</Field>
          <button className={buttonClass.secondary} disabled={busy || !r.length || !s.length}>Recalculer la grille</button>
        </form>
      </Panel>}
      {alternatives.length > 1 && <Panel title="Autres dates" subtitle="Même groupe décalé de 14 jours au plus, du tarif minimal le plus bas au plus haut (demande haute)." bodyClassName="p-0">
        <ScrollTable label="Dates alternatives">
          <thead><tr>{['Séjour', 'Décalage', 'Tarif minimal', 'Déplacés', 'Valeur nette', 'Proposition', ''].map((h, i) => <th key={h || 'action'} scope="col" className={i ? table.th : table.thLeft}>{h || <span className="sr-only">Action</span>}</th>)}</tr></thead>
          <tbody>{[...alternatives.slice(0, 6), ...alternatives.slice(6).filter((x) => x.shift === 0)].map((x) => <tr key={x.shift} className={x.shift === 0 ? table.total : undefined}>
            <th scope="row" className={table.rowHead}>{dateFr(x.arrival, { weekday: 'short', day: '2-digit', month: 'short' })} au {dateFr(x.departure, { weekday: 'short', day: '2-digit', month: 'short' })}</th>
            <td className={table.td}>{x.shift === 0 ? 'Dates demandées' : `${signed(x.shift, String)} j`}</td><td className={table.td}>{x.feasible ? money(x.minimumRate, cur, 2) : 'Complet'}</td>
            <td className={table.td}>{num(x.displacedRooms, 1)}</td><td className={cx(table.td, variationTone(x.netValue))}>{signed(x.netValue, (v) => money(v, cur))}</td>
            <td className={table.td}><Badge tone={PROPOSAL[x.proposal].tone}>{PROPOSAL[x.proposal].label}</Badge></td>
            <td className={table.td}>{x.shift !== 0 && canShift && <button type="button" className={buttonClass.link} onClick={() => onShift(x.shift)}>Utiliser ces dates</button>}</td></tr>)}</tbody>
        </ScrollTable>
      </Panel>}
    </div>
  );
};
