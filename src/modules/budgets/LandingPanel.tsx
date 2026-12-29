import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, buttonClass, cx, KpiTile, Panel, type Tone } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import { dateTimeFr, LoadError, LoadingBlock, money, monthFr, Notice, num, pct, ScrollTable, Segmented, signed, table, variationTone } from '../commercial/ui';
import { REF_LABEL, type LandingResponse, type MonthRow, type RefKey, type ScenarioInput } from './model';
import { ScenarioPanel } from './ScenarioPanel';

const REFS: RefKey[] = ['budget', 'reforecast', 'lastYear', 'twoYears'];
const tone = (v: number | null | undefined): Tone => v == null || Math.abs(v) < 0.05 ? 'neutral' : v > 0 ? 'positive' : 'negative';
const Legend: React.FC<{ color: string; line?: boolean; children: React.ReactNode }> = ({ color, line, children }) => <span className="inline-flex items-center gap-1.5"><span aria-hidden className={line ? 'h-0.5 w-4' : 'h-2.5 w-2.5 rounded-sm'} style={{ background: color }} />{children}</span>;

export const LandingPanel: React.FC<{ supabase: SupabaseClient; hotelId: string; view: 'year' | 'rolling'; year: number; onOpenBudget: () => void }> = ({ supabase, hotelId, view, year, onOpenBudget }) => {
  const [ref, setRef] = useState<RefKey>('budget');
  const [scenario, setScenario] = useState<ScenarioInput | null>(null);
  const { data, loading, error, reload } = useLoad(() => hotelGet<LandingResponse>(supabase, hotelId, 'budgets/landing', { view, year, ...(scenario ?? {}) }), [supabase, hotelId, view, year, scenario]);
  if (error) return <LoadError message={error} onRetry={() => { setScenario(null); reload(); }} />;
  if (!data) return <LoadingBlock label="Calcul de l'atterrissage" />;
  const cur = data.currency, t = data.total, v = t.variances[ref], m = (x: number | null | undefined) => money(x, cur);
  const what = view === 'rolling' ? '12 mois glissants' : `exercice ${data.year}`;
  const partial = `Total partiel : ${num(t.knownNights)} nuits connues sur ${num(t.nights)}`;
  const delta = (value: number | null | undefined, unit: string) => v && value != null ? { text: `${signed(value, (n) => num(n, 1))} ${unit}`, tone: tone(value) } : null;
  const chart = data.months.map((r) => ({ month: monthFr(r.month), realised: r.realised.revenue, booked: r.onTheBooks.revenue, toCome: Math.max(0, r.toCome.revenue), reference: r.references[ref]?.revenue ?? null }));
  return (
    <div className={cx('space-y-4', loading && 'opacity-60')} aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><span>Comparer à</span><Segmented label="Référence de comparaison" value={ref} onChange={setRef} options={REFS.map((id) => ({ id, label: REF_LABEL[id] }))} /></div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Carnet : export du {dateTimeFr(data.meta.sources.reservationsAsOf)}. Montants HT.</p>
      </div>
      {data.references[ref].months === 0 ? <Notice>{data.references[ref].reason}. {ref !== 'lastYear' && ref !== 'twoYears' && <button type="button" className={buttonClass.link} onClick={onOpenBudget}>Préparer un budget</button>}</Notice>
        : <p className="text-xs text-slate-500 dark:text-slate-400">Référence : {data.references[ref].label}{data.references[ref].reason && ` (${data.references[ref].months} mois sur 12, ${data.references[ref].reason.toLowerCase()} pour les autres)`}.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label={`CA hébergement, ${what}`} value={t.landing.revenue === null ? null : m(t.landing.revenue)} unavailableReason="Aucune nuit connue" delta={delta(v?.revenuePct, '%')} hint={!t.complete ? partial : v ? `${signed(v.revenue, m)} face à ${REF_LABEL[ref]}${v.months < 12 ? `, sur ${v.months} mois comparables` : ''}` : 'Pas de comparaison possible'} />
        <KpiTile label="Occupation" value={t.landing.occupancyPct === null ? null : pct(t.landing.occupancyPct)} unavailableReason={partial} delta={delta(v?.occupancyPoints, 'pt')} hint={`${num(t.landing.rooms)} nuitées`} />
        <KpiTile label="Prix moyen (ADR)" value={t.landing.adr === null ? null : money(t.landing.adr, cur, 2)} unavailableReason={partial} delta={delta(v?.adrPct, '%')} hint="CA hébergement / nuitées vendues" />
        <KpiTile label="RevPAR" value={t.landing.revpar === null ? null : money(t.landing.revpar, cur, 2)} unavailableReason={partial} hint="CA hébergement / nuitées disponibles" />
      </div>
      <Panel title="CA hébergement par mois" subtitle="Réalisé et carnet sont observés ; le reste à venir est une prévision.">
        <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300"><Legend color="#6d28d9">Réalisé</Legend><Legend color="#a78bfa">Carnet</Legend><Legend color="#cbd5e1">À venir (prévision)</Legend><Legend color="#0f766e" line>{REF_LABEL[ref]}</Legend></div>
        <div className="h-64" role="img" aria-label="Histogramme du chiffre d'affaires par mois ; les mêmes chiffres figurent dans le tableau suivant.">
          <ResponsiveContainer width="100%" height="100%"><ComposedChart data={chart} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#94a3b8" strokeOpacity={0.25} />
            <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={8} />
            <YAxis width={52} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} tickFormatter={(x: number) => `${num(x / 1000)} k`} />
            <Tooltip isAnimationActive={false} formatter={(x, name) => [m(Number(x)), name]} contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12, color: '#0f172a' }} />
            <Bar dataKey="realised" name="Réalisé" stackId="a" fill="#6d28d9" isAnimationActive={false} maxBarSize={36} />
            <Bar dataKey="booked" name="Carnet" stackId="a" fill="#a78bfa" isAnimationActive={false} maxBarSize={36} />
            <Bar dataKey="toCome" name="À venir" stackId="a" fill="#cbd5e1" isAnimationActive={false} maxBarSize={36} />
            <Line dataKey="reference" name={REF_LABEL[ref]} stroke="#0f766e" strokeWidth={2} dot={{ r: 3, fill: '#0f766e' }} isAnimationActive={false} connectNulls={false} />
          </ComposedChart></ResponsiveContainer>
        </div>
      </Panel>
      <Panel title={`Atterrissage et écart à ${REF_LABEL[ref]}`} subtitle="Écart = effet volume (nuitées, au prix de la référence) + effet prix (le reste). La somme est exacte." bodyClassName="p-0">
        <ScrollTable label="Atterrissage par mois">
          <thead>
            <tr><th scope="col" rowSpan={2} className={table.thLeft}>Mois</th><th scope="colgroup" colSpan={3} className={cx(table.th, '!text-center')}>Construction du CA</th><th scope="colgroup" colSpan={4} className={cx(table.th, '!text-center')}>Atterrissage</th><th scope="colgroup" colSpan={5} className={cx(table.th, '!text-center')}>Écart à {REF_LABEL[ref]}</th></tr>
            <tr>{['Réalisé', 'Carnet', 'À venir', 'Nuitées', 'Occupation', 'ADR', 'CA', 'CA référence', 'Écart CA', 'dont volume', 'dont prix', 'Écart occupation'].map((h) => <th key={h} scope="col" className={table.th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {data.months.map((r) => <LandingRow key={r.month} row={r} refKey={ref} currency={cur} />)}
            <tr className={table.total}><th scope="row" className={table.rowHead}>Total</th>
              <td className={table.td}>{m(t.realised.revenue)}</td><td className={table.td}>{m(t.onTheBooks.revenue)}</td><td className={table.td}>{m(t.toCome.revenue)}</td>
              <td className={table.td}>{num(t.landing.rooms)}</td><td className={table.td}>{pct(t.landing.occupancyPct)}</td><td className={table.td}>{money(t.landing.adr, cur, 2)}</td><td className={table.td}>{m(t.landing.revenue)}</td>
              <td className={table.td}>{m(v?.reference.revenue)}{v && v.months < 12 && <span className="block text-xs font-normal">{v.months} mois</span>}</td>
              <td className={cx(table.td, variationTone(v?.revenue))}>{signed(v?.revenue, m)}</td><td className={cx(table.td, variationTone(v?.volumeEffect))}>{signed(v?.volumeEffect, m)}</td><td className={cx(table.td, variationTone(v?.priceEffect))}>{signed(v?.priceEffect, m)}</td>
              <td className={cx(table.td, variationTone(v?.occupancyPoints))}>{signed(v?.occupancyPoints, (x) => `${num(x, 1)} pt`)}</td></tr>
          </tbody>
        </ScrollTable>
        {data.months.some((r) => r.toCome.revenue < 0) && <p className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300">Un montant « À venir » négatif signifie que la prévision est inférieure au carnet : annulations attendues, ou prix prévu plus bas que le prix déjà réservé. La prévision de prix ne reprend pas encore le CA déjà au carnet.</p>}
        {v && v.capacityEffect !== null && Math.abs(v.capacityEffect) >= 1 && <p className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300">Dans l'effet volume : {signed(v.capacityEffect, m)} viennent de la capacité (jours du mois, chambres hors service) et {signed(v.occupancyEffect, m)} de l'occupation.</p>}
      </Panel>
      <ScenarioPanel data={data} busy={loading} onApply={setScenario} />
      <PacePanel data={data} />
      {data.meta.unavailable.length > 0 && <Notice>Données absentes : {data.meta.unavailable.map((u) => `${u.field} (${u.reason})`).join(' ; ')}</Notice>}
    </div>
  );
};

const LandingRow: React.FC<{ row: MonthRow; refKey: RefKey; currency: string }> = ({ row: r, refKey, currency }) => {
  const v = r.variances[refKey], reference = r.references[refKey], m = (x: number | null | undefined) => money(x, currency);
  return (
    <tr>
      <th scope="row" className={table.rowHead}>{monthFr(r.month)}{!r.complete && <span className="ml-2"><Badge tone="warning" title={r.missing.join(', ') || 'Aucune donnée'}>{r.knownNights} nuits sur {r.nights}</Badge></span>}</th>
      <td className={table.td}>{m(r.realised.revenue)}</td><td className={table.td}>{m(r.onTheBooks.revenue)}</td><td className={table.td}>{m(r.toCome.revenue)}</td>
      <td className={table.td}>{r.knownNights ? num(r.landing.rooms) : '–'}</td><td className={table.td}>{pct(r.landing.occupancyPct)}</td><td className={table.td}>{money(r.landing.adr, currency, 2)}</td><td className={cx(table.td, 'font-semibold')}>{m(r.landing.revenue)}</td>
      <td className={table.td}>{m(reference?.revenue)}</td>
      <td className={cx(table.td, variationTone(v?.revenue))}>{signed(v?.revenue, m)}{v?.revenuePct != null && <span className="ml-1 text-xs">({signed(v.revenuePct, (x) => pct(x))})</span>}</td>
      <td className={cx(table.td, variationTone(v?.volumeEffect))}>{signed(v?.volumeEffect, m)}</td><td className={cx(table.td, variationTone(v?.priceEffect))}>{signed(v?.priceEffect, m)}</td>
      <td className={cx(table.td, variationTone(v?.occupancyPoints))}>{signed(v?.occupancyPoints, (x) => `${num(x, 1)} pt`)}</td>
    </tr>
  );
};

/** Carnet d'aujourd'hui contre carnet N-1 au même délai avant l'arrivée, sur les seules nuits comparables. */
const PacePanel: React.FC<{ data: LandingResponse }> = ({ data }) => {
  const rows = data.months.filter((r) => r.pace), m = (x: number | null) => money(x, data.currency);
  return (
    <Panel title="Carnet face à N-1, à la même date de réservation" subtitle="Nuits à venir pour lesquelles un carnet N-1 existe au même délai avant l'arrivée." bodyClassName={rows.length ? 'p-0' : undefined}>
      {!rows.length ? <p className="text-sm text-slate-600 dark:text-slate-300">{data.months.every((r) => r.onTheBooks.rooms === 0 && r.complete) ? 'Cette période est entièrement réalisée.' : "Aucune photo de carnet N-1 à ce délai : la comparaison viendra avec l'historique des carnets."}</p> : (
        <ScrollTable label="Carnet face à N-1 à la même date de réservation">
          <thead><tr>{['Mois', 'Nuits comparées', 'Nuitées au carnet', 'N-1 même délai', 'Écart', 'CA au carnet', 'CA N-1 même délai', 'Écart CA'].map((h, i) => <th key={h} scope="col" className={i ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
          <tbody>{rows.map(({ month, pace: p }) => p && <tr key={month}><th scope="row" className={table.rowHead}>{monthFr(month)}</th>
            <td className={table.td}>{p.nights} sur {p.futureNights}</td><td className={table.td}>{num(p.rooms)}</td><td className={table.td}>{num(p.lastYearRooms)}</td><td className={cx(table.td, variationTone(p.rooms - p.lastYearRooms))}>{signed(p.rooms - p.lastYearRooms, (x) => num(x))}</td>
            <td className={table.td}>{m(p.revenue)}</td><td className={table.td}>{m(p.lastYearRevenue)}</td><td className={cx(table.td, variationTone(p.revenue === null || p.lastYearRevenue === null ? null : p.revenue - p.lastYearRevenue))}>{p.revenue === null || p.lastYearRevenue === null ? '–' : signed(p.revenue - p.lastYearRevenue, m)}</td></tr>)}</tbody>
        </ScrollTable>)}
    </Panel>
  );
};
