-- Administration : droits par hôtel, membres, invitations, journal des accès (2026-12-29).
-- NON appliquée à la base réelle. Additive : aucune donnée supprimée.
--  1. Compte désactivable. Un profil désactivé devient invisible à lui-même : toutes les politiques,
--     qui partent de public.users, se ferment d'un coup, sans attendre l'expiration du jeton.
--  2. can_manage_hotel : hotel_memberships.membership_role = 'revenue_manager' donne la gestion de
--     CET hôtel à un profil gm ou analyst. CHANGEMENT DE COMPORTEMENT : jusqu'ici ce rôle de
--     rattachement ne donnait que la lecture. Vérifier les rattachements existants avant application.
--  3. Profils, organisations, hôtels, rattachements : plus aucune écriture directe par l'API de
--     données. Uniquement les RPC ci-dessous, qui contrôlent, exigent la MFA et journalisent.
--  4. Clés étrangères « même hôtel » sur les dernières références qui ne l'étaient pas.
-- Modèle des RPC : enveloppe public.* en security invoker, corps flowtym_private.*_internal en
-- security definer (schéma non exposé), même schéma que 20261113002000.
begin;

-- ---------------------------------------------------------------------------
-- 1. Désactivation
-- ---------------------------------------------------------------------------
alter table public.users add column if not exists deactivated_at timestamptz;
create index if not exists users_organization_id_idx on public.users (organization_id);
drop policy if exists users_read_own_profile on public.users;
create policy users_read_own_profile on public.users for select to authenticated
  using (id = (select auth.uid()) and deactivated_at is null);

-- ---------------------------------------------------------------------------
-- 2. Fonctions de droit
-- ---------------------------------------------------------------------------
-- deactivated_at est aussi testé ici : ces fonctions sont appelées par des fonctions
-- security definer, pour lesquelles la politique ci-dessus ne s'applique pas.
create or replace function flowtym_private.can_access_hotel(p_hotel_id uuid, p_organization_id uuid)
returns boolean
language sql stable security invoker
set search_path = pg_catalog, public, flowtym_private
as $$
  select exists (
    select 1
    from public.users u
    where u.id = (select auth.uid())
      and u.deactivated_at is null
      and u.role <> 'integration'
      and (
        u.role = 'super_admin'
        or (
          u.organization_id = p_organization_id
          and (
            u.role in ('admin','revenue_manager')
            or exists (
              select 1 from public.hotel_memberships hm
              where hm.hotel_id = p_hotel_id and hm.user_id = u.id
            )
          )
        )
      )
  );
$$;

create or replace function flowtym_private.can_manage_hotel(p_hotel_id uuid, p_organization_id uuid)
returns boolean
language sql stable security invoker
set search_path = pg_catalog, public, flowtym_private
as $$
  select exists (
    select 1
    from public.users u
    where u.id = (select auth.uid())
      and u.deactivated_at is null
      and (
        u.role = 'super_admin'
        or (
          u.organization_id = p_organization_id
          and (
            u.role in ('admin','revenue_manager')
            -- Gestion d'un seul hôtel. Liste fermée : le compte d'intégration reste exclu.
            or (u.role in ('gm','analyst') and exists (
              select 1 from public.hotel_memberships hm
              where hm.hotel_id = p_hotel_id and hm.user_id = u.id
                and hm.organization_id = p_organization_id
                and hm.membership_role = 'revenue_manager'
            ))
          )
        )
      )
  );
$$;

create or replace function flowtym_private.is_super_admin() returns boolean
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select exists (select 1 from public.users u
    where u.id = (select auth.uid()) and u.deactivated_at is null and u.role = 'super_admin');
$$;
create or replace function flowtym_private.is_org_admin(p_organization_id uuid) returns boolean
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select exists (select 1 from public.users u
    where u.id = (select auth.uid()) and u.deactivated_at is null
      and (u.role = 'super_admin' or (u.role = 'admin' and u.organization_id = p_organization_id)));
$$;
create or replace function flowtym_private.is_org_member(p_organization_id uuid) returns boolean
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select exists (select 1 from public.users u
    where u.id = (select auth.uid()) and u.deactivated_at is null and u.role <> 'integration'
      and (u.role = 'super_admin' or u.organization_id = p_organization_id));
$$;
-- Même réponse pour « organisation inconnue » et « organisation d'autrui » : rien à énumérer.
create or replace function flowtym_private.require_org_admin(p_organization_id uuid) returns void
language plpgsql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if (select auth.uid()) is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_organization_id is null or not flowtym_private.is_org_admin(p_organization_id)
     or not exists (select 1 from public.organizations o where o.id = p_organization_id) then
    raise exception 'ORG_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;
end $$;
revoke all on function flowtym_private.is_super_admin(), flowtym_private.is_org_admin(uuid),
  flowtym_private.is_org_member(uuid), flowtym_private.require_org_admin(uuid) from public, anon;
grant execute on function flowtym_private.is_super_admin(), flowtym_private.is_org_admin(uuid),
  flowtym_private.is_org_member(uuid), flowtym_private.require_org_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Fin des écritures directes sur l'annuaire et les accès ; moindre privilège général
-- ---------------------------------------------------------------------------
revoke insert, update, delete on public.users, public.organizations, public.hotels, public.hotel_memberships from anon, authenticated;
drop policy if exists flowtym_tenant_insert on public.hotel_memberships;
drop policy if exists flowtym_tenant_update on public.hotel_memberships;
drop policy if exists flowtym_tenant_delete on public.hotel_memberships;
do $$
declare t record;
begin
  for t in select c.oid, c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') loop
    -- TRUNCATE ignore la RLS ; TRIGGER et REFERENCES n'ont aucun usage applicatif.
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t.relname);
    -- Les journaux sont en ajout seul.
    if t.relname like '%audit\_logs' then
      execute format('revoke update, delete on public.%I from anon, authenticated', t.relname);
    end if;
  end loop;
end $$;
-- anon n'exécute aucune fonction applicative (plusieurs avaient gardé le droit par défaut ;
-- elles refusaient déjà faute de session). authenticated garde exactement ce qu'il avait.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, has_function_privilege('authenticated', p.oid, 'execute') as auth_ok
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace)
      and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.auth_ok then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Références croisées : une ligne ne peut plus viser une recommandation ou une prévision
--    d'un autre hôtel. NOT VALID : l'existant n'est pas revérifié, toute écriture l'est.
--    La clé simple d'origine est remplacée, pas doublée : deux relations vers la même table
--    rendent ambiguë la jointure PostgREST (GET /forecasts échouait).
-- ---------------------------------------------------------------------------
create unique index if not exists daily_rate_intelligence_id_hotel_org_uidx on public.daily_rate_intelligence (id, hotel_id, organization_id);
create unique index if not exists revenue_forecast_runs_id_hotel_org_uidx on public.revenue_forecast_runs (id, hotel_id, organization_id);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'forecast_run_same_hotel_fk') then
    alter table public.daily_demand_forecasts add constraint forecast_run_same_hotel_fk
      foreign key (forecast_run_id, hotel_id, organization_id)
      references public.revenue_forecast_runs (id, hotel_id, organization_id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rate_calendar_reco_same_hotel_fk') then
    alter table public.hotel_rate_calendar_entries add constraint rate_calendar_reco_same_hotel_fk
      foreign key (source_recommendation_id, hotel_id, organization_id)
      references public.daily_rate_intelligence (id, hotel_id, organization_id) on delete set null (source_recommendation_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rm_decision_reco_same_hotel_fk') then
    alter table public.rm_decision_audit_logs add constraint rm_decision_reco_same_hotel_fk
      foreign key (rate_intelligence_id, hotel_id, organization_id)
      references public.daily_rate_intelligence (id, hotel_id, organization_id) on delete set null (rate_intelligence_id) not valid;
  end if;
end $$;
alter table public.daily_demand_forecasts drop constraint if exists daily_demand_forecasts_forecast_run_id_fkey;
alter table public.hotel_rate_calendar_entries drop constraint if exists hotel_rate_calendar_entries_source_recommendation_id_fkey;
alter table public.rm_decision_audit_logs drop constraint if exists rm_decision_audit_logs_rate_intelligence_id_fkey;

-- ---------------------------------------------------------------------------
-- 5. Journal des accès, en ajout seul (aucun droit d'écriture, même pour service_role)
-- ---------------------------------------------------------------------------
create table if not exists public.organization_access_audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  hotel_id uuid,
  actor_user_id uuid references public.users(id) on delete set null,
  actor_email text,
  target_user_id uuid references public.users(id) on delete set null,
  target_email text,
  action text not null check (action in (
    'member_role_changed','member_deactivated','member_reactivated','hotel_access_granted','hotel_access_changed','hotel_access_revoked',
    'invitation_created','invitation_revoked','invitation_accepted','organization_created','hotel_created','hotel_archived','hotel_restored',
    'subscription_changed','privacy_export','privacy_deletion_requested','privacy_deletion_cancelled','privacy_deletion_closed')),
  before_state jsonb,
  after_state jsonb,
  reason_text text check (reason_text is null or char_length(reason_text) <= 500),
  session_aal text,
  created_at timestamptz not null default clock_timestamp(),
  constraint organization_access_audit_logs_hotel_fk foreign key (hotel_id, organization_id)
    references public.hotels(id, organization_id) on delete set null (hotel_id)
);
create index if not exists organization_access_audit_logs_recent_idx on public.organization_access_audit_logs (organization_id, created_at desc);
create index if not exists organization_access_audit_logs_hotel_idx on public.organization_access_audit_logs (hotel_id, organization_id);
create index if not exists organization_access_audit_logs_actor_idx on public.organization_access_audit_logs (actor_user_id);
create index if not exists organization_access_audit_logs_target_idx on public.organization_access_audit_logs (target_user_id);
alter table public.organization_access_audit_logs enable row level security;
create policy organization_access_audit_logs_select on public.organization_access_audit_logs for select to authenticated
  using (flowtym_private.is_org_admin(organization_id));
revoke all on public.organization_access_audit_logs from anon, authenticated, service_role;
grant select on public.organization_access_audit_logs to authenticated, service_role;

create or replace function flowtym_private.log_access_change(
  p_organization_id uuid, p_action text, p_target uuid default null, p_target_email text default null,
  p_hotel_id uuid default null, p_before jsonb default null, p_after jsonb default null, p_reason text default null
) returns void
language sql security definer set search_path = pg_catalog, public, flowtym_private as $$
  insert into public.organization_access_audit_logs (organization_id, hotel_id, actor_user_id, actor_email, target_user_id, target_email,
    action, before_state, after_state, reason_text, session_aal)
  select p_organization_id, p_hotel_id, a.id, a.email, p_target, coalesce(p_target_email, (select email from public.users where id = p_target)),
    p_action, p_before, p_after, nullif(left(btrim(p_reason), 500), ''), coalesce((select auth.jwt()) ->> 'aal', 'aal1')
  from (select auth.uid() as uid) me left join public.users a on a.id = me.uid;
$$;
-- Appelée seulement par les fonctions definer de ce module : personne d'autre ne peut écrire au journal.
revoke all on function flowtym_private.log_access_change(uuid,text,uuid,text,uuid,jsonb,jsonb,text) from public, anon, authenticated, service_role;

-- Quotas : remplacée par la migration 20261229171000 ; sans elle, aucun plafond.
create or replace function flowtym_private.assert_quota(p_organization_id uuid, p_kind text, p_add integer default 1) returns void
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$ begin return; end $$;
revoke all on function flowtym_private.assert_quota(uuid,text,integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Membres
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.admin_list_members_internal(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, flowtym_private as $$
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', u.email, 'fullName', u.full_name, 'role', u.role, 'createdAt', u.created_at, 'deactivatedAt', u.deactivated_at,
      'memberships', coalesce((select jsonb_agg(jsonb_build_object('hotelId', h.id, 'hotelName', h.name, 'role', hm.membership_role) order by h.name)
        from public.hotel_memberships hm join public.hotels h on h.id = hm.hotel_id
        where hm.user_id = u.id and hm.organization_id = p_organization_id), '[]'::jsonb)
    ) order by u.deactivated_at nulls first, lower(u.email))
    from public.users u where u.organization_id = p_organization_id), '[]'::jsonb);
end $$;

-- Contrôles communs à toute modification d'un membre. Verrou sur l'organisation : deux
-- rétrogradations simultanées ne peuvent pas retirer les deux derniers administrateurs.
create or replace function flowtym_private.lock_member_for_admin(p_organization_id uuid, p_user_id uuid) returns public.users
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.users;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.require_aal2();
  perform 1 from public.organizations where id = p_organization_id for no key update;
  perform flowtym_private.require_org_admin(p_organization_id); -- droits relus une fois le verrou obtenu
  if p_user_id = (select auth.uid()) then raise exception 'SELF_CHANGE_FORBIDDEN' using errcode = '42501'; end if;
  select * into v from public.users where id = p_user_id and organization_id = p_organization_id for update;
  if not found then raise exception 'MEMBER_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.role = 'super_admin' then raise exception 'PROTECTED_ACCOUNT' using errcode = '42501'; end if;
  return v;
end $$;

create or replace function flowtym_private.assert_not_last_admin(p_organization_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
begin
  if not exists (select 1 from public.users where organization_id = p_organization_id and role = 'admin'
                 and deactivated_at is null and id <> p_user_id) then
    raise exception 'LAST_ADMIN' using errcode = 'P0001';
  end if;
end $$;

-- Un administrateur retiré ne laisse pas d'invitation utilisable derrière lui.
create or replace function flowtym_private.revoke_invitations_of(p_organization_id uuid, p_user_id uuid) returns integer
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v record; n integer := 0;
begin
  for v in update public.organization_invitations set status = 'revoked', revoked_at = now()
    where organization_id = p_organization_id and created_by = p_user_id and status = 'pending' returning id, email loop
    perform flowtym_private.log_access_change(p_organization_id, 'invitation_revoked', null, v.email, null, null,
      jsonb_build_object('invitationId', v.id), 'Émetteur rétrogradé ou désactivé');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function flowtym_private.admin_set_member_role_internal(p_organization_id uuid, p_user_id uuid, p_role text, p_expected_role text, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.users := flowtym_private.lock_member_for_admin(p_organization_id, p_user_id); n integer := 0;
begin
  -- super_admin n'est jamais attribuable depuis l'application (docs/ADMIN_GUIDE.md).
  if p_role is null or p_role not in ('admin','revenue_manager','gm','analyst','integration') then
    raise exception 'ROLE_NOT_ASSIGNABLE' using errcode = '22023';
  end if;
  if p_expected_role is distinct from v.role then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  if p_role = v.role then return jsonb_build_object('role', v.role, 'changed', false); end if;
  if v.role = 'admin' and v.deactivated_at is null then perform flowtym_private.assert_not_last_admin(p_organization_id, p_user_id); end if;
  update public.users set role = p_role, updated_at = now() where id = p_user_id;
  -- Rattachements cohérents avec le type de compte (humain / technique).
  if p_role = 'integration' then
    update public.hotel_memberships set membership_role = 'integration' where user_id = p_user_id and organization_id = p_organization_id;
  elsif v.role = 'integration' then
    update public.hotel_memberships set membership_role = 'viewer' where user_id = p_user_id and organization_id = p_organization_id;
  end if;
  if v.role = 'admin' then n := flowtym_private.revoke_invitations_of(p_organization_id, p_user_id); end if;
  perform flowtym_private.log_access_change(p_organization_id, 'member_role_changed', p_user_id, v.email, null,
    jsonb_build_object('role', v.role), jsonb_build_object('role', p_role), p_reason);
  return jsonb_build_object('role', p_role, 'changed', true, 'revokedInvitations', n);
end $$;

create or replace function flowtym_private.admin_set_member_active_internal(p_organization_id uuid, p_user_id uuid, p_active boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.users := flowtym_private.lock_member_for_admin(p_organization_id, p_user_id); n integer := 0;
begin
  if p_active is null then raise exception 'ACTIVE_REQUIRED' using errcode = '22023'; end if;
  if p_active = (v.deactivated_at is null) then return jsonb_build_object('active', p_active, 'changed', false); end if;
  if p_active then
    perform flowtym_private.assert_quota(p_organization_id, 'users', 1);
  else
    if v.role = 'admin' then perform flowtym_private.assert_not_last_admin(p_organization_id, p_user_id); end if;
    n := flowtym_private.revoke_invitations_of(p_organization_id, p_user_id);
  end if;
  update public.users set deactivated_at = case when p_active then null else now() end, updated_at = now() where id = p_user_id;
  perform flowtym_private.log_access_change(p_organization_id, case when p_active then 'member_reactivated' else 'member_deactivated' end,
    p_user_id, v.email, null, jsonb_build_object('active', not p_active), jsonb_build_object('active', p_active, 'role', v.role), p_reason);
  return jsonb_build_object('active', p_active, 'changed', true, 'revokedInvitations', n);
end $$;

-- p_role null = retrait de l'accès.
create or replace function flowtym_private.admin_set_hotel_access_internal(p_organization_id uuid, p_user_id uuid, p_hotel_id uuid, p_role text, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.users := flowtym_private.lock_member_for_admin(p_organization_id, p_user_id); v_before text;
begin
  if not exists (select 1 from public.hotels where id = p_hotel_id and organization_id = p_organization_id) then
    raise exception 'HOTEL_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_role is not null and (p_role not in ('hotel_gm','revenue_manager','analyst','viewer','integration')
     or (p_role = 'integration') <> (v.role = 'integration')) then
    raise exception 'HOTEL_ROLE_NOT_ASSIGNABLE' using errcode = '22023';
  end if;
  select membership_role into v_before from public.hotel_memberships where user_id = p_user_id and hotel_id = p_hotel_id;
  if v_before is not distinct from p_role then return jsonb_build_object('role', p_role, 'changed', false); end if;
  if p_role is null then
    delete from public.hotel_memberships where user_id = p_user_id and hotel_id = p_hotel_id;
  else
    insert into public.hotel_memberships (organization_id, hotel_id, user_id, membership_role)
    values (p_organization_id, p_hotel_id, p_user_id, p_role)
    on conflict (hotel_id, user_id) do update set membership_role = excluded.membership_role;
  end if;
  perform flowtym_private.log_access_change(p_organization_id,
    case when p_role is null then 'hotel_access_revoked' when v_before is null then 'hotel_access_granted' else 'hotel_access_changed' end,
    p_user_id, v.email, p_hotel_id, case when v_before is not null then jsonb_build_object('role', v_before) end,
    case when p_role is not null then jsonb_build_object('role', p_role) end, p_reason);
  return jsonb_build_object('role', p_role, 'changed', true);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Invitations : seule l'empreinte du jeton est conservée
-- ---------------------------------------------------------------------------
create table if not exists public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and char_length(email) <= 254 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  org_role text not null check (org_role in ('admin','revenue_manager','gm','analyst')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending','accepted','revoked','expired')),
  expires_at timestamptz not null,
  created_by uuid references public.users(id) on delete set null,
  created_by_email text,
  accepted_by uuid references public.users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);
create unique index if not exists organization_invitations_pending_uidx on public.organization_invitations (organization_id, email) where status = 'pending';
create index if not exists organization_invitations_recent_idx on public.organization_invitations (organization_id, created_at desc);
create index if not exists organization_invitations_created_by_idx on public.organization_invitations (created_by);
create index if not exists organization_invitations_accepted_by_idx on public.organization_invitations (accepted_by);
create table if not exists public.organization_invitation_hotels (
  invitation_id uuid not null,
  organization_id uuid not null,
  hotel_id uuid not null,
  membership_role text not null check (membership_role in ('hotel_gm','revenue_manager','analyst','viewer')),
  primary key (invitation_id, hotel_id),
  foreign key (invitation_id, organization_id) references public.organization_invitations(id, organization_id) on delete cascade,
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index if not exists organization_invitation_hotels_hotel_idx on public.organization_invitation_hotels (hotel_id, organization_id);
create index if not exists organization_invitation_hotels_inv_idx on public.organization_invitation_hotels (invitation_id, organization_id);
alter table public.organization_invitations enable row level security;
alter table public.organization_invitation_hotels enable row level security;
create policy organization_invitations_select on public.organization_invitations for select to authenticated
  using (flowtym_private.is_org_admin(organization_id));
create policy organization_invitation_hotels_select on public.organization_invitation_hotels for select to authenticated
  using (flowtym_private.is_org_admin(organization_id));
revoke all on public.organization_invitations, public.organization_invitation_hotels from anon, authenticated;
-- token_hash n'est lisible par personne, même un administrateur.
grant select (id, organization_id, email, org_role, status, expires_at, created_by, created_by_email, accepted_by, accepted_at, revoked_at, created_at)
  on public.organization_invitations to authenticated;
grant select on public.organization_invitation_hotels to authenticated;

create or replace function flowtym_private.admin_create_invitation_internal(p_organization_id uuid, p_email text, p_role text, p_hotels jsonb, p_days integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  -- Deux UUID v4 : 244 bits issus du générateur cryptographique de PostgreSQL.
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id uuid; v_expires timestamptz; h jsonb; v_hotels integer := 0;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.require_aal2();
  perform 1 from public.organizations where id = p_organization_id for no key update;
  perform flowtym_private.require_org_admin(p_organization_id);
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then raise exception 'EMAIL_INVALID' using errcode = '22023'; end if;
  if p_role is null or p_role not in ('admin','revenue_manager','gm','analyst') then raise exception 'ROLE_NOT_ASSIGNABLE' using errcode = '22023'; end if;
  if p_days is null or p_days not between 1 and 30 then raise exception 'EXPIRY_INVALID' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_hotels, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_hotels, '[]'::jsonb)) > 200 then
    raise exception 'HOTELS_INVALID' using errcode = '22023';
  end if;
  if exists (select 1 from public.users where organization_id = p_organization_id and lower(email) = v_email) then
    raise exception 'ALREADY_MEMBER' using errcode = 'P0001';
  end if;
  if (select count(*) from public.organization_invitations where organization_id = p_organization_id and created_at > now() - interval '1 day') >= 100 then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;
  update public.organization_invitations set status = 'expired'
    where organization_id = p_organization_id and email = v_email and status = 'pending' and expires_at <= now();
  if exists (select 1 from public.organization_invitations where organization_id = p_organization_id and email = v_email and status = 'pending') then
    raise exception 'INVITATION_ALREADY_PENDING' using errcode = 'P0001';
  end if;
  perform flowtym_private.assert_quota(p_organization_id, 'users', 1);
  insert into public.organization_invitations (organization_id, email, org_role, token_hash, expires_at, created_by, created_by_email)
  values (p_organization_id, v_email, p_role, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + make_interval(days => p_days),
    (select auth.uid()), (select email from public.users where id = (select auth.uid())))
  returning id, expires_at into v_id, v_expires;
  for h in select * from jsonb_array_elements(coalesce(p_hotels, '[]'::jsonb)) loop
    if not exists (select 1 from public.hotels where id = (h->>'hotelId')::uuid and organization_id = p_organization_id) then
      raise exception 'HOTEL_NOT_FOUND' using errcode = 'P0002';
    end if;
    if coalesce(h->>'role', '') not in ('hotel_gm','revenue_manager','analyst','viewer') then
      raise exception 'HOTEL_ROLE_NOT_ASSIGNABLE' using errcode = '22023';
    end if;
    insert into public.organization_invitation_hotels (invitation_id, organization_id, hotel_id, membership_role)
    values (v_id, p_organization_id, (h->>'hotelId')::uuid, h->>'role');
    v_hotels := v_hotels + 1;
  end loop;
  if p_role in ('gm','analyst') and v_hotels = 0 then raise exception 'HOTEL_REQUIRED' using errcode = '22023'; end if;
  perform flowtym_private.log_access_change(p_organization_id, 'invitation_created', null, v_email, null, null,
    jsonb_build_object('invitationId', v_id, 'role', p_role, 'hotels', coalesce(p_hotels, '[]'::jsonb), 'expiresAt', v_expires), p_reason);
  return jsonb_build_object('id', v_id, 'token', v_token, 'expiresAt', v_expires);
end $$;

create or replace function flowtym_private.admin_revoke_invitation_internal(p_organization_id uuid, p_invitation_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v_email text;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  update public.organization_invitations set status = 'revoked', revoked_at = now()
    where id = p_invitation_id and organization_id = p_organization_id and status = 'pending' returning email into v_email;
  if not found then raise exception 'INVITATION_NOT_FOUND' using errcode = 'P0002'; end if;
  perform flowtym_private.log_access_change(p_organization_id, 'invitation_revoked', null, v_email, null, null,
    jsonb_build_object('invitationId', p_invitation_id), p_reason);
  return jsonb_build_object('status', 'revoked');
end $$;

-- Acceptation par le titulaire de l'adresse invitée. L'adresse est lue dans auth.users (et non dans
-- le jeton), et doit être confirmée. Jeton inconnu, autre destinataire ou émetteur déchu : même
-- réponse, pour ne rien révéler au porteur d'un lien qui ne lui est pas destiné.
create or replace function flowtym_private.accept_invitation_internal(p_token text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_uid uuid := (select auth.uid()); v_auth jsonb; v_email text;
  i public.organization_invitations; u public.users; h record;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select to_jsonb(a) into v_auth from auth.users a where a.id = v_uid;
  v_email := lower(btrim(v_auth ->> 'email'));
  select * into i from public.organization_invitations
    where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if not found or v_email is null or v_email <> i.email then raise exception 'INVITATION_INVALID' using errcode = 'P0002'; end if;
  if v_auth ? 'email_confirmed_at' and v_auth ->> 'email_confirmed_at' is null then raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501'; end if;
  perform 1 from public.organizations where id = i.organization_id for no key update;
  select * into i from public.organization_invitations where id = i.id for update;
  if i.status <> 'pending' then raise exception 'INVITATION_%', upper(i.status) using errcode = 'P0001'; end if;
  if i.expires_at <= now() then raise exception 'INVITATION_EXPIRED' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.users c where c.id = i.created_by and c.deactivated_at is null
                 and (c.role = 'super_admin' or (c.role = 'admin' and c.organization_id = i.organization_id))) then
    raise exception 'INVITATION_INVALID' using errcode = 'P0002';
  end if;
  select * into u from public.users where id = v_uid for update;
  if found then
    if u.deactivated_at is not null then raise exception 'ACCOUNT_DEACTIVATED' using errcode = '42501'; end if;
    if u.role = 'super_admin' then raise exception 'PROTECTED_ACCOUNT' using errcode = '42501'; end if;
    if u.organization_id = i.organization_id then raise exception 'ALREADY_MEMBER' using errcode = 'P0001'; end if;
    if u.organization_id is not null then raise exception 'ALREADY_IN_ORGANIZATION' using errcode = 'P0001'; end if;
  end if;
  update public.organization_invitations set status = 'accepted', accepted_at = now() where id = i.id; -- libère la place comptée au quota
  perform flowtym_private.assert_quota(i.organization_id, 'users', 1);
  insert into public.users (id, organization_id, email, role) values (v_uid, i.organization_id, v_email, i.org_role)
    on conflict (id) do update set organization_id = excluded.organization_id, role = excluded.role, email = excluded.email, updated_at = now();
  update public.organization_invitations set accepted_by = v_uid where id = i.id;
  for h in select * from public.organization_invitation_hotels where invitation_id = i.id loop
    insert into public.hotel_memberships (organization_id, hotel_id, user_id, membership_role)
    values (i.organization_id, h.hotel_id, v_uid, h.membership_role)
    on conflict (hotel_id, user_id) do update set membership_role = excluded.membership_role;
  end loop;
  perform flowtym_private.log_access_change(i.organization_id, 'invitation_accepted', v_uid, v_email, null, null,
    jsonb_build_object('invitationId', i.id, 'role', i.org_role), null);
  return jsonb_build_object('organizationId', i.organization_id, 'role', i.org_role,
    'organizationName', (select name from public.organizations where id = i.organization_id));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Enveloppes exposées et droits d'exécution
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_members(p_organization_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select flowtym_private.admin_list_members_internal(p_organization_id) $$;
create or replace function public.admin_set_member_role(p_organization_id uuid, p_user_id uuid, p_role text, p_expected_role text, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_set_member_role_internal(p_organization_id, p_user_id, p_role, p_expected_role, p_reason) $$;
create or replace function public.admin_set_member_active(p_organization_id uuid, p_user_id uuid, p_active boolean, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_set_member_active_internal(p_organization_id, p_user_id, p_active, p_reason) $$;
create or replace function public.admin_set_hotel_access(p_organization_id uuid, p_user_id uuid, p_hotel_id uuid, p_role text, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_set_hotel_access_internal(p_organization_id, p_user_id, p_hotel_id, p_role, p_reason) $$;
create or replace function public.admin_create_invitation(p_organization_id uuid, p_email text, p_role text, p_hotels jsonb default '[]'::jsonb, p_days integer default 7, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_create_invitation_internal(p_organization_id, p_email, p_role, p_hotels, p_days, p_reason) $$;
create or replace function public.admin_revoke_invitation(p_organization_id uuid, p_invitation_id uuid, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_revoke_invitation_internal(p_organization_id, p_invitation_id, p_reason) $$;
create or replace function public.accept_invitation(p_token text) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.accept_invitation_internal(p_token) $$;
-- Droits de l'appelant sur un hôtel, pour l'API et les écrans.
create or replace function public.my_hotel_access(p_hotel_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('canAccess', true, 'canManage', flowtym_private.can_manage_hotel(h.id, h.organization_id))
  from public.hotels h where h.id = p_hotel_id $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.proname in (
      'admin_list_members','admin_set_member_role','admin_set_member_active','admin_set_hotel_access','admin_create_invitation',
      'admin_revoke_invitation','accept_invitation','my_hotel_access','admin_list_members_internal','admin_set_member_role_internal',
      'admin_set_member_active_internal','admin_set_hotel_access_internal','admin_create_invitation_internal','admin_revoke_invitation_internal','accept_invitation_internal')
      and p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace) loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- Briques internes : jamais appelables directement.
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'flowtym_private'::regnamespace
      and p.proname in ('lock_member_for_admin','assert_not_last_admin','revoke_invitations_of') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

commit;
