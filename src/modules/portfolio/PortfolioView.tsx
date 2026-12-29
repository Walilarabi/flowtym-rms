import React, { useMemo, useState } from 'react';
import { Badge, buttonClass, cx, EmptyState, KpiTile, PageHeader, Panel, type Tone } from '../../components/ui/primitives';
import { consolidate, kpis, type Consolidation } from '../../../supabase/functions/revenue-api/_shared/portfolio';
import type { ModuleViewProps } from '../types';
import { dateFr, Field, inputClass, LoadError, LoadingBlock, money, Notice, num, pct, ScrollTable, Segmented, signed, table } from '../commercial/ui';
import { FxPanel } from './FxPanel';
import { HotelTable } from './HotelTable';
import { usePortfolio, type Period, type Summary } from './usePortfolio';

const PERIODS: Array<{ id: Period; label: string }> = [{ id: 'month', label: 'Mois en cours' }, { id: 'next_month', label: 'Mois prochain' }, { id: 'next30', label: '30 jours' }, { id: 'next90', label: '90 jours' }];
export default function PortfolioView({ supabase, onSelectHotel, onNavigate, showToast }: ModuleViewProps) {
  const [period, setPeriod] = useState<Period>('month');
  const [target, setTarget] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'behind' | 'alerts'>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { list, summaries, failed, loading, refresh, retry } = usePortfolio(supabase, period);
  const hotels = useMemo(() => list.data?.hotels ?? [], [list.data]);
  const currencies = [...new Set(hotels.map((h) => h.currency))].sort();
  const main = [...currencies].sort((a, b) => hotels.filter((h) => h.currency === b).length - hotels.filter((h) => h.currency === a).length)[0] ?? 'EUR';
  const currency = target ?? main;
  const loaded = hotels.map((h) => summaries.get(h.id)).filter((s): s is Summary => !!s);
  const today = (list.data?.asOf ?? '').slice(0, 10);
  const shown = hotels.filter((h) => {
    const s = summaries.get(h.id);
    if (search && !`${h.name} ${h.city ?? ''}`.toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr'))) return false;
    if (filter === 'alerts') return !!s?.alerts.length || failed.has(h.id);
    if (filter === 'behind') return !!s && s.landing.revenue !== null && s.budget.revenue !== null && s.landing.revenue < s.budget.revenue;
    return true;
  });
  if (list.error) return <LoadError message={list.error} onRetry={list.reload} />;
  if (!list.data) return <LoadingBlock label="Chargement des hôtels" />;
  if (!hotels.length) return <Panel><EmptyState title="Aucun hôtel accessible" description="Votre compte n'est rattaché à aucun hôtel actif." /></Panel>;
  const result = loaded.length ? consolidate(loaded, currency, list.data.rates, today) : null;
  const compared = loaded.filter((s) => picked.has(s.hotelId)), range = loaded[0]?.period;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Tous vos hôtels" title="Portefeuille" description={range ? `${hotels.length} hôtels, du ${dateFr(range.from)} au ${dateFr(range.to)}. Réalisé et carnet à ce jour, atterrissage prévu.` : `${hotels.length} hôtels`}
        actions={<><Segmented<Period> label="Période" value={period} onChange={setPeriod} options={PERIODS} /><button type="button" className={buttonClass.secondary} disabled={loading} onClick={refresh}>{loading ? `${loaded.length} sur ${hotels.length}` : 'Actualiser'}</button></>} />
      <p role="status" className="sr-only">{loading ? 'Calcul en cours' : `${loaded.length} hôtels calculés`}</p>
      {failed.size > 0 && <Notice tone="error">{failed.size} hôtel(s) non lus : {[...new Set(failed.values())].join(' ; ')}. <button type="button" className={buttonClass.link} onClick={retry}>Réessayer</button></Notice>}
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><label htmlFor="pf-cur">Consolider en</label><select id="pf-cur" className={cx(inputClass, '!w-24')} value={currency} onChange={(e) => setTarget(e.target.value)}>{[...new Set([...currencies, 'EUR'])].sort().map((c) => <option key={c}>{c}</option>)}</select>
        {loaded.length < hotels.length && <span>Totaux provisoires : {loaded.length} hôtels sur {hotels.length}.</span>}</div>
      {result?.status === 'per_currency' && <Notice tone="warning">Pas de total unique : il manque un taux de change {result.missing.join(', ')} vers {currency}. Les totaux sont donnés par devise ; {list.data.canManageRates ? 'saisissez le taux ci-dessous pour consolider.' : 'un administrateur ou un revenue manager peut saisir le taux.'}</Notice>}
      {!result ? <LoadingBlock label="Calcul des totaux" /> : result.status === 'consolidated' ? <Totals c={result.total} /> : result.byCurrency.map((c) => <section key={c.currency} aria-label={`Total ${c.currency}`} className="space-y-2"><h2 className="text-sm font-semibold text-slate-900 dark:text-white">{c.currency}, {c.hotels} hôtel(s)</h2><Totals c={c} /></section>)}
      <Panel title="Hôtels" subtitle="Ouvrez un hôtel en cliquant sur son nom ; cochez-en pour les comparer." bodyClassName="p-0">
        <div className="flex flex-wrap items-end gap-3 px-5 py-3">
          <Field label="Rechercher" className="w-full sm:w-56">{(p) => <input {...p} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nom ou ville" />}</Field>
          <Segmented label="Filtre" value={filter} onChange={setFilter} options={[{ id: 'all', label: 'Tous' }, { id: 'behind', label: 'Sous le budget' }, { id: 'alerts', label: 'À vérifier' }]} />
        </div>
        <HotelTable hotels={shown} summaries={summaries} failed={failed} picked={picked} onPick={(id) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; })} onOpen={(id) => { onSelectHotel(id); onNavigate('command'); }} />
      </Panel>
      {picked.size > 0 && <Compare hotels={compared} onClear={() => setPicked(new Set())} />}
      <FxPanel supabase={supabase} rates={list.data.rates} canManage={list.data.canManageRates} currencies={currencies} target={currency} today={today} onSaved={() => { showToast('Taux enregistré'); list.reload(); }} />
    </div>
  );
}

const tone = (v: number | null): Tone => v === null || Math.abs(v) < 0.05 ? 'neutral' : v > 0 ? 'positive' : 'negative';
const Totals: React.FC<{ c: Consolidation }> = ({ c }) => {
  const now = c.blocks.current, land = c.blocks.landing, cur = c.currency;
  const missing = (b: Consolidation['blocks']['current']) => b.excluded.length ? `Sans ${b.excluded.slice(0, 2).join(', ')}${b.excluded.length > 2 ? ` et ${b.excluded.length - 2} autre(s)` : ''}` : null;
  return <>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <KpiTile label="CA prévu à l'atterrissage" value={land.value ? money(land.value.revenue, cur) : null} unavailableReason="Aucun hôtel complet" delta={c.landingVsBudgetPct.value === null ? null : { text: `${signed(c.landingVsBudgetPct.value, (x) => num(x, 1))} % / budget`, tone: tone(c.landingVsBudgetPct.value) }} hint={missing(land) ?? `${c.landingVsBudgetPct.hotels} hôtel(s) avec budget`} />
      <KpiTile label="CA réalisé et carnet" value={now.value ? money(now.value.revenue, cur) : null} unavailableReason="Aucun hôtel complet" hint={missing(now) ?? (c.pickup7 === null ? 'Pickup 7 jours indisponible' : `Pickup 7 jours : ${signed(c.pickup7, (x) => num(x))} nuitées`)} />
      <KpiTile label="Occupation à ce jour" value={now.value ? pct(now.value.occupancyPct) : null} unavailableReason="Aucun hôtel complet" hint={land.value ? `Prévue : ${pct(land.value.occupancyPct)}` : undefined} />
      <KpiTile label="RevPAR à ce jour" value={now.value ? money(now.value.revpar, cur, 2) : null} unavailableReason="Aucun hôtel complet" hint={now.value ? `ADR ${money(now.value.adr, cur, 2)}` : undefined} />
    </div>
    <p className="text-xs text-slate-500 dark:text-slate-400">Totaux calculés sur la somme des nuitées, chambres et CA, jamais sur une moyenne d'hôtels. Atterrissage face à N-1 : {c.landingVsLastYearPct.value === null ? 'indisponible' : `${signed(c.landingVsLastYearPct.value, (x) => pct(x))} sur ${c.landingVsLastYearPct.hotels} hôtel(s) comparables`}.{c.ratesUsed.map((r) => ` ${r.currency} converti à ${num(r.rate, 4)} (${r.source}, ${dateFr(r.rateDate)}${r.inverted ? ', taux inversé' : ''}).`).join('')}</p>
  </>;
};

const Compare: React.FC<{ hotels: Summary[]; onClear: () => void }> = ({ hotels, onClear }) => {
  const rows: Array<[string, (s: Summary) => string]> = [
    ['Chambres', (s) => num(s.roomCount)], ['Occupation à ce jour', (s) => pct(kpis(s.current)?.occupancyPct)], ['ADR', (s) => money(kpis(s.current)?.adr, s.currency, 2)], ['RevPAR', (s) => money(kpis(s.current)?.revpar, s.currency, 2)], ['Occupation prévue', (s) => pct(kpis(s.landing)?.occupancyPct)],
    ['CA prévu', (s) => money(s.landing.revenue, s.currency)], ['CA budget', (s) => money(s.budget.revenue, s.currency)], ['CA N-1', (s) => money(s.lastYear.revenue, s.currency)], ['Pickup 7 jours, nuitées', (s) => signed(s.pickup7, (x) => num(x))], ['Pickup 7 jours, CA', (s) => signed(s.pickupRevenue7, (x) => money(x, s.currency))],
  ];
  return <Panel title={<span className="flex items-center gap-2">Comparaison <Badge tone="neutral">{hotels.length} hôtel(s)</Badge></span>} subtitle="Chaque hôtel dans sa devise." bodyClassName="p-0" actions={<button type="button" className={buttonClass.secondary} onClick={onClear}>Effacer</button>}>
    <ScrollTable label="Comparaison des hôtels choisis"><thead><tr><th scope="col" className={table.thLeft}>Indicateur</th>{hotels.map((h) => <th key={h.hotelId} scope="col" className={table.th}>{h.name}</th>)}</tr></thead>
      <tbody>{rows.map(([label, f]) => <tr key={label}><th scope="row" className={table.rowHead}>{label}</th>{hotels.map((h) => <td key={h.hotelId} className={table.td}>{f(h)}</td>)}</tr>)}</tbody></ScrollTable>
  </Panel>;
};
