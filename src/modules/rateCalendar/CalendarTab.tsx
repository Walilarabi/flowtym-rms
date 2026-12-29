import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock as LockIcon, Pencil, SlidersHorizontal } from 'lucide-react';
import { Badge, buttonClass, cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';
import { addDaysIso, todayIso } from '../../components/planning/planningUi';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { DayTable, MonthGrid, WeekGrid, YearHeatmap, type GridProps } from './CalendarGrid';
import EditDrawer, { type EditScope } from './EditDrawer';
import LimitsDrawer from './LimitsDrawer';
import LockDrawer from './LockDrawer';
import NightDrawer from './NightDrawer';
import RejectDrawer from './RejectDrawer';
import type { CalendarData, DemandData, Target } from './types';
import { Alert, datesOf, field, freshness, HEAT_HELP, HEAT_LABELS, heatScale, heatValue, key, lockFor, muted, periodOf, shiftAnchor, type CalendarView, type HeatMode } from './calendarUi';

const VIEWS: Array<[CalendarView, string]> = [['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']];
type Open = { kind: 'night'; roomTypeId: string; date: string } | { kind: 'edit'; scope: EditScope } | { kind: 'lock' } | { kind: 'reject' } | { kind: 'limits' } | null;

export default function CalendarTab({ supabase, hotel, showToast, initialPeriod }: ModuleViewProps) {
  const [view, setView] = useState<CalendarView>(() => initialPeriod && datesOf(initialPeriod.from, initialPeriod.to).length <= 7 ? 'week' : 'month'), [anchor, setAnchor] = useState(() => initialPeriod?.from ?? todayIso()), [roomId, setRoomId] = useState(''), [planId, setPlanId] = useState('');
  const [mode, setMode] = useState<HeatMode>('rate'), [selected, setSelected] = useState<Set<string>>(new Set()), [last, setLast] = useState<string | null>(null), [selecting, setSelecting] = useState(false), [open, setOpen] = useState<Open>(null);
  const period = useMemo(() => periodOf(view, anchor), [view, anchor]);
  // Une année peut ne charger qu'une typologie ; ailleurs, toutes sont lues pour passer de l'une à l'autre sans attendre.
  const yearRoom = view === 'year' ? roomId : '';
  const calendar = useLoad(() => hotelGet<CalendarData>(supabase, hotel.id, 'rate-calendar/calendar', { from: period.from, to: period.to, ratePlanId: planId, roomTypeId: yearRoom }), [supabase, hotel.id, period.from, period.to, planId, yearRoom]);
  const demand = useLoad(() => hotelGet<DemandData>(supabase, hotel.id, 'rate-calendar/demand', { from: period.from, to: period.to }), [supabase, hotel.id, period.from, period.to]);
  const data = calendar.data?.from === period.from && calendar.data.to === period.to ? calendar.data : null, demandData = demand.data?.from === period.from && demand.data.to === period.to ? demand.data : null;

  const rooms = useMemo(() => (data?.config.roomTypes ?? []).filter((r) => r.isActive), [data]);
  const current = rooms.find((r) => r.id === roomId) ?? rooms.find((r) => r.id === data?.compset.referenceRoomTypeId) ?? rooms[0];
  const shown = view === 'month' || view === 'year' ? (current ? [current] : []) : roomId ? rooms.filter((r) => r.id === roomId) : rooms;
  const cells = useMemo(() => new Map((data?.cells ?? []).map((c) => [key(c.roomTypeId, c.date), c])), [data]);
  const nights = useMemo(() => new Map((data?.nights ?? []).map((n) => [n.date, n])), [data]), demands = useMemo(() => new Map((demandData?.nights ?? []).map((n) => [n.date, n])), [demandData]);
  const dates = useMemo(() => datesOf(period.from, period.to), [period]);
  const compsetRoom = data?.compset.referenceRoomTypeId ?? null, today = data?.today ?? todayIso(), canEdit = !!data?.canEdit;
  const scale = heatScale(mode, shown.flatMap((r) => dates.map((d) => heatValue(mode, cells.get(key(r.id, d)), !compsetRoom || compsetRoom === r.id ? nights.get(d) : undefined, demands.get(d)))));
  useEffect(() => { setSelected(new Set()); setLast(null); }, [period.from, period.to, roomId, view, planId]);

  const lockOf = useCallback((room: string, date: string) => lockFor(data?.config.locks ?? [], room, data?.ratePlanId ?? null, date, today), [data, today]);
  const select: GridProps['onSelect'] = (room, date, how) => {
    if (date < today) return;
    const k = key(room, date), next = new Set(selected);
    if (how === 'range' && last) {
      const [lr, ld] = last.split('|'), ids = shown.map((r) => r.id), [a, b] = [ids.indexOf(lr), ids.indexOf(room)].sort((x, y) => x - y), [from, to] = [ld, date].sort();
      for (const id of ids.slice(Math.max(0, a), b + 1)) for (const d of datesOf(from, to)) if (d >= today) next.add(key(id, d));
    } else { if (next.has(k)) next.delete(k); else next.add(k); setLast(k); }
    setSelected(next);
  };
  const targets: Target[] = [...selected].map((k) => { const [roomTypeId, stayDate] = k.split('|'); return { roomTypeId, stayDate }; });
  const recos = targets.flatMap((t) => cells.get(key(t.roomTypeId, t.stayDate))?.recommendation ?? []);
  const reload = () => { calendar.reload(); demand.reload(); };
  const done = (message: string) => { setOpen(null); setSelected(new Set()); showToast(message); reload(); };
  const plan = data?.config.plans.find((p) => p.id === data.ratePlanId);
  const grid: GridProps = { dates, rooms: shown, cells, nights, demand: demands, currency: data?.currency ?? hotel.currency ?? 'EUR', today, mode, scale, selected, lockOf, compsetRoom, onOpen: (r, d) => setOpen({ kind: 'night', roomTypeId: r, date: d }), onSelect: select, onSelectMany: (ks) => setSelected((s) => new Set(ks.every((k) => s.has(k)) ? [...s].filter((k) => !ks.includes(k)) : [...s, ...ks])), selecting, canEdit };
  const compsetNote = mode === 'gapCompset' && current && compsetRoom && !shown.some((r) => r.id === compsetRoom) ? `Le relevé concurrent se compare à ${rooms.find((r) => r.id === compsetRoom)?.name ?? 'une autre typologie'} : l'écart n'est pas calculé pour ${current.name}.` : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div role="group" aria-label="Vue" className="flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-700">{VIEWS.map(([v, l]) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx('rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-violet-500', view === v ? 'bg-violet-600 text-white' : 'text-slate-600 dark:text-slate-300')}>{l}</button>)}</div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Période précédente" className={buttonClass.secondary} onClick={() => setAnchor(shiftAnchor(view, anchor, -1))}><ChevronLeft size={16} /></button>
          <button type="button" className={buttonClass.secondary} onClick={() => setAnchor(today)}>Aujourd'hui</button>
          <button type="button" aria-label="Période suivante" className={buttonClass.secondary} onClick={() => setAnchor(shiftAnchor(view, anchor, 1))}><ChevronRight size={16} /></button>
        </div>
        <label className="w-36"><span className="sr-only">Aller à la date</span><input type="date" className={field} value={anchor} onChange={(e) => e.target.value && setAnchor(e.target.value)} /></label>
        <label className="w-36"><span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Typologie</span><select className={field} value={view === 'month' || view === 'year' ? current?.id ?? '' : roomId} onChange={(e) => setRoomId(e.target.value)}>
          {(view === 'day' || view === 'week') && <option value="">Toutes</option>}{rooms.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}</select></label>
        <label className="w-36"><span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Plan tarifaire</span><select className={field} value={data?.ratePlanId ?? planId} onChange={(e) => setPlanId(e.target.value)}>{data?.config.plans.filter((p) => p.isActive).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
        {view !== 'day' && <label className="w-44"><span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Couleur des cases</span><select className={field} value={mode} onChange={(e) => setMode(e.target.value as HeatMode)}>{Object.entries(HEAT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
      </div>

      <Panel title={<span className="first-letter:uppercase inline-block">{period.label}</span>} subtitle={plan ? `${plan.code} · ${plan.formula}` : undefined} bodyClassName="space-y-3 p-4">
        {calendar.error ? <Alert>{calendar.error} <button type="button" className={buttonClass.link} onClick={calendar.reload}>Réessayer</button></Alert>
          : !data ? <div aria-busy="true" aria-label="Chargement du calendrier" className="space-y-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
          : !rooms.length ? <EmptyState title="Aucune typologie active" description="Créez les typologies dans la configuration tarifaire de l'hôtel : le calendrier s'affichera ensuite." />
          : !data.ratePlanId ? <EmptyState title="Aucun plan tarifaire actif" description="Créez un premier plan dans l'onglet Plans tarifaires." />
          : <>
            {canEdit && <div className="flex flex-wrap items-center justify-between gap-2">
              {view === 'year' ? <span className={muted}>Souligné : événement validé ou jour férié. Cliquez un mois pour l'ouvrir.</span> : <div className="flex min-h-9 flex-wrap items-center gap-2" aria-live="polite">
                {selected.size ? <>
                  <span className="text-sm font-medium tabular-nums">{selected.size} nuit{selected.size > 1 ? 's' : ''} sélectionnée{selected.size > 1 ? 's' : ''}</span>
                  <button type="button" className={buttonClass.primary} onClick={() => setOpen({ kind: 'edit', scope: { kind: 'cells', cells: targets } })}><Pencil size={15} /> Modifier</button>
                  <button type="button" className={buttonClass.secondary} onClick={() => setOpen({ kind: 'lock' })}><LockIcon size={15} /> Verrouiller</button>
                  {recos.length > 0 && <button type="button" className={buttonClass.secondary} onClick={() => setOpen({ kind: 'reject' })}>Refuser {recos.length} recommandation{recos.length > 1 ? 's' : ''}</button>}
                  <button type="button" className={buttonClass.link} onClick={() => setSelected(new Set())}>Tout désélectionner</button>
                </> : view === 'day' ? <span className={muted}>Cochez des typologies pour les modifier ensemble.</span> : <>
                  <button type="button" aria-pressed={selecting} className={buttonClass.secondary} onClick={() => setSelecting(!selecting)}>{selecting ? 'Terminer la sélection' : 'Sélectionner des nuits'}</button>
                  <span className={muted}>{selecting ? 'Touchez chaque nuit à modifier.' : 'Clic : détail. Ctrl + clic : sélectionner. Maj + clic : étendre.'}</span></>}
                {selected.size > 0 && selecting && <button type="button" className={buttonClass.link} onClick={() => setSelecting(false)}>Terminer la sélection</button>}
              </div>}
              <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass.secondary} onClick={() => setOpen({ kind: 'limits' })}><SlidersHorizontal size={15} /> Bornes</button>
        <button type="button" className={buttonClass.primary} onClick={() => setOpen({ kind: 'edit', scope: { kind: 'range', from: period.from < today ? today : period.from, to: period.to < today ? addDaysIso(today, 6) : period.to, roomTypeIds: current ? [current.id] : [] } })}><Pencil size={15} /> Modifier une période</button></div>
            </div>}
            {compsetNote && <Alert tone="info">{compsetNote}</Alert>}
            {view === 'day' ? <DayTable {...grid} /> : view === 'week' ? <WeekGrid {...grid} /> : view === 'month' ? <MonthGrid {...grid} /> : <YearHeatmap {...grid} onMonth={(d) => { setAnchor(d); setView('month'); }} />}
            {view !== 'day' && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5"><span className="text-xs font-medium text-slate-700 dark:text-slate-200">{HEAT_LABELS[mode]}</span>{scale.legend.map((l) => <span key={l.label} className={cx('flex items-center gap-1.5 tabular-nums', muted)}><span aria-hidden className={cx('h-3 w-5 rounded-sm border border-slate-300 dark:border-slate-600', l.cls)} />{l.label}</span>)}</div>}
            <Notes data={data} demand={demandData} demandError={demand.error} loading={demand.loading} mode={view === 'day' ? null : mode} onRetry={demand.reload} />
          </>}
      </Panel>

      {open?.kind === 'night' && data?.ratePlanId && <NightDrawer supabase={supabase} hotelId={hotel.id} date={open.date} roomTypeId={open.roomTypeId} ratePlanId={data.ratePlanId} canEdit={canEdit} onClose={() => setOpen(null)} onChanged={(m) => { showToast(m); reload(); }} onDone={done} onEdit={(scope) => setOpen({ kind: 'edit', scope })} />}
      {open?.kind === 'edit' && data && <EditDrawer supabase={supabase} hotelId={hotel.id} data={data} scope={open.scope} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'lock' && data && <LockDrawer supabase={supabase} hotelId={hotel.id} data={data} targets={targets} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'reject' && <RejectDrawer supabase={supabase} hotelId={hotel.id} ids={recos.map((r) => r.id)} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === 'limits' && data && <LimitsDrawer supabase={supabase} hotelId={hotel.id} data={data} onClose={() => setOpen(null)} onChanged={(m) => { showToast(m); calendar.reload(); }} />}
    </div>
  );
}

const Notes: React.FC<{ data: CalendarData; demand: DemandData | null; demandError: string | null; loading: boolean; mode: HeatMode | null; onRetry: () => void }> = ({ data, demand, demandError, loading, mode, onRetry }) => (
  <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
    {demandError && <Alert>Occupation et prévision indisponibles : {demandError} <button type="button" className={buttonClass.link} onClick={onRetry}>Réessayer</button></Alert>}
    {loading && <p className={muted}>Occupation et prévision en cours de calcul…</p>}
    {mode && <p className={muted}>{HEAT_HELP[mode]}</p>}
    <details className={muted}><summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-200">Définitions, sources et fraîcheur {data.unavailable.length + (demand?.unavailable.length ?? 0) > 0 && <Badge tone="warning">{data.unavailable.length + (demand?.unavailable.length ?? 0)} donnée(s) manquante(s)</Badge>}</summary>
      <ul className="mt-2 list-disc space-y-1 pl-4">
        <li>Tarif : {freshness(data.sources.rates)}. Un plan dérivé sans saisie est calculé depuis sa référence.</li>
        <li>Reco : tarif recommandé et confiance du moteur. {freshness(data.sources.recommendations)}.</li>
        <li>Occ. : occupation actuelle → occupation finale prévue, hôtel entier. {freshness(demand?.sources.occupancy)} ; prévision : {demand?.sources.forecast.source ?? 'non disponible'}.</li>
        <li>7 j : réservations nettes des 7 derniers jours pour la nuit, en chambres, hôtel entier.</li>
        <li>Conc. : médiane des concurrents{data.compset.minimumHotels ? `, à partir de ${data.compset.minimumHotels} hôtels` : ''}. {freshness(data.sources.compset)}.</li>
        {[...data.unavailable, ...(demand?.unavailable ?? [])].map((u) => <li key={u.field + u.reason}>Manquant, {u.field} : {u.reason}</li>)}
      </ul></details>
  </div>
);
