import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { inputCls, labelCls, thCls, type Competitor, type Mapping, type Settings } from './compsetApi';

type Row = { label: string; count: number; roomTypeId: string; quality: '' | Mapping['quality'] };
const rowsOf = (c: Competitor): Row[] => {
  const key = (s: string) => s.trim().toLowerCase(), out = new Map<string, Row>();
  for (const o of c.observedLabels) if (!out.has(key(o.label))) out.set(key(o.label), { label: o.label, count: o.count, roomTypeId: '', quality: '' });
  for (const m of c.mappings) out.set(key(m.label), { label: m.label, count: out.get(key(m.label))?.count ?? 0, roomTypeId: m.roomTypeId ?? '', quality: m.quality });
  return [...out.values()];
};

const Editor: React.FC<{ supabase: SupabaseClient; hotelId: string; competitor: Competitor; settings: Settings; onSaved: () => void }> = ({ supabase, hotelId, competitor, settings, onSaved }) => {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(competitor));
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const addLabel = () => {
    const l = label.trim();
    if (!l) return;
    if (rows.some((r) => r.label.trim().toLowerCase() === l.toLowerCase())) { setError('Ce libellé figure déjà dans la liste.'); return; }
    setRows([...rows, { label: l, count: 0, roomTypeId: '', quality: '' }]); setLabel(''); setError(null);
  };
  const save = async () => {
    const used = rows.filter((r) => r.quality);
    if (used.some((r) => r.quality !== 'not_comparable' && !r.roomTypeId)) { setError('Choisissez la catégorie de votre hôtel pour chaque libellé comparable.'); return; }
    setBusy(true); setError(null);
    try {
      await hotelPost(supabase, hotelId, 'compset/mappings', { competitorId: competitor.id, expectedUpdatedAt: competitor.mappingsUpdatedAt, mappings: used.map((r) => ({ label: r.label, roomTypeId: r.quality === 'not_comparable' ? null : r.roomTypeId, quality: r.quality })) });
      onSaved();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const ro = !settings.canManage;
  return (
    <div className="mt-4 space-y-3">
      <div className="overflow-x-auto"><table className="w-full">
        <thead><tr>{['Libellé relevé', 'Relevés (30 j)', 'Comparabilité', 'Votre catégorie'].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label}>
              <th scope="row" className="px-3 py-1 text-left text-sm font-medium text-slate-800 dark:text-slate-200">{r.label}</th><td className="px-3 py-1 text-sm tabular-nums">{r.count}</td>
              <td className="min-w-44 px-3 py-1"><select aria-label={`Comparabilité de ${r.label}`} disabled={ro} className={inputCls} value={r.quality} onChange={(e) => set(i, { quality: e.target.value as Row['quality'] })}><option value="">Non définie</option><option value="comparable">Comparable</option><option value="approximate">Approchée</option><option value="not_comparable">Non comparable</option></select></td>
              <td className="min-w-44 px-3 py-1"><select aria-label={`Votre catégorie pour ${r.label}`} disabled={ro || !r.quality || r.quality === 'not_comparable'} className={inputCls} value={r.quality === 'not_comparable' ? '' : r.roomTypeId} onChange={(e) => set(i, { roomTypeId: e.target.value })}><option value="">Choisir</option>{settings.roomTypes.map((t) => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}</select></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={4} className="px-3 py-3 text-sm text-slate-600 dark:text-slate-400">Aucun libellé relevé sur les 60 prochaines nuits. Vous pouvez en ajouter un.</td></tr>}
        </tbody>
      </table></div>
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!ro && <div className="flex flex-wrap items-end gap-2">
        <label className={`${labelCls} w-56`}>Autre libellé<input maxLength={200} className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLabel(); } }} /></label>
        <button type="button" className={buttonClass.secondary} disabled={!label.trim()} onClick={addLabel}>Ajouter le libellé</button>
        <button type="button" className={buttonClass.primary} disabled={busy} onClick={() => void save()}>{busy ? 'Enregistrement…' : 'Enregistrer les correspondances'}</button>
      </div>}
    </div>
  );
};

export const MappingEditor: React.FC<{ supabase: SupabaseClient; hotelId: string; settings: Settings; onSaved: () => void }> = ({ supabase, hotelId, settings, onSaved }) => {
  const [id, setId] = useState(settings.competitors[0].id);
  const c = settings.competitors.find((x) => x.id === id) ?? settings.competitors[0];
  return (
    <div>
      <label className={`${labelCls} max-w-sm`}>Concurrent<select className={inputCls} value={c.id} onChange={(e) => setId(e.target.value)}>{settings.competitors.map((x) => <option key={x.id} value={x.id}>{x.name}{x.mappings.length ? ` (${x.mappings.length})` : ''}</option>)}</select></label>
      <Editor key={`${c.id}-${c.mappingsUpdatedAt}`} supabase={supabase} hotelId={hotelId} competitor={c} settings={settings} onSaved={onSaved} />
    </div>
  );
};
