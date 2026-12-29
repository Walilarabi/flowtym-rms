import React, { useState } from 'react';
import { daysInMonth, monthsBetween, type BudgetLine } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';
import { calculateAdr, calculateOccupancyPct, calculateRevpar } from '../../../supabase/functions/revenue-api/_shared/kpi';
import { buttonClass, cx } from '../../components/ui/primitives';
import { Field, inputClass, money, monthFr, num, pct, ScrollTable, Segmented, table, toNumber } from '../commercial/ui';

type Props = { year: number; currency: string; roomCount: number | null; lines: BudgetLine[]; bySegment: boolean; segments: string[]; locked: boolean; onChange: (lines: BudgetLine[]) => void };
const round2 = (n: number) => Math.round(n * 100) / 100;
const ALL = 'Total des segments';

/** Champ validé à la sortie ou par Entrée ; une valeur illisible est refusée et signalée. */
const Cell: React.FC<{ label: string; value: number | null; digits: number; onCommit: (v: number | null) => void }> = ({ label, value, digits, onCommit }) => {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? '' : num(value, digits));
  const parsed = text === null ? null : toNumber(text), bad = text !== null && (Number.isNaN(parsed) || (parsed ?? 0) < 0);
  const commit = () => { if (text === null || bad) return; setText(null); if (parsed !== value) onCommit(parsed); };
  return <input aria-label={label} aria-invalid={bad} inputMode="decimal" className={cx(inputClass, 'ml-auto h-8 !w-28 text-right', bad && 'border-rose-500 dark:border-rose-500')} value={shown}
    onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(null); } }} />;
};

export const BudgetGrid: React.FC<Props> = ({ year, currency, roomCount, lines, bySegment, segments, locked, onChange }) => {
  const [segment, setSegment] = useState<string>(ALL);
  const [name, setName] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const names = [...new Set([...segments, ...added])];
  const active = !bySegment ? 'total' : names.includes(segment) ? segment : ALL;
  const editable = !locked && active !== ALL, months = monthsBetween(`${year}-01-01`, 12);
  const rowOf = (month: string) => { const ls = lines.filter((l) => l.month === month && (active === ALL || l.segment === active)); return ls.length ? { rooms: ls.reduce((s, l) => s + l.rooms_sold, 0), revenue: round2(ls.reduce((s, l) => s + l.room_revenue, 0)) } : null; };
  const put = (month: string, rooms: number | null, revenue: number | null) => {
    const rest = lines.filter((l) => !(l.month === month && l.segment === active));
    onChange(rooms === null ? rest : [...rest, { month, segment: active, rooms_sold: Math.round(rooms), room_revenue: rooms === 0 ? 0 : round2(revenue ?? 0) }].sort((a, b) => a.month.localeCompare(b.month) || a.segment.localeCompare(b.segment)));
  };
  const total = months.map(rowOf).reduce<{ rooms: number; revenue: number; days: number }>((s, r, i) => r ? { rooms: s.rooms + r.rooms, revenue: s.revenue + r.revenue, days: s.days + daysInMonth(months[i]) } : s, { rooms: 0, revenue: 0, days: 0 });
  const clean = name.trim(), nameOk = /^[\p{L}\p{N}][\p{L}\p{N} _./'-]{0,39}$/u.test(clean) && clean.toLowerCase() !== 'total' && !names.includes(clean);
  const capacity = (days: number) => roomCount === null ? null : roomCount * days;
  const occupancy = (rooms: number, days: number) => { const c = capacity(days); return c === null ? null : calculateOccupancyPct(rooms, c); };
  return <>
    {bySegment && <div className="flex flex-wrap items-end gap-3 px-5 pb-3">
      <Segmented label="Segment affiché" value={active} onChange={setSegment} options={[ALL, ...names].map((s) => ({ id: s, label: s }))} />
      {!locked && <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (nameOk) { setAdded([...added, clean]); setSegment(clean); setName(''); } }}>
        <Field label="Ajouter un segment">{(p) => <input {...p} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Affaires" />}</Field><button className={buttonClass.secondary} disabled={!nameOk}>Ajouter</button></form>}
      {!locked && active !== ALL && <button type="button" className={buttonClass.link} onClick={() => { setAdded(added.filter((s) => s !== active)); onChange(lines.filter((l) => l.segment !== active)); setSegment(ALL); }}>Retirer « {active} »</button>}
      {!locked && active === ALL && <p className="text-xs text-slate-500 dark:text-slate-400">Choisissez un segment pour saisir ses mois.</p>}
    </div>}
    <ScrollTable label={`Budget ${year}`}>
      <thead><tr>{['Mois', 'Nuitées', 'Occupation', `ADR (${currency})`, `CA hébergement (${currency})`, 'RevPAR'].map((h, i) => <th key={h} scope="col" className={i ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
      <tbody>{months.map((month) => {
        const r = rowOf(month), days = daysInMonth(month), cap = capacity(days), adr = r ? calculateAdr(r.revenue, r.rooms) : null, over = r && cap !== null && r.rooms > cap, label = monthFr(month);
        return <tr key={month}><th scope="row" className={table.rowHead}>{label}<span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">{days} j</span></th>
          <td className={table.td}>{editable ? <Cell label={`Nuitées, ${label}`} digits={0} value={r?.rooms ?? null} onCommit={(v) => put(month, v, v === null ? null : adr === null ? r?.revenue ?? 0 : v * adr)} /> : num(r?.rooms)}</td>
          <td className={cx(table.td, over && '!text-rose-700 dark:!text-rose-300')}>{over ? `dépasse ${num(cap)}` : r ? pct(occupancy(r.rooms, days)) : '–'}</td>
          <td className={table.td}>{editable && r && r.rooms > 0 ? <Cell label={`ADR, ${label}`} digits={2} value={adr} onCommit={(v) => put(month, r.rooms, r.rooms * (v ?? 0))} /> : money(adr, currency, 2)}</td>
          <td className={table.td}>{editable && r && r.rooms > 0 ? <Cell label={`CA hébergement, ${label}`} digits={2} value={r.revenue} onCommit={(v) => put(month, r.rooms, v)} /> : money(r?.revenue, currency)}</td>
          <td className={table.td}>{r && cap !== null ? money(calculateRevpar(r.revenue, cap), currency, 2) : '–'}</td></tr>;
      })}
      <tr className={table.total}><th scope="row" className={table.rowHead}>Total</th><td className={table.td}>{num(total.rooms)}</td><td className={table.td}>{pct(occupancy(total.rooms, total.days))}</td><td className={table.td}>{money(calculateAdr(total.revenue, total.rooms), currency, 2)}</td><td className={table.td}>{money(total.revenue, currency)}</td>
        <td className={table.td}>{capacity(total.days) === null ? '–' : money(calculateRevpar(total.revenue, capacity(total.days) as number), currency, 2)}</td></tr></tbody>
    </ScrollTable>
  </>;
};
