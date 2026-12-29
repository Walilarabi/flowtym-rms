import React, { useMemo, useState } from 'react';
import { EmptyState, KpiTile, PageHeader, Panel, Skeleton, buttonClass, cx } from '../../components/ui/primitives';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { ChangesPanel } from './ChangesPanel';
import { NightPanel } from './NightPanel';
import { ParityPanel } from './ParityPanel';
import { PositioningPanel } from './PositioningPanel';
import { QualityPanel } from './QualityPanel';
import { RateGrid } from './RateGrid';
import { SettingsPanel } from './SettingsPanel';
import { inputCls, labelCls, moment, money, night, num, sourceName, type Analysis, type Settings } from './compsetApi';

type Tab = 'grid' | 'night' | 'positioning' | 'changes' | 'parity' | 'quality' | 'settings';
const TABS: Array<[Tab, string]> = [['grid', 'Grille'], ['night', 'Une nuit'], ['positioning', 'Positionnement'], ['changes', 'Variations'], ['parity', 'Parité'], ['quality', 'Qualité'], ['settings', 'Réglages']];
type Filters = { from: string; days: number; groupId: string; roomTypeId: string; channel: string; los: string; guests: string };
const EMPTY: Filters = { from: '', days: 90, groupId: '', roomTypeId: '', channel: '', los: '', guests: '' };

export default function CompsetView(props: ModuleViewProps) {
  // Une clé par hôtel : filtres et saisies ne passent jamais d'un hôtel à l'autre.
  return <Workspace key={props.hotel.id} {...props} />;
}

function Workspace({ supabase, hotel, onNavigate, showToast }: ModuleViewProps) {
  const [tab, setTab] = useState<Tab>('grid');
  const [f, setF] = useState<Filters>(EMPTY);
  const [selected, setSelected] = useState('');
  const settings = useLoad(() => hotelGet<Settings>(supabase, hotel.id, 'compset/settings'), [supabase, hotel.id]);
  const criteria = useMemo(() => ({ groupId: f.groupId || null, roomTypeId: f.roomTypeId || null, channel: f.channel || null, los: f.los || null, guests: f.guests || null }), [f.groupId, f.roomTypeId, f.channel, f.los, f.guests]);
  const a = useLoad(() => hotelGet<Analysis>(supabase, hotel.id, 'compset/analysis', { ...criteria, from: f.from || null, days: f.days }), [supabase, hotel.id, criteria, f.from, f.days]);
  const reload = () => { a.reload(); settings.reload(); };
  const openNight = (d: string) => { setSelected(d); setTab('night'); };
  const d = a.data, s = settings.data, set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: k === 'days' ? Number(e.target.value) : e.target.value });
  const first = d?.days[0], canManage = s?.canManage ?? false, nightDate = selected || d?.from || '';
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hotel.name} title="Rate shopper" description="Votre tarif face aux relevés importés ou saisis. FLOWTYM ne collecte aucun prix sur Internet."
        actions={<button className={buttonClass.secondary} onClick={() => onNavigate('sources')}>Importer des relevés</button>} />

      <div className={cx('grid grid-cols-2 items-end gap-3 md:grid-cols-4 xl:grid-cols-7', tab === 'settings' && 'hidden')}>
        <label className={labelCls}>Groupe<select className={inputCls} value={f.groupId || d?.group.id || ''} onChange={set('groupId')}>{!s?.groups.length && <option value="">Tous les concurrents</option>}{s?.groups.map((g) => <option key={g.id} value={g.id}>{g.name}{g.isActive ? '' : ' (inactif)'}</option>)}</select></label>
        <label className={labelCls}>Première nuit<input type="date" className={inputCls} value={f.from || d?.from || ''} onChange={set('from')} /></label>
        <label className={labelCls}>Période<select className={inputCls} value={f.days} onChange={set('days')}>{[14, 30, 60, 90].map((n) => <option key={n} value={n}>{n} nuits</option>)}</select></label>
        <label className={labelCls}>Votre catégorie<select className={inputCls} value={f.roomTypeId || d?.criteria.roomTypeId || ''} onChange={set('roomTypeId')}>{s?.roomTypes.map((r) => <option key={r.id} value={r.id}>{r.code} {r.name}</option>)}</select></label>
        <label className={labelCls}>Canal<select className={inputCls} value={f.channel || s?.defaults.channel || 'all'} onChange={set('channel')}><option value="all">Tous</option>{[...new Set([...(s?.channels ?? []), ...(s?.defaults.channel ? [s.defaults.channel] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className={labelCls}>Nuits<input type="number" min={1} max={60} className={inputCls} value={f.los || s?.defaults.los || ''} onChange={set('los')} /></label>
        <label className={labelCls}>Personnes<input type="number" min={1} max={20} className={inputCls} value={f.guests || s?.defaults.guests || ''} onChange={set('guests')} /></label>
      </div>

      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800" aria-label="Vues du rate shopper">
        {TABS.map(([id, label]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', tab === id ? 'border-violet-600 text-violet-700 dark:text-violet-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white')}>{label}</button>)}
      </nav>

      {tab === 'settings' ? (
        settings.error ? <Panel><EmptyState title="Réglages indisponibles" description={settings.error} action={<button className={buttonClass.secondary} onClick={settings.reload}>Réessayer</button>} /></Panel>
          : !s ? <Skeleton className="h-96" /> : <SettingsPanel supabase={supabase} hotelId={hotel.id} settings={s} onChanged={reload} showToast={showToast} />
      ) : a.error ? <Panel><EmptyState title="Analyse indisponible" description={a.error} action={<button className={buttonClass.secondary} onClick={a.reload}>Réessayer</button>} /></Panel>
        : !d ? <div className="space-y-6" role="status" aria-label="Chargement"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-96" /></div> : (
          <div className={cx('space-y-6', a.loading && 'opacity-60')} aria-busy={a.loading}>
            {d.unavailable.length > 0 && <ul className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">{d.unavailable.map((u) => <li key={u.field}>{u.reason}</li>)}</ul>}
            {tab === 'grid' && <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiTile label={`Votre tarif, ${night(d.from)}`} value={first?.own?.rate != null && !first.own.stopSell ? money(first.own.rate, d.criteria.currency) : null} unavailableReason={first?.own?.stopSell ? 'Vente fermée' : 'Tarif inconnu'} hint={first?.own ? `Source : ${first.own.source}` : undefined} />
                <KpiTile label={`Médiane, ${night(d.from)}`} value={first?.median == null ? null : money(first.median, d.criteria.currency)} unavailableReason="Aucun relevé frais" hint={`${first?.available ?? 0} disponible(s), ${first?.soldOut ?? 0} complet(s)`} />
                <KpiTile label="Indice moyen, 30 nuits" value={d.positioning[0].averageIndex === null ? null : num(d.positioning[0].averageIndex, 1)} unavailableReason="Aucune nuit comparable" hint="100 = au niveau de la médiane" onClick={() => setTab('positioning')} />
                <KpiTile label="Couverture des relevés" value={d.quality.coveragePct === null ? null : `${num(d.quality.coveragePct, 1)} %`} unavailableReason="Aucun concurrent" hint={`Frais : ${d.quality.freshPct === null ? '—' : `${num(d.quality.freshPct, 1)} %`}`} onClick={() => setTab('quality')} />
              </div>
              <RateGrid data={d} onOpenNight={openNight} onSettings={() => setTab('settings')} />
            </>}
            {tab === 'night' && <NightPanel supabase={supabase} hotelId={hotel.id} data={d} date={nightDate} onDate={setSelected} params={criteria} canManage={canManage} onSaved={reload} showToast={showToast} />}
            {tab === 'positioning' && <PositioningPanel data={d} />}
            {tab === 'changes' && <ChangesPanel data={d} onOpenNight={openNight} />}
            {tab === 'parity' && <ParityPanel supabase={supabase} hotelId={hotel.id} params={{ los: criteria.los, guests: criteria.guests }} from={d.from} to={d.to} currency={d.criteria.currency} canManage={canManage} showToast={showToast} />}
            {tab === 'quality' && <QualityPanel data={d} />}
            <p className="text-xs text-slate-600 dark:text-slate-400">Données observées, analysées le {moment(d.asOf)}. Sources : {d.sources.length ? d.sources.map(sourceName).join(', ') : 'aucune'}. Votre tarif (plan {d.criteria.ownPlan ?? 'non défini'}) est supposé TTC, comme les prix publics relevés.</p>
          </div>
        )}
    </div>
  );
}
