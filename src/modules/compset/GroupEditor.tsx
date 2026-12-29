import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { inputCls, labelCls, thCls, type Competitor, type Group, type GroupKind } from './compsetApi';

type Draft = Record<string, { on: boolean; weight: string; from: string; to: string }>;

export const GroupEditor: React.FC<{ supabase: SupabaseClient; hotelId: string; group: Group | null; competitors: Competitor[]; onCancel: () => void; onSaved: () => void }> = ({ supabase, hotelId, group, competitors, onCancel, onSaved }) => {
  const [head, setHead] = useState({ name: group?.name ?? '', kind: (group?.kind ?? 'primary') as GroupKind, description: group?.description ?? '', isActive: group?.isActive ?? true });
  const [members, setMembers] = useState<Draft>(() => Object.fromEntries(competitors.map((c) => {
    const m = group?.members.find((x) => x.competitorId === c.id);
    return [c.id, { on: !!m, weight: String(m?.weight ?? 1), from: m?.activeFrom ?? '', to: m?.activeTo ?? '' }];
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: string, patch: Partial<Draft[string]>) => setMembers({ ...members, [id]: { ...members[id], ...patch } });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    const list = Object.entries(members).filter(([, m]) => m.on).map(([competitorId, m]) => ({ competitorId, weight: Number(m.weight.replace(',', '.')), activeFrom: m.from || null, activeTo: m.to || null }));
    if (head.isActive && !list.length) { setError('Sélectionnez au moins un concurrent.'); return; }
    if (list.some((m) => !(m.weight > 0 && m.weight <= 100))) { setError('Un poids est compris entre 0 et 100, 0 exclu.'); return; }
    if (list.some((m) => m.activeFrom && m.activeTo && m.activeFrom > m.activeTo)) { setError('Une date de fin précède la date de début.'); return; }
    setBusy(true);
    try { await hotelPost(supabase, hotelId, 'compset/groups', { ...head, id: group?.id, version: group?.version, members: list }); onSaved(); }
    catch (x) { setError(x instanceof Error ? x.message : String(x)); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={labelCls}>Nom<input required maxLength={80} className={inputCls} value={head.name} onChange={(e) => setHead({ ...head, name: e.target.value })} /></label>
        <label className={labelCls}>Type<select className={inputCls} value={head.kind} onChange={(e) => setHead({ ...head, kind: e.target.value as GroupKind })}><option value="primary">Principal</option><option value="secondary">Secondaire</option><option value="custom">Personnalisé</option></select></label>
        <label className={labelCls}>Note<input maxLength={300} className={inputCls} value={head.description} onChange={(e) => setHead({ ...head, description: e.target.value })} /></label>
      </div>
      <div className="overflow-x-auto"><table className="w-full">
        <thead><tr>{['Concurrent', 'Poids', 'Actif à partir du', 'Jusqu\'au'].map((h) => <th key={h} scope="col" className={thCls}>{h}</th>)}</tr></thead>
        <tbody>{competitors.map((c) => { const m = members[c.id]; return (
          <tr key={c.id}>
            <td className="px-3 py-1"><label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200"><input type="checkbox" className="accent-violet-600" checked={m.on} onChange={(e) => set(c.id, { on: e.target.checked })} />{c.name}</label></td>
            <td className="w-24 px-3 py-1"><input aria-label={`Poids de ${c.name}`} inputMode="decimal" className={inputCls} disabled={!m.on} value={m.weight} onChange={(e) => set(c.id, { weight: e.target.value })} /></td>
            <td className="w-44 px-3 py-1"><input type="date" aria-label={`Début pour ${c.name}`} className={inputCls} disabled={!m.on} value={m.from} onChange={(e) => set(c.id, { from: e.target.value })} /></td>
            <td className="w-44 px-3 py-1"><input type="date" aria-label={`Fin pour ${c.name}`} className={inputCls} disabled={!m.on} value={m.to} onChange={(e) => set(c.id, { to: e.target.value })} /></td>
          </tr>); })}</tbody>
      </table></div>
      <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200"><input type="checkbox" className="accent-violet-600" checked={head.isActive} onChange={(e) => setHead({ ...head, isActive: e.target.checked })} />Groupe actif</label>
      <p className="text-xs text-slate-600 dark:text-slate-400">Les dates portent sur la nuit de séjour. Vides : toujours actif.</p>
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      <div className="flex gap-2"><button className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button><button type="button" className={buttonClass.secondary} onClick={onCancel}>Annuler</button></div>
    </form>
  );
};
