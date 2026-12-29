import React, { useRef, useState } from 'react';
import { PageHeader, Panel } from '../../components/ui/primitives';
import { orgGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { ActivityTab } from './ActivityTab';
import { HelpTab } from './HelpTab';
import { HotelsTab } from './HotelsTab';
import { InvitationsTab } from './InvitationsTab';
import { MembersTab } from './MembersTab';
import { PlanTab } from './PlanTab';
import { PrivacyTab } from './PrivacyTab';
import { SecurityTab } from './SecurityTab';
import { Load, SelectField, type AdminMe, type OrgHotel, type TabProps } from './shared';

type TabId = 'members' | 'invitations' | 'hotels' | 'plan' | 'activity' | 'privacy' | 'security' | 'help';
const TABS: Array<{ id: TabId; label: string; admin: boolean }> = [
  { id: 'members', label: 'Membres', admin: true },
  { id: 'invitations', label: 'Invitations', admin: true },
  { id: 'hotels', label: 'Hôtels et démarrage', admin: false },
  { id: 'plan', label: 'Offre et usage', admin: true },
  { id: 'activity', label: 'Journal d’activité', admin: true },
  { id: 'privacy', label: 'Données et confidentialité', admin: true },
  { id: 'security', label: 'Ma sécurité', admin: false },
  { id: 'help', label: 'Aide', admin: false },
];
// L'écran est remonté à chaque changement d'hôtel : on garde l'onglet et l'organisation ouverts.
let lastTab: TabId | null = null;
let lastOrg: string | null = null;

export default function AdminView(props: ModuleViewProps) {
  const { supabase, hotel, hotels, onNavigate, onSelectHotel, showToast } = props;
  const me = useLoad(() => orgGet<AdminMe>(supabase, 'admin/me'), [supabase]);
  return (
    <div className="space-y-5">
      <PageHeader eyebrow={me.data?.organization?.name ?? 'FLOWTYM'} title="Administration" description="Membres, accès, hôtels, offre et données de l’organisation." />
      {me.data ? <AdminBody me={me.data} supabase={supabase} currentHotelId={hotel.id} visibleHotels={hotels} onNavigate={onNavigate} onSelectHotel={onSelectHotel} showToast={showToast} /> : <Panel><Load state={me}>{() => null}</Load></Panel>}
    </div>
  );
}

function AdminBody({ me, supabase, currentHotelId, visibleHotels, onNavigate, onSelectHotel, showToast }: { me: AdminMe; currentHotelId: string; visibleHotels: ModuleViewProps['hotels'] } & Pick<ModuleViewProps, 'supabase' | 'onNavigate' | 'onSelectHotel' | 'showToast'>) {
  const tabs = TABS.filter((t) => me.canAdmin || !t.admin);
  const [tab, setTabState] = useState<TabId>(() => (lastTab && tabs.some((t) => t.id === lastTab) ? lastTab : tabs[0].id));
  const [org, setOrgState] = useState<string | null>(() => lastOrg ?? me.organization?.id ?? null);
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const setTab = (id: TabId) => { lastTab = id; setTabState(id); };
  const setOrg = (id: string) => { lastOrg = id; setOrgState(id); };

  const orgs = useLoad(() => orgGet<{ organizations: Array<{ id: string; name: string }> }>(supabase, 'admin/organizations'), [supabase]);
  const organizationId = me.isPlatformAdmin ? org ?? orgs.data?.organizations[0]?.id ?? '' : me.organization?.id ?? '';
  const orgHotels = useLoad(async () => {
    if (me.canAdmin) return organizationId ? (await orgGet<{ hotels: OrgHotel[] }>(supabase, 'admin/hotels', { organizationId })).hotels : [];
    return visibleHotels.map((h): OrgHotel => ({ id: h.id, name: h.name, city: h.city, country: h.country, room_count: h.roomCount, timezone: '', currency: '', is_active: true }));
  }, [supabase, organizationId, me.canAdmin]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length].id;
    setTab(target); refs.current[target]?.focus();
  };
  const needsOrg = tab !== 'security' && tab !== 'help';
  const shared: TabProps = {
    supabase, me, organizationId, showToast, hotels: orgHotels.data ?? [], reloadHotels: orgHotels.reload,
    organizationName: orgs.data?.organizations.find((o) => o.id === organizationId)?.name ?? me.organization?.name ?? '',
  };

  return (
    <>
      {me.isPlatformAdmin && orgs.data && orgs.data.organizations.length > 0 && (
        <SelectField className="max-w-md" label="Organisation administrée" value={organizationId} onChange={setOrg} options={orgs.data.organizations.map((o) => [o.id, o.name])} />
      )}
      <div role="tablist" aria-label="Sections d’administration" onKeyDown={onKeyDown} className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
        {tabs.map((t) => (
          <button
            key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" id={`admin-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="admin-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}
            className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500 ${tab === t.id ? 'border-violet-600 text-violet-700 dark:text-violet-300' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}
          >{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" id="admin-panel" aria-labelledby={`admin-tab-${tab}`} key={`${tab}:${organizationId}`} className="space-y-5 text-slate-900 dark:text-slate-100">
        {needsOrg && orgHotels.error ? <Panel><Load state={orgHotels}>{() => null}</Load></Panel>
          : needsOrg && (!orgHotels.data || (me.isPlatformAdmin && !orgs.data)) ? <Panel><Load state={orgs.error ? orgs : { ...orgHotels, data: null }}>{() => null}</Load></Panel>
          : <>
            {tab === 'members' && <MembersTab {...shared} />}
            {tab === 'invitations' && <InvitationsTab {...shared} />}
            {tab === 'hotels' && <HotelsTab {...shared} currentHotelId={currentHotelId} visibleHotelIds={visibleHotels.map((h) => h.id)} onNavigate={onNavigate} onSelectHotel={onSelectHotel} onOrganizationCreated={(id) => { orgs.reload(); setOrg(id); }} />}
            {tab === 'plan' && <PlanTab {...shared} />}
            {tab === 'activity' && <ActivityTab {...shared} />}
            {tab === 'privacy' && <PrivacyTab {...shared} />}
            {tab === 'security' && <SecurityTab supabase={supabase} me={me} showToast={showToast} />}
            {tab === 'help' && <HelpTab onOpenGuide={() => onNavigate('guide')} canAdmin={me.canAdmin} />}
          </>}
      </div>
    </>
  );
}
