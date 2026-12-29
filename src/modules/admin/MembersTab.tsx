import React, { useState } from 'react';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { orgGet, useLoad } from '../api';
import { MemberDialog } from './MemberDialog';
import { formatDate, HOTEL_ROLES, inputClass, Load, ORG_ROLES, tdClass, thClass, type Member, type TabProps } from './shared';

export const MembersTab: React.FC<TabProps> = (props) => {
  const { supabase, me, organizationId, hotels } = props;
  const members = useLoad(() => orgGet<{ members: Member[] }>(supabase, 'admin/members', { organizationId }), [supabase, organizationId]);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const needle = search.trim().toLowerCase();
  const open = members.data?.members.find((m) => m.id === openId) ?? null;
  return (
    <>
      <Panel title="Membres" subtitle="Le rôle fixe la portée ; l’accès par hôtel la précise. Tout changement est journalisé." bodyClassName=""
        actions={<input type="search" aria-label="Rechercher un membre" placeholder="Rechercher" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} max-w-40`} />}>
        <Load state={members}>{(data) => {
          const rows = data.members.filter((m) => !needle || `${m.fullName ?? ''} ${m.email}`.toLowerCase().includes(needle));
          return rows.length === 0 ? <EmptyState title={needle ? 'Aucun membre ne correspond' : 'Aucun membre'} description={needle ? undefined : 'Invitez une première personne depuis l’onglet Invitations.'} /> : (
            <div className="relative overflow-x-auto"><table className="w-full min-w-[720px]">
              <thead className="border-b border-slate-100 dark:border-slate-800"><tr>
                <th scope="col" className={thClass}>Personne</th><th scope="col" className={thClass}>Rôle</th><th scope="col" className={thClass}>Accès par hôtel</th><th scope="col" className={thClass}>État</th><th scope="col" className={thClass}><span className="sr-only">Action</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{rows.map((m) => (
                <tr key={m.id}>
                  <td className={tdClass}><p className="font-semibold text-slate-900 dark:text-white">{m.fullName || m.email.split('@')[0]}{m.id === me.userId && <span className="font-normal text-slate-500"> (vous)</span>}</p><p className="text-xs text-slate-500 dark:text-slate-400">{m.email}</p></td>
                  <td className={tdClass}>{ORG_ROLES[m.role]?.label ?? m.role}</td>
                  <td className={tdClass}>{['admin', 'revenue_manager', 'super_admin'].includes(m.role) ? <span className="text-slate-500 dark:text-slate-400">Tous les hôtels ({hotels.filter((h) => h.is_active).length})</span>
                    : m.memberships.length === 0 ? <Badge tone="warning">Aucun hôtel</Badge>
                    : <ul className="space-y-0.5 text-xs">{m.memberships.map((a) => <li key={a.hotelId}>{a.hotelName} : {HOTEL_ROLES[a.role] ?? a.role}</li>)}</ul>}</td>
                  <td className={tdClass}>{m.deactivatedAt ? <Badge tone="negative">Désactivé le {formatDate(m.deactivatedAt)}</Badge> : <Badge tone="positive">Actif</Badge>}</td>
                  <td className={`${tdClass} text-right`}>{m.id !== me.userId && m.role !== 'super_admin' && <button type="button" className={buttonClass.secondary} aria-label={`Gérer ${m.fullName || m.email}`} onClick={() => setOpenId(m.id)}>Gérer</button>}</td>
                </tr>))}</tbody>
            </table></div>
          );
        }}</Load>
      </Panel>
      <Panel title="Ce que permet chaque rôle">
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {Object.entries(ORG_ROLES).filter(([k]) => k !== 'super_admin').map(([k, r]) => <div key={k}><dt className="text-sm font-semibold text-slate-900 dark:text-white">{r.label}</dt><dd className="text-xs text-slate-600 dark:text-slate-300">{r.scope}</dd></div>)}
          <div><dt className="text-sm font-semibold text-slate-900 dark:text-white">{HOTEL_ROLES.revenue_manager}</dt><dd className="text-xs text-slate-600 dark:text-slate-300">Accès attribué à un directeur ou un analyste : il modifie et décide sur cet hôtel seulement.</dd></div>
        </dl>
      </Panel>
      {open && <MemberDialog key={open.id} {...props} member={open} onClose={() => setOpenId(null)} onChanged={members.reload} />}
    </>
  );
};
