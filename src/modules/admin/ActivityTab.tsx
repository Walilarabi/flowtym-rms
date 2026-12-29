import React, { useState } from 'react';
import { buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { orgGet, useLoad } from '../api';
import { formatDateTime, HOTEL_ROLES, Load, ORG_ROLES, SelectField, tdClass, TextField, thClass, type Member, type TabProps } from './shared';

type State = Record<string, unknown> | null | undefined;
type Entry = { id: string; at: string; source: string; hotelId: string | null; actor: string | null; action: string; target: string | null; before?: State; after?: State; reason: string | null };
type Page = { entries: Entry[]; hasMore: boolean; offset: number; limit: number; asOf: string };
type Filters = { source: string; hotelId: string; actorId: string; action: string; from: string; to: string };

const SOURCES: Array<[string, string]> = [['', 'Tout'], ['access', 'Accès et administration'], ['settings', 'Paramètres'], ['decisions', 'Décisions tarifaires'], ['planning', 'Planning'], ['imports', 'Imports']];
const ACTIONS: Record<string, string> = {
  member_role_changed: 'Rôle modifié', member_deactivated: 'Compte désactivé', member_reactivated: 'Compte réactivé', hotel_access_granted: 'Accès hôtel accordé', hotel_access_changed: 'Accès hôtel modifié', hotel_access_revoked: 'Accès hôtel retiré',
  invitation_created: 'Invitation créée', invitation_revoked: 'Invitation révoquée', invitation_accepted: 'Invitation acceptée', organization_created: 'Organisation créée', hotel_created: 'Hôtel créé', hotel_archived: 'Hôtel archivé', hotel_restored: 'Hôtel restauré',
  subscription_changed: 'Offre modifiée', privacy_export: 'Export des données', privacy_deletion_requested: 'Suppression demandée', privacy_deletion_cancelled: 'Demande de suppression annulée', privacy_deletion_closed: 'Demande de suppression clôturée',
  hotel_profile_updated: 'Fiche hôtel modifiée', onboarding_room_types: 'Typologies saisies', onboarding_rate_plans: 'Plans tarifaires saisis', onboarding_competitors: 'Concurrents saisis',
};
const FIELDS: Record<string, string> = { role: 'rôle', active: 'actif', name: 'nom', rate: 'tarif', status: 'statut', rate_floor: 'plancher', rate_ceiling: 'plafond', max_rate_change_pct: 'variation max. (%)', address: 'adresse', stars: 'étoiles', group_name: 'groupe', segment: 'segment', plan_code: 'offre', recordsWritten: 'lignes', room_count: 'chambres', city: 'ville', country: 'pays', timezone: 'fuseau', currency: 'devise', hotels: 'hôtels', days: 'jours', expiresAt: 'expiration', trialDays: 'jours d’essai' };
const HIDDEN = new Set(['organization_id', 'requestId', 'slug', 'version', 'created_at', 'updated_at', 'userId', 'invitationId', 'hotelId']);
const EMPTY: Filters = { source: '', hotelId: '', actorId: '', action: '', from: '', to: '' };

const VALUES: Record<string, string> = { completed: 'terminé', partial: 'partiel', failed: 'échec', processing: 'en cours', trialing: 'essai', active: 'active', suspended: 'suspendue', cancelled: 'résiliée' };
const actionLabel = (a: string) => ACTIONS[a] ?? a.replace(/^file_import:/, 'Import de fichier : ').replace(/_/g, ' ');
const show = (v: unknown, perHotel: boolean): string => v === null || v === undefined ? 'vide' : typeof v === 'boolean' ? (v ? 'oui' : 'non') : typeof v === 'object' ? (Array.isArray(v) ? `${v.length}` : 'modifié')
  : typeof v === 'string' ? VALUES[v] ?? (perHotel ? HOTEL_ROLES[v] : ORG_ROLES[v]?.label) ?? (/^\d{4}-\d\d-\d\dT/.test(v) ? formatDateTime(v) : v) : String(v);
function describe(e: Entry): string {
  const perHotel = e.action.startsWith('hotel_access');
  const before = e.before ?? {}, after = e.after ?? {};
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !HIDDEN.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => `${FIELDS[k] ?? k.replace(/_/g, ' ')} : ${k in before ? `${show(before[k], perHotel)} → ` : ''}${k in after ? show(after[k], perHotel) : 'retiré'}`).join(', ');
}
/** Jour local inclus : la fin est le début du lendemain. */
const dayStart = (d: string, add = 0) => { if (!d) return ''; const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + add); return x.toISOString(); };

export const ActivityTab: React.FC<TabProps> = ({ supabase, organizationId, hotels }) => {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [query, setQuery] = useState<Filters & { offset: number }>({ ...EMPTY, offset: 0 });
  const members = useLoad(() => orgGet<{ members: Member[] }>(supabase, 'admin/members', { organizationId }), [supabase, organizationId]);
  const page = useLoad(() => orgGet<Page>(supabase, 'admin/activity', { organizationId, source: query.source, hotelId: query.hotelId, actorId: query.actorId, action: query.action, from: dayStart(query.from), to: dayStart(query.to, 1), offset: query.offset }), [supabase, organizationId, query]);
  const set = (k: keyof Filters) => (v: string) => { const next = { ...draft, [k]: v }; setDraft(next); if (k !== 'action') setQuery({ ...next, offset: 0 }); };
  const hotelName = (id: string | null) => (id ? hotels.find((h) => h.id === id)?.name ?? 'Hôtel supprimé' : 'Organisation');

  return (
    <Panel title="Journal d’activité" subtitle="Réunit les journaux d’accès, de paramètres, de décisions, de planning et d’imports. Il ne peut être ni modifié ni effacé depuis l’application." bodyClassName="">
      <form onSubmit={(e) => { e.preventDefault(); setQuery({ ...draft, offset: 0 }); }} className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
        <SelectField label="Journal" value={draft.source} onChange={set('source')} options={SOURCES} />
        <SelectField label="Hôtel" value={draft.hotelId} onChange={set('hotelId')} options={[['', 'Tous'], ...hotels.map((h): [string, string] => [h.id, h.name])]} />
        <SelectField label="Personne" value={draft.actorId} onChange={set('actorId')} options={[['', 'Toutes'], ...(members.data?.members ?? []).map((m): [string, string] => [m.id, m.fullName || m.email])]} />
        <TextField label="Du" type="date" value={draft.from} max={draft.to || undefined} onChange={set('from')} />
        <TextField label="Au" type="date" value={draft.to} min={draft.from || undefined} onChange={set('to')} />
        <div className="flex items-end gap-2"><TextField className="min-w-0 flex-1" label="Code d’action contient" value={draft.action} placeholder="invitation, role, hotel…" onChange={set('action')} /><button type="submit" className={buttonClass.secondary}>Filtrer</button></div>
      </form>
      <Load state={page}>{(data) => (
        <>
          {data.entries.length === 0 ? <EmptyState title="Aucune activité" description="Aucune ligne ne correspond à ces filtres." action={<button type="button" className={buttonClass.secondary} onClick={() => { setDraft(EMPTY); setQuery({ ...EMPTY, offset: 0 }); }}>Effacer les filtres</button>} /> : (
            <div className="relative overflow-x-auto"><table className="w-full min-w-[820px]">
              <thead className="border-b border-slate-100 dark:border-slate-800"><tr>{['Date', 'Personne', 'Action', 'Hôtel', 'Détail'].map((h) => <th key={h} scope="col" className={thClass}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.entries.map((e) => (
                <tr key={e.id}><td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatDateTime(e.at)}</td><td className={tdClass}>{e.actor ?? 'Système'}</td>
                  <td className={tdClass}><span className="font-semibold">{actionLabel(e.action)}</span><span className="block text-xs text-slate-500 dark:text-slate-400">{SOURCES.find(([k]) => k === e.source)?.[1]}</span></td>
                  <td className={tdClass}>{hotelName(e.hotelId)}</td><td className={`${tdClass} max-w-md break-words text-xs`}>{[e.target, describe(e), e.reason && `Motif : ${e.reason}`].filter(Boolean).join('. ') || '-'}</td></tr>))}</tbody>
            </table></div>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-slate-100 p-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span className="tabular-nums">{data.entries.length ? `Lignes ${data.offset + 1} à ${data.offset + data.entries.length}, au ${formatDateTime(data.asOf)}` : ''}</span>
            <span className="flex gap-2"><button type="button" className={buttonClass.secondary} disabled={data.offset === 0 || page.loading} onClick={() => setQuery((q) => ({ ...q, offset: Math.max(0, q.offset - data.limit) }))}>Précédent</button><button type="button" className={buttonClass.secondary} disabled={!data.hasMore || page.loading} onClick={() => setQuery((q) => ({ ...q, offset: q.offset + data.limit }))}>Suivant</button></span>
          </div>
        </>
      )}</Load>
    </Panel>
  );
};
