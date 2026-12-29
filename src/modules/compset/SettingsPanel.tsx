import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, EmptyState, Panel, buttonClass } from '../../components/ui/primitives';
import { hotelPost } from '../api';
import { GroupEditor } from './GroupEditor';
import { MappingEditor } from './MappingEditor';
import { AUDIT_LABEL, KIND_LABEL, inputCls, labelCls, moment, num, type Group, type Settings } from './compsetApi';

export const SettingsPanel: React.FC<{ supabase: SupabaseClient; hotelId: string; settings: Settings; onChanged: () => void; showToast: (m: string) => void }> = ({ supabase, hotelId, settings: s, onChanged, showToast }) => {
  const [editing, setEditing] = useState<Group | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', stars: '', roomCount: '', distanceMeters: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = new Map(s.competitors.map((c) => [c.id, c.name]));
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await hotelPost(supabase, hotelId, 'compset/competitors', form);
      setForm({ name: '', stars: '', roomCount: '', distanceMeters: '' }); showToast('Concurrent ajouté'); onChanged();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const field = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => <label className={labelCls}>{label}<input className={inputCls} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} /></label>;
  return (
    <div className="space-y-6">
      {!s.canManage && <p className="text-sm text-slate-600 dark:text-slate-300">Lecture seule : la modification demande un rôle revenue manager ou administrateur.</p>}
      <Panel title="Groupes de concurrents" subtitle="Le groupe principal actif est utilisé par défaut. Le poids sert à la moyenne pondérée ; la médiane n'est pas pondérée."
        actions={s.canManage && s.competitors.length > 0 && !editing && <button className={buttonClass.primary} onClick={() => setEditing('new')}>Créer un groupe</button>}>
        {editing ? <GroupEditor key={editing === 'new' ? 'new' : `${editing.id}-${editing.version}`} supabase={supabase} hotelId={hotelId} group={editing === 'new' ? null : editing} competitors={s.competitors} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); showToast('Groupe enregistré'); onChanged(); }} />
          : !s.groups.length ? <EmptyState compact title="Aucun groupe" description="Tous les concurrents déclarés sont comparés, avec le même poids." /> : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {s.groups.map((g) => (
                <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">{g.name}<Badge tone={g.kind === 'primary' ? 'accent' : 'neutral'}>{KIND_LABEL[g.kind]}</Badge>{!g.isActive && <Badge>Inactif</Badge>}</p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{g.members.map((m) => `${names.get(m.competitorId)} (poids ${num(m.weight, 2)}${m.activeFrom ? `, dès le ${m.activeFrom}` : ''}${m.activeTo ? `, jusqu'au ${m.activeTo}` : ''})`).join(' ; ') || 'Aucun membre'}</p>
                    {g.description && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{g.description}</p>}</div>
                  {s.canManage && <button className={buttonClass.secondary} onClick={() => setEditing(g)}>Modifier</button>}
                </li>
              ))}
            </ul>
          )}
      </Panel>
      <Panel title="Correspondance des catégories" subtitle={`À quelle catégorie de votre hôtel se compare la chambre relevée chez un concurrent. Sans correspondance, seul le libellé « ${s.reference.label ?? 'de référence, non défini'} » est comparé.`}>
        {s.competitors.length ? <MappingEditor supabase={supabase} hotelId={hotelId} settings={s} onSaved={() => { showToast('Correspondances enregistrées'); onChanged(); }} /> : <EmptyState compact title="Aucun concurrent déclaré" />}
      </Panel>
      <Panel title="Concurrents déclarés" subtitle="Le nom doit être celui des fichiers importés : c'est lui qui rattache les relevés.">
        <ul className="grid gap-x-6 gap-y-1 text-sm text-slate-800 sm:grid-cols-2 dark:text-slate-200">
          {s.competitors.map((c) => <li key={c.id}>{c.name}<span className="text-xs text-slate-600 dark:text-slate-400">{[c.stars && ` ${c.stars} étoiles`, c.roomCount && ` ${c.roomCount} chambres`, c.distanceMeters && ` ${num(c.distanceMeters)} m`, !c.isActive && ' inactif'].filter(Boolean).map((x) => `,${x}`).join('')}</span></li>)}
        </ul>
        {s.unmatchedNames.length > 0 && <p className="mt-3 text-xs text-amber-800 dark:text-amber-200">Noms relevés sans concurrent déclaré : {s.unmatchedNames.map((u) => `${u.name} (${u.count})`).join(', ')}.</p>}
        {s.canManage && <form onSubmit={add} className="mt-4 grid grid-cols-2 items-end gap-3 border-t border-slate-100 pt-4 lg:grid-cols-5 dark:border-slate-800">
          <div className="col-span-2 lg:col-span-1">{field('name', 'Nom du concurrent', { required: true, maxLength: 200 })}</div>
          {field('stars', 'Étoiles', { type: 'number', min: 1, max: 5 })}{field('roomCount', 'Chambres', { type: 'number', min: 1 })}{field('distanceMeters', 'Distance (m)', { type: 'number', min: 0 })}
          <button className={`${buttonClass.secondary} justify-center`} disabled={busy}>Ajouter</button>
          {error && <p role="alert" className="col-span-full text-sm text-rose-700 dark:text-rose-300">{error}</p>}
        </form>}
      </Panel>
      <Panel title="Dernières modifications">
        {s.audit.length ? <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-200">{s.audit.map((a) => <li key={a.id}>{moment(a.at)} : {AUDIT_LABEL[a.action] ?? a.action}{a.name && `, ${a.name}`}{a.by && ` (${a.by})`}</li>)}</ul> : <p className="text-sm text-slate-600 dark:text-slate-400">Aucune modification enregistrée.</p>}
      </Panel>
    </div>
  );
};
