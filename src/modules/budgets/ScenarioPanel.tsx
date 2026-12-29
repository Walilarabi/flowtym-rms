import React, { useState } from 'react';
import type { Performance } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';
import { buttonClass, cx, Panel } from '../../components/ui/primitives';
import { dateFr, Field, money, Notice, num, pct, ScrollTable, signed, table, toNumber, variationTone } from '../commercial/ui';
import type { LandingResponse, ScenarioInput } from './model';

const RHO = [{ v: 0, l: '0 : nuits indépendantes' }, { v: 0.25, l: '0,25' }, { v: 0.5, l: '0,5 : hypothèse par défaut' }, { v: 0.75, l: '0,75' }, { v: 1, l: '1 : tout se dégrade ensemble' }];
export const ScenarioPanel: React.FC<{ data: LandingResponse; busy: boolean; onApply: (s: ScenarioInput) => void }> = ({ data, busy, onApply }) => {
  const s = data.scenario, first = data.months[0].month, end = data.months[11].month, last = `${end.slice(0, 8)}${data.months[11].nights}`;
  const [rho, setRho] = useState(s.rho);
  const [occ, setOcc] = useState(s.shock ? String(s.shock.occupancyPoints).replace('.', ',') : '');
  const [adr, setAdr] = useState(s.shock ? String(s.shock.adrPct).replace('.', ',') : '');
  const [from, setFrom] = useState(s.shock?.from ?? first), [to, setTo] = useState(s.shock?.to ?? last);
  const t = data.total, central = t.landing, o = toNumber(occ) ?? 0, a = toNumber(adr) ?? 0;
  const valid = Number.isFinite(o) && Math.abs(o) <= 50 && Number.isFinite(a) && a >= -50 && a <= 100 && from && to && from <= to;
  const rows: Array<[string, string, Performance]> = t.scenarios ? [
    ['Pessimiste', 'dépassé 9 fois sur 10 selon la prévision', t.scenarios.pessimistic], ['Central', 'médiane', t.scenarios.central], ['Optimiste', 'dépassé 1 fois sur 10', t.scenarios.optimistic],
    ...(s.shock ? [['Personnalisé', `occupation ${signed(s.shock.occupancyPoints, (x) => num(x, 1))} pt, prix ${signed(s.shock.adrPct, (x) => num(x, 1))} %, du ${dateFr(s.shock.from)} au ${dateFr(s.shock.to)}`, t.custom] as [string, string, Performance]] : []),
  ] : [];
  return (
    <Panel title="Scénarios" subtitle="Seules les nuits à venir varient. L'incertitude porte sur les nuitées ; le prix moyen prévu est tenu pour acquis." bodyClassName="p-0">
      {rows.length ? <ScrollTable label="Scénarios d'atterrissage">
        <thead><tr>{['Scénario', 'Nuitées', 'Occupation', 'ADR', 'CA hébergement', 'Écart au central'].map((h, i) => <th key={h} scope="col" className={i ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(([label, hint, p]) => { const d = p.revenue === null || central.revenue === null ? null : p.revenue - central.revenue; return <tr key={label}>
          <th scope="row" className={table.rowHead}>{label}<span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{hint}</span></th>
          <td className={table.td}>{num(p.rooms)}</td><td className={table.td}>{pct(p.occupancyPct)}</td><td className={table.td}>{money(p.adr, data.currency, 2)}</td><td className={cx(table.td, 'font-semibold')}>{money(p.revenue, data.currency)}</td><td className={cx(table.td, variationTone(d))}>{label === 'Central' ? '–' : signed(d, (x) => money(x, data.currency))}</td></tr>; })}</tbody>
      </ScrollTable> : <div className="p-5"><Notice tone="warning">Scénarios non calculés : {num(t.nights - t.knownNights)} nuit(s) sans réalisé ni prévision sur la période.</Notice></div>}
      <form className="grid items-end gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-6" onSubmit={(e) => { e.preventDefault(); if (valid) onApply({ rho, occupancyPoints: o, adrPct: a, shockFrom: from, shockTo: to }); }}>
        <Field label="Choc d'occupation (points)">{(p) => <input {...p} inputMode="decimal" placeholder="-5" value={occ} onChange={(e) => setOcc(e.target.value)} />}</Field>
        <Field label="Choc de prix (%)">{(p) => <input {...p} inputMode="decimal" placeholder="3" value={adr} onChange={(e) => setAdr(e.target.value)} />}</Field>
        <Field label="Du">{(p) => <input {...p} type="date" min={first} max={last} value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="Au">{(p) => <input {...p} type="date" min={first} max={last} value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Field label="Corrélation entre nuits">{(p) => <select {...p} value={rho} onChange={(e) => setRho(Number(e.target.value))}>{RHO.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}</select>}</Field>
        <button className={cx(buttonClass.secondary, 'justify-self-start')} disabled={busy || !valid}>{busy ? 'Calcul…' : 'Calculer'}</button>
      </form>
      <p className="border-t border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">Additionner la mauvaise hypothèse de chaque nuit supposerait que toutes tournent mal en même temps. La corrélation règle ce point : c'est une hypothèse, pas une mesure. Le choc ne descend jamais sous le carnet, ne dépasse jamais la capacité, et le prix ne change que pour les chambres encore à vendre.</p>
    </Panel>
  );
};
