import React from 'react';
import { CalendarDays, Flag, GraduationCap, Lock as LockIcon } from 'lucide-react';
import { Badge, cx } from '../../components/ui/primitives';
import { formatDateLong } from '../../components/planning/planningUi';
import type { Cell, DemandNight, Lock, Marker, Night, RoomType } from './types';
import { heatText, heatValue, key, MARKER_LABELS, money, muted, pct, restrictionTags, signed, SOURCE_LABELS, td, th, weekday, WEEKDAYS, type HeatMode, type HeatScale } from './calendarUi';

export type GridProps = {
  dates: string[]; rooms: RoomType[]; cells: Map<string, Cell>; nights: Map<string, Night>; demand: Map<string, DemandNight>; currency: string; today: string;
  mode: HeatMode; scale: HeatScale; selected: Set<string>; lockOf: (roomTypeId: string, date: string) => Lock | null; compsetRoom: string | null;
  onOpen: (roomTypeId: string, date: string) => void; onSelect: (roomTypeId: string, date: string, how: 'toggle' | 'range') => void; onSelectMany: (cells: string[]) => void; selecting: boolean; canEdit: boolean;
};
const MARKER_ICON = { event: Flag, holiday: CalendarDays, bridge: CalendarDays, school: GraduationCap };
export const Markers: React.FC<{ items: Marker[] }> = ({ items }) => <>{items.map((m) => { const Icon = MARKER_ICON[m.kind]; return <span key={m.kind + m.label} title={[MARKER_LABELS[m.kind], m.label, m.detail].filter(Boolean).join(' : ')} className="text-violet-700 dark:text-violet-300"><Icon size={13} aria-label={MARKER_LABELS[m.kind]} /></span>; })}</>;

/** Clavier de la grille : flèches pour se déplacer, Entrée ouvre le détail, Espace sélectionne, Maj étend. */
function navigate(e: React.KeyboardEvent<HTMLElement>, p: GridProps) {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]');
  if (!btn) return;
  const [room, date] = btn.dataset.cell!.split('|');
  if (e.key === ' ') { e.preventDefault(); if (p.canEdit) p.onSelect(room, date, e.shiftKey ? 'range' : 'toggle'); return; }
  const cols = Number(e.currentTarget.dataset.cols), all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-cell]')], i = all.indexOf(btn);
  const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols } as Record<string, number>)[e.key];
  if (!step) return;
  e.preventDefault();
  const next = all[i + step];
  if (!next) return;
  next.focus();
  if (e.shiftKey && p.canEdit) p.onSelect(next.dataset.cell!.split('|')[0], next.dataset.cell!.split('|')[1], 'range');
}

const CellButton: React.FC<GridProps & { room: RoomType; date: string; dayNumber?: boolean }> = (p) => {
  const { room, date, currency, mode } = p, k = key(room.id, date), c = p.cells.get(k), n = p.nights.get(date), d = p.demand.get(date), past = date < p.today;
  const comparable = !p.compsetRoom || p.compsetRoom === room.id, night = comparable ? n : n && { ...n, compsetMedian: null };
  const heat = heatValue(mode, c, night, d), reco = c?.recommendation?.rate ?? null, lock = p.lockOf(room.id, date), selected = p.selected.has(k), tags = c ? restrictionTags(c) : [];
  const rateLabel = c?.rate == null ? 'aucun tarif' : money(c.rate, currency);
  const label = [formatDateLong(date), room.name, rateLabel, reco !== null ? `recommandé ${money(reco, currency)}` : null, d?.occupancyPct != null ? `occupation ${pct(d.occupancyPct)}` : null, lock ? 'verrouillé' : null, ...tags.map((t) => t.title), ...(n?.markers.map((m) => m.label) ?? []), selected ? 'sélectionné' : null].filter(Boolean).join(', ');
  const click = (e: React.MouseEvent) => {
    if (p.canEdit && e.shiftKey) p.onSelect(room.id, date, 'range');
    else if (p.canEdit && (e.ctrlKey || e.metaKey || p.selecting)) p.onSelect(room.id, date, 'toggle');
    else p.onOpen(room.id, date);
  };
  return (
    <button type="button" data-cell={k} aria-label={label} aria-pressed={selected} onClick={click}
      className={cx('flex h-full min-h-[7.25rem] w-full flex-col gap-0.5 p-2 text-left text-xs leading-4 text-slate-900 transition focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-600 dark:text-slate-200', p.scale.color(heat), selected && 'shadow-[inset_0_0_0_2px_#7c3aed]', past && 'opacity-60')}>
      <span className="flex h-4 items-center gap-1">
        {p.dayNumber && <span className={cx('tabular-nums', date === p.today ? 'rounded bg-violet-700 px-1.5 font-semibold text-white' : 'font-medium')}>{Number(date.slice(8))}</span>}
        <Markers items={n?.markers ?? []} />
        {lock && <LockIcon size={12} aria-hidden className="ml-auto" />}
      </span>
      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="text-base font-semibold leading-5 tabular-nums text-slate-950 dark:text-white">{c?.rate == null ? '—' : money(c.rate, currency)}</span>
        {c?.previousRate != null && c.previousRate !== c.rate && <span className="tabular-nums" title="Tarif précédent">avant {Math.round(c.previousRate)}</span>}
      </span>
      <span className="truncate tabular-nums">{reco === null ? (past ? '' : 'Reco —') : <>Reco {money(reco, currency)}{c?.recommendation?.confidence != null && ` · ${pct(c.recommendation.confidence)}`}</>}</span>
      <span className="truncate tabular-nums">Occ. {pct(d?.occupancyPct)}{!past && <> → {pct(d?.forecastPct)}</>}</span>
      <span className="truncate tabular-nums">{past ? '' : <>7 j {signed(d?.pickup7)}</>}{night?.compsetMedian != null && <> · Conc. {Math.round(night.compsetMedian)}</>}</span>
      {mode.startsWith('gap') && <span className="font-medium tabular-nums">Écart {heatText(mode, heat)}</span>}
      {tags.length > 0 && <span className="mt-auto truncate text-[11px] font-medium" title={tags.map((t) => t.title).join(', ')}>{tags.map((t) => t.text).join(' · ')}</span>}
    </button>
  );
};

const HeadButton: React.FC<{ disabled: boolean; label: string; onClick: () => void; children: React.ReactNode }> = ({ disabled, label, onClick, children }) => disabled ? <>{children}</> :
  <button type="button" title={label} aria-label={label} onClick={onClick} className="-mx-1 rounded px-1 hover:text-violet-700 focus-visible:outline-2 focus-visible:outline-violet-500 dark:hover:text-violet-300">{children}</button>;
const frame = 'relative overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800';
const line = 'border-b border-r border-slate-200 p-0 last:border-r-0 dark:border-slate-800';

export const MonthGrid: React.FC<GridProps> = (p) => {
  const room = p.rooms[0], lead = (weekday(p.dates[0]) + 6) % 7, slots: Array<string | null> = [...Array<null>(lead).fill(null), ...p.dates];
  while (slots.length % 7) slots.push(null);
  const weeks = Array.from({ length: slots.length / 7 }, (_, i) => slots.slice(i * 7, i * 7 + 7));
  return (
    <div className={frame}><table className="w-full min-w-[56rem] table-fixed border-collapse" data-cols={7} onKeyDown={(e) => navigate(e, p)}>
      <caption className="sr-only">Calendrier du mois, {room.name}. Flèches pour se déplacer, Entrée pour le détail, Espace pour sélectionner.</caption>
      <thead><tr>{WEEKDAYS.map(([d, , name]) => <th key={d} scope="col" className={cx(th, 'border-b border-slate-200 dark:border-slate-800')}><HeadButton disabled={!p.canEdit} label={`Sélectionner tous les ${name}s à venir`} onClick={() => p.onSelectMany(p.dates.filter((x) => weekday(x) === d && x >= p.today).map((x) => key(room.id, x)))}>{name}</HeadButton></th>)}</tr></thead>
      <tbody>{weeks.map((w, i) => <tr key={i}>{w.map((date, j) => <td key={date ?? j} className={cx(line, 'h-[7.25rem] align-top', !date && 'bg-slate-50/60 dark:bg-slate-800/20')}>{date && <CellButton {...p} room={room} date={date} dayNumber />}</td>)}</tr>)}</tbody>
    </table></div>
  );
};

export const WeekGrid: React.FC<GridProps> = (p) => (
  <div className={frame}><table className="w-full min-w-[68rem] table-fixed border-collapse" data-cols={7} onKeyDown={(e) => navigate(e, p)}>
    <caption className="sr-only">Semaine par typologie. Flèches pour se déplacer, Entrée pour le détail, Espace pour sélectionner.</caption>
    <thead><tr><th scope="col" className={cx(th, 'w-36 border-b border-slate-200 dark:border-slate-800')}>Typologie</th>{p.dates.map((d) => <th key={d} scope="col" className={cx(th, 'border-b border-slate-200 dark:border-slate-800', d === p.today && 'font-semibold text-violet-700 dark:text-violet-300')}>
      <HeadButton disabled={!p.canEdit || d < p.today} label={`Sélectionner toutes les typologies du ${formatDateLong(d)}`} onClick={() => p.onSelectMany(p.rooms.map((r) => key(r.id, d)))}>{formatDateLong(d).slice(0, -5)}</HeadButton></th>)}</tr></thead>
    <tbody>{p.rooms.map((r) => <tr key={r.id}><th scope="row" className={cx(line, 'p-3 text-left align-top')}>
      <HeadButton disabled={!p.canEdit} label={`Sélectionner la semaine pour ${r.name}`} onClick={() => p.onSelectMany(p.dates.filter((d) => d >= p.today).map((d) => key(r.id, d)))}><span className="text-sm font-semibold">{r.code}</span></HeadButton>
      <span className={cx('mt-0.5 block font-normal', muted)}>{r.name}</span></th>{p.dates.map((d) => <td key={d} className={cx(line, 'h-[7.25rem] align-top')}><CellButton {...p} room={r} date={d} /></td>)}</tr>)}</tbody>
  </table></div>
);

export const DayTable: React.FC<GridProps> = (p) => {
  const date = p.dates[0], n = p.nights.get(date), d = p.demand.get(date), right = cx(td, 'whitespace-nowrap text-right tabular-nums'), rh = cx(th, 'text-right');
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        {([['Occupation', pct(d?.occupancyPct), d?.rooms != null ? `${d.rooms} chambres sur ${d.capacity ?? '—'}` : 'Carnet non disponible'], ['Occupation prévue', pct(d?.forecastPct), d?.forecastLowPct != null ? `entre ${pct(d.forecastLowPct)} et ${pct(d.forecastHighPct)}` : 'Estimation non disponible'],
          ['Variation sur 7 jours', signed(d?.pickup7), 'réservations nettes, en chambres'], ['Médiane concurrente', money(n?.compsetMedian, p.currency), n?.compsetCount ? `${n.compsetCount} hôtels relevés` : 'Pas de relevé récent']] as const).map(([l, v, h]) => (
          <div key={l}><dt className={muted}>{l}</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{v}</dd><dd className={muted}>{h}</dd></div>))}
      </dl>
      {!!n?.markers.length && <p className="flex flex-wrap gap-1.5">{n.markers.map((m) => <Badge key={m.label} tone="accent">{MARKER_LABELS[m.kind]} : {m.label}</Badge>)}</p>}
      <div className={frame}><table className="w-full min-w-[56rem]">
        <caption className="sr-only">Tarifs du {formatDateLong(date)} par typologie</caption>
        <thead className="border-b border-slate-200 dark:border-slate-800"><tr>{p.canEdit && <th scope="col" className={th}><span className="sr-only">Sélection</span></th>}<th scope="col" className={th}>Typologie</th><th scope="col" className={rh}>Tarif</th><th scope="col" className={rh}>Précédent</th><th scope="col" className={rh}>Recommandé</th><th scope="col" className={rh}>Confiance</th><th scope="col" className={rh}>Vendu</th><th scope="col" className={th}>Restrictions</th><th scope="col" className={th}><span className="sr-only">Détail</span></th></tr></thead>
        <tbody>{p.rooms.map((r) => { const c = p.cells.get(key(r.id, date)), lock = p.lockOf(r.id, date), tags = c ? restrictionTags(c) : []; return (
          <tr key={r.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
            {p.canEdit && <td className={td}><input type="checkbox" aria-label={`Sélectionner ${r.name}`} className="h-4 w-4 accent-violet-600" disabled={date < p.today} checked={p.selected.has(key(r.id, date))} onChange={() => p.onSelect(r.id, date, 'toggle')} /></td>}
            <th scope="row" className={cx(td, 'text-left font-medium')}>{r.code} <span className={muted}>{r.name}</span></th>
            <td className={right}><span className="font-semibold">{money(c?.rate, p.currency)}</span>{c?.source && <span className={cx('block', muted)}>{SOURCE_LABELS[c.source]}</span>}</td>
            <td className={right}>{money(c?.previousRate, p.currency)}</td><td className={right}>{money(c?.recommendation?.rate, p.currency)}</td><td className={right}>{pct(c?.recommendation?.confidence)}</td>
            <td className={right}>{c?.typeSold ?? '—'} / {c?.typeCapacity ?? '—'}</td>
            <td className={td}><span className="flex flex-wrap gap-1">{lock && <Badge tone="warning"><LockIcon size={11} /> Verrouillé</Badge>}{tags.map((t) => <Badge key={t.text} title={t.title}>{t.text}</Badge>)}{!lock && !tags.length && <span className={muted}>Aucune</span>}</span></td>
            <td className={td}><button type="button" data-cell-open={r.code} className="text-sm font-medium text-violet-700 hover:underline dark:text-violet-300" onClick={() => p.onOpen(r.id, date)}>Détail</button></td>
          </tr>); })}</tbody>
      </table></div>
    </div>
  );
};

/** Douze mois en lignes, jours en colonnes. La valeur est écrite dans la case : la couleur n'est qu'un repère. */
export const YearHeatmap: React.FC<GridProps & { onMonth: (date: string) => void }> = (p) => {
  const room = p.rooms[0], months = [...new Set(p.dates.map((d) => d.slice(0, 7)))], inRange = new Set(p.dates);
  return (
    <div className={frame}><table className="w-full min-w-[66rem] table-fixed border-collapse">
      <caption className="sr-only">Douze mois, {room.name}. Une ligne par mois, une colonne par jour.</caption>
      <thead><tr><th scope="col" className={cx(th, 'w-20')}>Mois</th>{Array.from({ length: 31 }, (_, i) => <th key={i} scope="col" className="py-2 text-center text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">{i + 1}</th>)}</tr></thead>
      <tbody>{months.map((m) => <tr key={m}><th scope="row" className="px-3 text-left text-xs font-medium"><button type="button" onClick={() => p.onMonth(`${m}-01`)} className="whitespace-nowrap text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">{new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`))}</button></th>
        {Array.from({ length: 31 }, (_, i) => {
          const date = `${m}-${String(i + 1).padStart(2, '0')}`;
          if (!inRange.has(date)) return <td key={date} />;
          const comparable = !p.compsetRoom || p.compsetRoom === room.id, n = p.nights.get(date), v = heatValue(p.mode, p.cells.get(key(room.id, date)), comparable ? n : undefined, p.demand.get(date)), text = heatText(p.mode, v);
          const notes = [n?.markers.map((x) => x.label).join(', '), p.lockOf(room.id, date) ? 'verrouillé' : ''].filter(Boolean).join(', ');
          return <td key={date} className="p-px"><button type="button" tabIndex={date === p.dates[0] || i === 0 ? 0 : -1} data-year title={`${formatDateLong(date)} : ${text}${notes ? `, ${notes}` : ''}`} aria-label={`${formatDateLong(date)} : ${text}${notes ? `, ${notes}` : ''}`} onClick={() => p.onOpen(room.id, date)}
            onKeyDown={(e) => { const s = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[e.key]; if (!s) return; e.preventDefault(); const all = [...e.currentTarget.closest('table')!.querySelectorAll<HTMLElement>('[data-year]')]; all[all.indexOf(e.currentTarget) + s]?.focus(); }}
            className={cx('relative h-8 w-full rounded-sm text-[11px] tabular-nums text-slate-900 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-violet-600 dark:text-white', p.scale.color(v), n?.markers.some((x) => x.kind === 'event' || x.kind === 'holiday') && 'underline decoration-2 underline-offset-2')}>{text.replace(/\s%$/, '')}</button></td>;
        })}</tr>)}</tbody>
    </table></div>
  );
};
