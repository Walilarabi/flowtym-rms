import React, { useState } from 'react';
import { calculateVariationPct } from '../../../supabase/functions/revenue-api/_shared/kpi';
import { kpis } from '../../../supabase/functions/revenue-api/_shared/portfolio';
import { Badge, buttonClass, cx } from '../../components/ui/primitives';
import { dateTimeFr, money, num, pct, ScrollTable, signed, table, variationTone } from '../commercial/ui';
import type { HotelRef, Summary } from './usePortfolio';

type Key = 'name' | 'occupancy' | 'adr' | 'revpar' | 'revenue' | 'pickup' | 'landing' | 'budget' | 'lastYear' | 'freshness' | 'alerts';
const COLUMNS: Array<[Key, string]> = [['name', 'Hôtel'], ['occupancy', 'Occupation'], ['adr', 'ADR'], ['revpar', 'RevPAR'], ['revenue', 'CA à ce jour'], ['pickup', 'Pickup 7 j'], ['landing', 'CA prévu'], ['budget', 'Écart budget'], ['lastYear', 'Écart N-1'], ['freshness', 'Carnet du'], ['alerts', 'À vérifier']];
const gap = (s: Summary, b: 'budget' | 'lastYear') => s.landing.revenue === null || s[b].revenue === null ? null : calculateVariationPct(s.landing.revenue, s[b].revenue as number);
const valueOf = (h: HotelRef, s: Summary | undefined, k: Key): string | number | null => {
  if (k === 'name') return h.name;
  if (!s) return null;
  switch (k) {
    case 'occupancy': return kpis(s.current)?.occupancyPct ?? null;
    case 'adr': return kpis(s.current)?.adr ?? null;
    case 'revpar': return kpis(s.current)?.revpar ?? null;
    case 'revenue': return s.current.revenue;
    case 'pickup': return s.pickup7;
    case 'landing': return s.landing.revenue;
    case 'budget': case 'lastYear': return gap(s, k);
    case 'freshness': return s.freshness.reservationsAsOf;
    default: return s.alerts.length;
  }
};
type Props = { hotels: HotelRef[]; summaries: Map<string, Summary>; failed: Map<string, string>; picked: Set<string>; onPick: (id: string) => void; onOpen: (id: string) => void };
export const HotelTable: React.FC<Props> = ({ hotels, summaries, failed, picked, onPick, onOpen }) => {
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'name', desc: false });
  // Une valeur inconnue reste en fin de liste, quel que soit le sens.
  const rows = hotels.map((h) => ({ h, s: summaries.get(h.id), v: valueOf(h, summaries.get(h.id), sort.key) })).sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? a.h.name.localeCompare(b.h.name, 'fr') : a.v === null ? 1 : -1;
    const d = typeof a.v === 'number' ? a.v - (b.v as number) : a.v.localeCompare(String(b.v), 'fr');
    return (sort.desc ? -d : d) || a.h.name.localeCompare(b.h.name, 'fr');
  });
  if (!rows.length) return <p className="px-5 pb-5 text-sm text-slate-600 dark:text-slate-300">Aucun hôtel ne correspond.</p>;
  const mixed = new Set(hotels.map((h) => h.currency)).size > 1 && ['adr', 'revpar', 'revenue', 'landing'].includes(sort.key);
  return <>
    <ScrollTable label="Hôtels du portefeuille">
      <thead><tr><th scope="col" className={table.thLeft}><span className="sr-only">Comparer</span></th>{COLUMNS.map(([key, label]) => {
        const on = sort.key === key;
        return <th key={key} scope="col" aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={key === 'name' || key === 'alerts' ? table.thLeft : table.th}><button type="button" className={cx('rounded focus-visible:outline-2 focus-visible:outline-violet-500', on && 'text-slate-900 dark:text-white')} onClick={() => setSort({ key, desc: on ? !sort.desc : key !== 'name' })}>{label}<span aria-hidden className="ml-1 inline-block w-2">{on ? (sort.desc ? '↓' : '↑') : ''}</span></button></th>;
      })}</tr></thead>
      <tbody>{rows.map(({ h, s }) => {
        const k = s && kpis(s.current), b = s ? gap(s, 'budget') : null, ly = s ? gap(s, 'lastYear') : null;
        return <tr key={h.id}>
          <td className={table.td}><input type="checkbox" className="h-4 w-4 accent-violet-700" aria-label={`Comparer ${h.name}`} checked={picked.has(h.id)} onChange={() => onPick(h.id)} /></td>
          <th scope="row" className={table.rowHead}><button type="button" className={buttonClass.link} onClick={() => onOpen(h.id)}>{h.name}</button><span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{[h.city, h.roomCount === null ? null : `${h.roomCount} ch.`, h.currency].filter(Boolean).join(', ')}</span>{!!s?.alerts.length && <Badge tone="warning" title={s.alerts.join(' ; ')}>{s.alerts.length} à vérifier</Badge>}</th>
          {!s ? <td colSpan={10} className={cx(table.td, '!text-left')}>{failed.get(h.id) ?? 'Calcul en cours…'}</td> : <>
            <td className={table.td}>{pct(k?.occupancyPct)}</td><td className={table.td}>{money(k?.adr, h.currency, 2)}</td><td className={table.td}>{money(k?.revpar, h.currency, 2)}</td><td className={table.td}>{money(s.current.revenue, h.currency)}</td>
            <td className={cx(table.td, variationTone(s.pickup7))}>{signed(s.pickup7, (x) => num(x))}</td><td className={cx(table.td, 'font-semibold')}>{money(s.landing.revenue, h.currency)}</td>
            <td className={cx(table.td, variationTone(b))}>{signed(b, (x) => pct(x))}</td><td className={cx(table.td, variationTone(ly))}>{signed(ly, (x) => pct(x))}</td><td className={table.td}>{dateTimeFr(s.freshness.reservationsAsOf)}</td>
            <td className={cx(table.td, 'min-w-52 !whitespace-normal !text-left text-xs')}>{s.alerts.length ? <ul>{s.alerts.map((a) => <li key={a}>{a}</li>)}</ul> : 'Rien à signaler'}</td></>}
        </tr>;
      })}</tbody>
    </ScrollTable>
    {mixed && <p className="px-5 py-3 text-xs text-slate-500 dark:text-slate-400">Ce tri porte sur des montants dans des devises différentes, non converties.</p>}
  </>;
};
