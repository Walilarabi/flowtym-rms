import React, { useState } from 'react';
import { Badge, buttonClass, EmptyState, KpiTile, Panel } from '../../components/ui/primitives';
import { demandLevelLabel, skipReasonLabel, strategyLabel } from '../../domain/engineLabels';
import { hotelGet, useLoad } from '../api';
import type { TabProps } from './StrategiesView';
import type { SimCell, Simulation } from './types';
import { day, instant, Loaded, money, muted, Notice, num, pct, periodText, rangeText, RowTh, SelectField, signed, TableWrap, Td, Th, TextField } from './ui';
import { CellDetail } from './CellDetail';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Ce motif n'est pas encore dans engineLabels.ts (fichier partagé). */
export const skipText = (code: string) => code === 'current_rate_outside_strategy_bounds' ? 'tarif actuel hors du tarif minimal ou maximal de la stratégie' : skipReasonLabel(code);
const PAGE = 60;

export function SimulationTab({ supabase, hotel, ov }: TabProps) {
  const [form, setForm] = useState({ from: ov.today, to: addDays(ov.today, 29), strategy: 'active', roomTypeId: '' });
  const [query, setQuery] = useState(form), [show, setShow] = useState('all'), [limit, setLimit] = useState(PAGE), [open, setOpen] = useState<SimCell | null>(null);
  const state = useLoad(() => hotelGet<Simulation>(supabase, hotel.id, 'strategies/simulate', query), [supabase, hotel.id, query]);
  const set = (k: keyof typeof form) => (v: string) => setForm({ ...form, [k]: v });
  const stale = JSON.stringify(form) !== JSON.stringify(query);
  return (
    <div className="space-y-5">
      <Panel>
        <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]" onSubmit={(e) => { e.preventDefault(); setLimit(PAGE); setQuery({ ...form }); }}>
          <TextField label="Première nuit" type="date" value={form.from} min={ov.today} onChange={set('from')} required />
          <TextField label="Dernière nuit (90 au plus)" type="date" value={form.to} min={form.from} onChange={set('to')} required />
          <SelectField label="Stratégie à simuler" value={form.strategy} onChange={set('strategy')} options={[{ value: 'active', label: 'Affectations en vigueur' }, { value: 'none', label: 'Aucune (moteur seul)' }, ...ov.strategies.filter((s) => !s.invalid).map((s) => ({ value: s.id, label: `${s.name} partout` }))]} />
          <SelectField label="Typologie" value={form.roomTypeId} onChange={set('roomTypeId')} options={[{ value: '', label: 'Toutes' }, ...ov.roomTypes.map((r) => ({ value: r.id, label: r.name }))]} />
          <button type="submit" disabled={state.loading} className={buttonClass.primary}>{state.loading ? 'Calcul en cours' : 'Simuler'}</button>
        </form>
        <p className={`mt-3 ${muted}`}>{stale ? 'Critères modifiés : relancez la simulation pour les appliquer.' : 'Rien n\'est enregistré ni transmis. Les recommandations officielles se génèrent et se valident dans « Pricing Intelligent ».'}</p>
      </Panel>
      <Loaded state={state} lines={8}>{(s) => <Results s={s} show={show} setShow={(v) => { setShow(v); setLimit(PAGE); }} limit={limit} more={() => setLimit(limit + PAGE)} open={setOpen} />}</Loaded>
      {open && state.data && <CellDetail cell={open} sim={state.data} supabase={supabase} hotelId={hotel.id} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Results({ s, show, setShow, limit, more, open }: { s: Simulation; show: string; setShow: (v: string) => void; limit: number; more: () => void; open: (c: SimCell) => void }) {
  const cur = s.currency, eur = (n: number) => money(n, cur, 0), m = s.summary;
  const list = s.cells.filter((c) => show === 'all' || (show === 'moves' ? c.status === 'recommendation' : show === 'diff' ? c.status !== 'skipped' && c.withoutStrategy !== null && c.withoutStrategy !== c.proposed : c.status === 'hold' || c.status === 'skipped'));
  const none = 'Prévision ou carnet indisponible sur ces nuits.';
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Mouvements proposés" value={num(m.up + m.down)} hint={`${num(m.up)} hausse(s), ${num(m.down)} baisse(s), ${num(m.hold)} maintien(s)${m.skipped ? `, ${num(m.skipped)} sans tarif exploitable` : ''}`} />
        <KpiTile label="Effet estimé sur le revenu hébergement" value={m.revenue && signed(m.revenue.central, eur)} unavailableReason={none} hint={`Hypothèse : ${rangeText(m.revenue, eur)}`} />
        <KpiTile label="Effet estimé sur les nuitées" value={m.rooms && signed(m.rooms.central, (n) => num(n, 1))} unavailableReason={none} hint={`Hypothèse : ${rangeText(m.rooms, (n) => num(n, 1))}`} />
        <KpiTile label="Effet estimé sur le revenu net" value={m.netRevenue && signed(m.netRevenue.central, eur)} unavailableReason="Commission inconnue." hint={m.contribution ? `Après commission. Contribution : ${signed(m.contribution.central, eur)}` : `Après commission : ${rangeText(m.netRevenue, eur)}`} />
      </div>
      {s.elasticity.basis === 'hypothesis' && <Notice>Les effets reposent sur une sensibilité au prix supposée ({num(s.elasticity.low, 2)} / {num(s.elasticity.central, 2)} / {num(s.elasticity.high, 2)}), pas mesurée. Ils comparent chaque proposition au maintien du tarif actuel ; les bornes additionnent tous les cas défavorables, puis tous les cas favorables.</Notice>}
      <Panel title={`Recommandations simulées, ${periodText(s.from, s.to)}`} bodyClassName="p-0" subtitle={`Plan ${s.ratePlan.code}. Calcul du ${instant(s.asOf)}.`}>
        <div className="px-5 py-4"><SelectField label="Afficher" value={show} onChange={setShow} className="sm:w-72" options={[{ value: 'all', label: 'Toutes les nuits' }, { value: 'moves', label: 'Mouvements de prix' }, { value: 'diff', label: 'Écarts dus à la stratégie' }, { value: 'holds', label: 'Maintiens et nuits non calculées' }]} /></div>
        {list.length ? <>
          <TableWrap label="Recommandations simulées">
            <thead><tr><Th>Nuit</Th><Th>Typologie</Th><Th right>Actuel</Th><Th right>Proposé</Th><Th right>Écart</Th><Th right>Moteur seul</Th><Th>Motif</Th><Th right>Revenu estimé</Th><Th right>Confiance</Th><Th><span className="sr-only">Détail</span></Th></tr></thead>
            <tbody>{list.slice(0, limit).map((c) => c.status === 'skipped' ? (
              <tr key={`${c.stayDate}${c.roomType.id}`}><RowTh><span className="whitespace-nowrap">{day(c.stayDate)}</span></RowTh><Td>{c.roomType.name}</Td><td colSpan={8} className="border-b border-slate-100 px-3 py-2 text-slate-500 dark:border-slate-800 dark:text-slate-400">Non calculée : {skipText(c.reason)}</td></tr>
            ) : (
              <tr key={`${c.stayDate}${c.roomType.id}`}>
                <RowTh><span className="whitespace-nowrap">{day(c.stayDate)}</span></RowTh>
                <Td className="whitespace-nowrap">{c.roomType.name}</Td><Td right>{money(c.current, cur)}</Td>
                <Td right className="font-semibold">{money(c.proposed, cur)}</Td>
                <Td right>{c.status === 'hold' ? 'maintien' : `${signed(c.deltaAmount, (n) => money(n, cur))} (${signed(c.deltaPct, (n) => pct(n))})`}</Td>
                <Td right>{c.withoutStrategy === null || c.withoutStrategy === c.proposed ? <span className={muted}>identique</span> : money(c.withoutStrategy, cur)}</Td>
                <Td className="min-w-52">{c.withoutStrategy !== null && c.withoutStrategy !== c.proposed ? 'Écart choisi par la stratégie' : strategyLabel(c.strategyCode)}{c.strategy && <span className={`block ${muted}`}>{c.strategy.name}, v{c.strategy.version}</span>}</Td>
                <Td right>{c.impact ? signed(c.impact.delta.revenue.central, eur) : '—'}</Td>
                <Td right><Badge tone={c.confidence >= 70 ? 'positive' : c.confidence >= 40 ? 'warning' : 'negative'} title={`Demande ${demandLevelLabel(c.demandLevel).toLowerCase()}`}>{num(c.confidence)} / 100</Badge></Td>
                <Td><button type="button" className={buttonClass.link} onClick={() => open(c)} aria-label={`Détail ${day(c.stayDate)} ${c.roomType.name}`}>Détail</button></Td>
              </tr>
            ))}</tbody>
          </TableWrap>
          {list.length > limit && <div className="px-5 py-3"><button type="button" className={buttonClass.link} onClick={more}>Afficher {num(Math.min(PAGE, list.length - limit))} lignes de plus sur {num(list.length - limit)}</button></div>}
        </> : <EmptyState compact title="Aucune ligne" description={show === 'moves' ? 'Le moteur maintient tous les tarifs de la période. Le détail de chaque nuit explique pourquoi.' : show === 'diff' ? 'La stratégie donne partout le même prix que le moteur seul.' : undefined} />}
      </Panel>
    </div>
  );
}
