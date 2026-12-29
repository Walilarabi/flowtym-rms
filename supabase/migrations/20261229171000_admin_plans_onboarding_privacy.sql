-- Offres et quotas, création d'organisations et d'hôtels, démarrage, demandes de confidentialité
-- (2026-12-29). NON appliquée à la base réelle. Après 20261229170000. Additive.
-- Aucun prix, aucun prestataire de paiement. Une organisation sans abonnement enregistré a l'offre
-- par défaut, qui ouvre tout sans plafond : appliquer cette migration ne bloque personne.
begin;

-- ---------------------------------------------------------------------------
-- 1. Catalogue des offres (référentiel de configuration, écrit par migration seulement)
-- ---------------------------------------------------------------------------
create table if not exists public.saas_features (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label text not null,
  sort_order integer not null default 0
);
create table if not exists public.saas_plans (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  label text not null,
  description text not null,
  all_features boolean not null default false,
  -- null = sans plafond
  max_hotels integer check (max_hotels is null or max_hotels > 0),
  max_users integer check (max_users is null or max_users > 0),
  history_months integer check (history_months is null or history_months > 0),
  max_monthly_imports integer check (max_monthly_imports is null or max_monthly_imports > 0),
  is_default boolean not null default false,
  is_proposal boolean not null default true,
  sort_order integer not null default 0,
  is_active boolean not null default true
);
create unique index if not exists saas_plans_one_default on public.saas_plans (is_default) where is_default;
create table if not exists public.saas_plan_features (
  plan_code text not null references public.saas_plans(code) on delete cascade,
  feature_code text not null references public.saas_features(code) on delete cascade,
  primary key (plan_code, feature_code)
);
create index if not exists saas_plan_features_feature_idx on public.saas_plan_features (feature_code);

insert into public.saas_features (code, label, sort_order) values
  ('rate_calendar','Calendrier et plans tarifaires',10), ('recommendations','Recommandations tarifaires',20),
  ('forecasting','Prévision de la demande',30), ('events','Veille événementielle',40), ('compset','Suivi des concurrents',50),
  ('budgets','Budget et atterrissage',60), ('alerts','Alertes',70), ('meetings','Revenue meeting',80),
  ('strategies','Stratégies et restrictions',90), ('groups','Groupes et déplacement',100), ('portfolio','Portefeuille multi-hôtels',110),
  ('automation','Automatisation',120), ('assistant','Assistant',130), ('connectors','Connecteurs PMS et channel manager',140),
  ('integration_api','API d''intégration',150)
on conflict (code) do nothing;
insert into public.saas_plans (code, label, description, all_features, max_hotels, max_users, history_months, max_monthly_imports, is_default, is_proposal, sort_order) values
  ('integral','Intégral','Toutes les fonctions, sans plafond. Offre appliquée par défaut.', true, null, null, null, null, true, false, 0),
  ('essentiel','Essentiel','Un hôtel indépendant : calendrier, recommandations, événements.', false, 1, 5, 24, 60, false, true, 10),
  ('avance','Avancé','Hôtel ou petit groupe avec revenue manager dédié.', false, 5, 20, 36, 500, false, true, 20),
  ('groupe','Groupe','Portefeuille multi-hôtels, automatisation et API.', true, null, null, null, null, false, true, 30)
on conflict (code) do nothing;
insert into public.saas_plan_features (plan_code, feature_code)
select 'essentiel', code from public.saas_features where code in ('rate_calendar','recommendations','forecasting','events','alerts')
union all
select 'avance', code from public.saas_features where code not in ('portfolio','automation','integration_api')
on conflict do nothing;

create table if not exists public.organization_subscriptions (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  plan_code text not null references public.saas_plans(code),
  status text not null default 'active' check (status in ('trialing','active','suspended','cancelled')),
  trial_started_on date,
  trial_ends_on date,
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (trial_ends_on is null or (trial_started_on is not null and trial_ends_on >= trial_started_on)),
  check (status <> 'trialing' or trial_ends_on is not null)
);
create index if not exists organization_subscriptions_plan_idx on public.organization_subscriptions (plan_code);
create index if not exists organization_subscriptions_updated_by_idx on public.organization_subscriptions (updated_by);

alter table public.saas_features enable row level security;
alter table public.saas_plans enable row level security;
alter table public.saas_plan_features enable row level security;
alter table public.organization_subscriptions enable row level security;
create policy saas_features_read on public.saas_features for select to authenticated using ((select auth.uid()) is not null);
create policy saas_plans_read on public.saas_plans for select to authenticated using ((select auth.uid()) is not null);
create policy saas_plan_features_read on public.saas_plan_features for select to authenticated using ((select auth.uid()) is not null);
create policy organization_subscriptions_read on public.organization_subscriptions for select to authenticated
  using (flowtym_private.is_org_member(organization_id));
revoke all on public.saas_features, public.saas_plans, public.saas_plan_features, public.organization_subscriptions from anon, authenticated;
grant select on public.saas_features, public.saas_plans, public.saas_plan_features, public.organization_subscriptions to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Droits d'offre et compteurs
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.effective_plan(p_organization_id uuid) returns public.saas_plans
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select p from public.saas_plans p
  where p.code = (select s.plan_code from public.organization_subscriptions s where s.organization_id = p_organization_id)
     or (p.is_default and not exists (select 1 from public.organization_subscriptions s where s.organization_id = p_organization_id))
  limit 1;
$$;
-- Utilisable en SQL (politique, RPC) et par l'API. Faux hors de son organisation, et quand
-- l'abonnement est suspendu ou résilié. Une fin d'essai ne coupe rien : la décision est humaine.
create or replace function public.organization_has_feature(p_organization_id uuid, p_feature text) returns boolean
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select flowtym_private.is_org_member(p_organization_id)
    and not exists (select 1 from public.organization_subscriptions s where s.organization_id = p_organization_id and s.status in ('suspended','cancelled'))
    and exists (select 1 from flowtym_private.effective_plan(p_organization_id) p
      where p.all_features or exists (select 1 from public.saas_plan_features f where f.plan_code = p.code and f.feature_code = p_feature));
$$;

create or replace function flowtym_private.assert_quota(p_organization_id uuid, p_kind text, p_add integer default 1) returns void
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v_plan public.saas_plans := flowtym_private.effective_plan(p_organization_id); v_used integer; v_max integer;
begin
  if exists (select 1 from public.organization_subscriptions where organization_id = p_organization_id and status in ('suspended','cancelled')) then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;
  if p_kind = 'hotels' then
    v_max := v_plan.max_hotels;
    select count(*) into v_used from public.hotels where organization_id = p_organization_id and is_active;
  elsif p_kind = 'users' then
    v_max := v_plan.max_users;
    -- Une invitation en attente réserve une place.
    select (select count(*) from public.users where organization_id = p_organization_id and deactivated_at is null and role <> 'integration')
         + (select count(*) from public.organization_invitations where organization_id = p_organization_id and status = 'pending' and expires_at > now())
      into v_used;
  else
    raise exception 'QUOTA_KIND_UNKNOWN' using errcode = '22023';
  end if;
  if v_max is not null and v_used + p_add > v_max then
    raise exception 'QUOTA_EXCEEDED' using errcode = 'P0001', detail = format('%s : %s utilisés, plafond %s', p_kind, v_used, v_max);
  end if;
end $$;

create or replace function flowtym_private.admin_organization_usage_internal(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, flowtym_private as $$
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  return jsonb_build_object(
    'hotels', (select count(*) from public.hotels where organization_id = p_organization_id and is_active),
    'users', (select count(*) from public.users where organization_id = p_organization_id and deactivated_at is null and role <> 'integration'),
    'pendingInvitations', (select count(*) from public.organization_invitations where organization_id = p_organization_id and status = 'pending' and expires_at > now()),
    'integrationAccounts', (select count(*) from public.users where organization_id = p_organization_id and deactivated_at is null and role = 'integration'),
    'importsThisMonth', (select count(*) from public.data_ingestion_jobs where organization_id = p_organization_id
        and created_at >= date_trunc('month', now()) and status in ('completed','partial') and job_type !~ '^manual_entry'),
    'oldestHistoryDate', (select min(d) from (
        select min(x.stay_date) d from public.hotel_historical_daily x where x.organization_id = p_organization_id
        union all select min(r.arrival_date) from public.hotel_reservation_events r where r.organization_id = p_organization_id) q),
    'asOf', now());
end $$;

create or replace function flowtym_private.admin_set_subscription_internal(p_organization_id uuid, p_plan_code text, p_status text, p_trial_started_on date, p_trial_ends_on date, p_expected_version integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v_before public.organization_subscriptions; v_after public.organization_subscriptions;
begin
  if not flowtym_private.is_super_admin() then raise exception 'ORG_SCOPE_FORBIDDEN' using errcode = '42501'; end if;
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.require_aal2();
  perform 1 from public.organizations where id = p_organization_id for no key update;
  if not exists (select 1 from public.saas_plans where code = p_plan_code and is_active) then raise exception 'PLAN_UNKNOWN' using errcode = '22023'; end if;
  select * into v_before from public.organization_subscriptions where organization_id = p_organization_id for update;
  if coalesce(v_before.version, 0) <> coalesce(p_expected_version, 0) then raise exception 'VERSION_CONFLICT' using errcode = '40001'; end if;
  insert into public.organization_subscriptions as s (organization_id, plan_code, status, trial_started_on, trial_ends_on, updated_by)
  values (p_organization_id, p_plan_code, p_status, p_trial_started_on, p_trial_ends_on, (select auth.uid()))
  on conflict (organization_id) do update set plan_code = excluded.plan_code, status = excluded.status, trial_started_on = excluded.trial_started_on,
    trial_ends_on = excluded.trial_ends_on, updated_by = excluded.updated_by, updated_at = now(), version = s.version + 1
  returning * into v_after;
  perform flowtym_private.log_access_change(p_organization_id, 'subscription_changed', null, null, null,
    case when v_before.organization_id is not null then to_jsonb(v_before) - 'updated_by' end, to_jsonb(v_after) - 'updated_by', p_reason);
  return to_jsonb(v_after) - 'updated_by';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Organisations et hôtels
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.admin_create_organization_internal(p_name text, p_trial_days integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v_id uuid; v_name text := btrim(coalesce(p_name, '')); v_slug text;
begin
  if not flowtym_private.is_super_admin() then raise exception 'ORG_SCOPE_FORBIDDEN' using errcode = '42501'; end if;
  perform flowtym_private.require_aal2();
  if char_length(v_name) not between 2 and 120 then raise exception 'NAME_INVALID' using errcode = '22023'; end if;
  if p_trial_days is not null and p_trial_days not between 1 and 365 then raise exception 'TRIAL_INVALID' using errcode = '22023'; end if;
  if exists (select 1 from public.organizations where lower(name) = lower(v_name)) then raise exception 'ORGANIZATION_EXISTS' using errcode = 'P0001'; end if;
  v_slug := trim(both '-' from regexp_replace(lower(translate(v_name, 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucaaaeeeeiioouuuc')), '[^a-z0-9]+', '-', 'g'));
  v_slug := left(coalesce(nullif(v_slug, ''), 'organisation'), 50) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 6);
  insert into public.organizations (name, slug) values (v_name, v_slug) returning id into v_id;
  if p_trial_days is not null then
    insert into public.organization_subscriptions (organization_id, plan_code, status, trial_started_on, trial_ends_on, updated_by)
    select v_id, code, 'trialing', current_date, current_date + p_trial_days, (select auth.uid()) from public.saas_plans where is_default;
  end if;
  perform flowtym_private.log_access_change(v_id, 'organization_created', null, null, null, null, jsonb_build_object('name', v_name, 'slug', v_slug, 'trialDays', p_trial_days), null);
  return jsonb_build_object('id', v_id, 'name', v_name, 'slug', v_slug);
end $$;

-- Contrôle commun d'une fiche hôtel. Liste fermée de champs : tout autre champ est refusé
-- (organization_id, is_active, id… ne passent jamais par ici).
create or replace function flowtym_private.check_hotel_fields(p jsonb) returns void
language plpgsql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare k text; n numeric;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'FIELDS_REQUIRED' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('name','city','country','address','group_name','stars','segment','timezone','currency','room_count','rate_floor','rate_ceiling','max_rate_change_pct') then
      raise exception 'FIELD_NOT_ALLOWED' using errcode = '22023', detail = left(k, 60);
    end if;
    if jsonb_typeof(p -> k) in ('object','array','boolean') then raise exception 'FIELD_INVALID' using errcode = '22023', detail = k; end if;
  end loop;
  foreach k in array array['name','city','country','timezone','currency'] loop
    if p ? k and char_length(btrim(coalesce(p ->> k, ''))) not between 2 and 120 then raise exception 'FIELD_INVALID' using errcode = '22023', detail = k; end if;
  end loop;
  foreach k in array array['address','group_name','segment'] loop
    if char_length(coalesce(p ->> k, '')) > 200 then raise exception 'FIELD_INVALID' using errcode = '22023', detail = k; end if;
  end loop;
  if p ? 'timezone' and not exists (select 1 from pg_catalog.pg_timezone_names where name = p ->> 'timezone') then raise exception 'TIMEZONE_UNKNOWN' using errcode = '22023'; end if;
  if p ? 'currency' and p ->> 'currency' !~ '^[A-Z]{3}$' then raise exception 'CURRENCY_INVALID' using errcode = '22023'; end if;
  foreach k in array array['stars','room_count','rate_floor','rate_ceiling','max_rate_change_pct'] loop
    continue when p ->> k is null;
    begin n := (p ->> k)::numeric; exception when others then raise exception 'FIELD_INVALID' using errcode = '22023', detail = k; end;
    if n = 'NaN'::numeric or (k = 'stars' and (n not between 1 and 5 or n <> trunc(n))) or (k = 'room_count' and (n not between 1 and 10000 or n <> trunc(n)))
       or (k in ('rate_floor','rate_ceiling') and (n <= 0 or n > 100000)) or (k = 'max_rate_change_pct' and (n <= 0 or n > 100)) then
      raise exception 'FIELD_INVALID' using errcode = '22023', detail = k;
    end if;
  end loop;
end $$;

create or replace function flowtym_private.admin_create_hotel_internal(p_organization_id uuid, p_fields jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotels; f jsonb := p_fields;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.check_hotel_fields(f);
  if not (f ? 'name' and f ? 'city' and f ? 'country' and f ? 'timezone' and f ? 'currency') then raise exception 'FIELDS_REQUIRED' using errcode = '22023'; end if;
  perform 1 from public.organizations where id = p_organization_id for no key update;
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.assert_quota(p_organization_id, 'hotels', 1);
  insert into public.hotels (organization_id, name, city, country, address, group_name, stars, segment, timezone, currency, room_count)
  values (p_organization_id, btrim(f->>'name'), btrim(f->>'city'), btrim(f->>'country'), nullif(btrim(f->>'address'), ''), nullif(btrim(f->>'group_name'), ''),
    (f->>'stars')::numeric::integer, nullif(btrim(f->>'segment'), ''), f->>'timezone', f->>'currency', (f->>'room_count')::numeric::integer)
  returning * into v;
  insert into public.hotel_onboarding (hotel_id, organization_id, updated_by) values (v.id, v.organization_id, (select auth.uid()));
  perform flowtym_private.log_access_change(p_organization_id, 'hotel_created', null, null, v.id, null,
    jsonb_build_object('name', v.name, 'city', v.city, 'country', v.country, 'timezone', v.timezone, 'currency', v.currency, 'room_count', v.room_count), null);
  return jsonb_build_object('id', v.id, 'name', v.name);
end $$;

-- Fiche et bornes d'un hôtel, par son gestionnaire. public.hotels n'accepte aucune écriture directe.
create or replace function flowtym_private.update_hotel_profile_internal(p_hotel_id uuid, p_fields jsonb, p_expected_updated_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare b public.hotels; a public.hotels; f jsonb := p_fields; v_keys text[];
begin
  if (select auth.uid()) is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into b from public.hotels where id = p_hotel_id for update;
  if not found or not flowtym_private.can_manage_hotel(b.id, b.organization_id) then raise exception 'HOTEL_SCOPE_FORBIDDEN' using errcode = '42501'; end if;
  perform flowtym_private.check_hotel_fields(f);
  if p_expected_updated_at is distinct from b.updated_at then raise exception 'VERSION_CONFLICT' using errcode = '40001'; end if;
  update public.hotels h set
    name = case when f ? 'name' then btrim(f->>'name') else h.name end,
    city = case when f ? 'city' then btrim(f->>'city') else h.city end,
    country = case when f ? 'country' then btrim(f->>'country') else h.country end,
    address = case when f ? 'address' then nullif(btrim(f->>'address'), '') else h.address end,
    group_name = case when f ? 'group_name' then nullif(btrim(f->>'group_name'), '') else h.group_name end,
    stars = case when f ? 'stars' then (f->>'stars')::numeric::integer else h.stars end,
    segment = case when f ? 'segment' then nullif(btrim(f->>'segment'), '') else h.segment end,
    timezone = case when f ? 'timezone' then f->>'timezone' else h.timezone end,
    currency = case when f ? 'currency' then f->>'currency' else h.currency end,
    room_count = case when f ? 'room_count' then (f->>'room_count')::numeric::integer else h.room_count end,
    rate_floor = case when f ? 'rate_floor' then (f->>'rate_floor')::numeric else h.rate_floor end,
    rate_ceiling = case when f ? 'rate_ceiling' then (f->>'rate_ceiling')::numeric else h.rate_ceiling end,
    max_rate_change_pct = case when f ? 'max_rate_change_pct' then (f->>'max_rate_change_pct')::numeric else h.max_rate_change_pct end,
    updated_at = clock_timestamp()
  where h.id = p_hotel_id returning * into a;
  if (f ? 'rate_floor' or f ? 'rate_ceiling') and ((a.rate_floor is null) <> (a.rate_ceiling is null) or a.rate_floor >= a.rate_ceiling) then raise exception 'RATE_BOUNDS_INVALID' using errcode = '22023'; end if;
  -- Le profil de paramètres porte aussi les bornes (moteur de recommandation) : une seule vérité.
  if f ? 'rate_floor' or f ? 'rate_ceiling' or f ? 'max_rate_change_pct' then
    insert into public.hotel_parameters_profiles (organization_id, hotel_id, currency, timezone, floor_rate, ceiling_rate, max_daily_rate_change_pct, updated_by)
    values (a.organization_id, a.id, a.currency, a.timezone, a.rate_floor, a.rate_ceiling, a.max_rate_change_pct, (select auth.uid()))
    on conflict (hotel_id) do update set floor_rate = excluded.floor_rate, ceiling_rate = excluded.ceiling_rate,
      max_daily_rate_change_pct = excluded.max_daily_rate_change_pct, updated_by = excluded.updated_by, updated_at = now();
  end if;
  if f ? 'timezone' or f ? 'currency' then
    update public.hotel_parameters_profiles set currency = a.currency, timezone = a.timezone, updated_at = now() where hotel_id = a.id;
  end if;
  select array_agg(k) into v_keys from jsonb_object_keys(f) k;
  insert into public.hotel_settings_audit_logs (organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state, reason_text)
  select a.organization_id, a.id, (select auth.uid()), 'hotel_profile_updated', 'hotel', a.id,
    (select jsonb_object_agg(k, to_jsonb(b) -> k) from unnest(v_keys) k), (select jsonb_object_agg(k, to_jsonb(a) -> k) from unnest(v_keys) k), left(p_reason, 500)
  where v_keys is not null;
  return jsonb_build_object('id', a.id, 'updatedAt', a.updated_at);
end $$;

-- Archivage réversible : l'hôtel disparaît des écrans, ses données restent.
create or replace function flowtym_private.admin_set_hotel_active_internal(p_organization_id uuid, p_hotel_id uuid, p_active boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotels;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.require_aal2();
  if p_active is null then raise exception 'ACTIVE_REQUIRED' using errcode = '22023'; end if;
  perform 1 from public.organizations where id = p_organization_id for no key update;
  select * into v from public.hotels where id = p_hotel_id and organization_id = p_organization_id for update;
  if not found then raise exception 'HOTEL_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.is_active = p_active then return jsonb_build_object('active', p_active, 'changed', false); end if;
  if p_active then perform flowtym_private.assert_quota(p_organization_id, 'hotels', 1); end if;
  update public.hotels set is_active = p_active, updated_at = clock_timestamp() where id = p_hotel_id;
  perform flowtym_private.log_access_change(p_organization_id, case when p_active then 'hotel_restored' else 'hotel_archived' end, null, null, p_hotel_id,
    jsonb_build_object('active', not p_active), jsonb_build_object('active', p_active, 'name', v.name), p_reason);
  return jsonb_build_object('active', p_active, 'changed', true);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Démarrage d'un hôtel : seule la progression déclarée est stockée, l'état se calcule
-- ---------------------------------------------------------------------------
create table if not exists public.hotel_onboarding (
  hotel_id uuid primary key,
  organization_id uuid not null,
  current_step text not null default 'identity' check (current_step in ('identity','capacity','room_types','rate_plans','bounds','compset','sources','first_import')),
  -- Étape écartée par l'hôtel, avec son motif : {"compset": "Aucun concurrent comparable"}
  not_applicable jsonb not null default '{}'::jsonb check (jsonb_typeof(not_applicable) = 'object' and pg_column_size(not_applicable) < 4000),
  declared_sources jsonb not null default '[]'::jsonb check (jsonb_typeof(declared_sources) = 'array' and jsonb_array_length(declared_sources) <= 10 and pg_column_size(declared_sources) < 4000),
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index if not exists hotel_onboarding_hotel_org_idx on public.hotel_onboarding (hotel_id, organization_id);
create index if not exists hotel_onboarding_org_idx on public.hotel_onboarding (organization_id);
create index if not exists hotel_onboarding_updated_by_idx on public.hotel_onboarding (updated_by);
alter table public.hotel_onboarding enable row level security;
create policy hotel_onboarding_select on public.hotel_onboarding for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy hotel_onboarding_insert on public.hotel_onboarding for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_onboarding_update on public.hotel_onboarding for update to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
revoke all on public.hotel_onboarding from anon, authenticated;
grant select, insert, update on public.hotel_onboarding to authenticated;

create or replace function public.save_hotel_onboarding(p_hotel_id uuid, p_step text, p_not_applicable jsonb, p_declared_sources jsonb, p_expected_version integer) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v public.hotel_onboarding; k text; val jsonb;
begin
  for k, val in select * from jsonb_each(coalesce(p_not_applicable, '{}'::jsonb)) loop
    if k not in ('compset','sources','first_import') or jsonb_typeof(val) <> 'string' or char_length(btrim(val #>> '{}')) not between 3 and 300 then
      raise exception 'NOT_APPLICABLE_INVALID' using errcode = '22023';
    end if;
  end loop;
  select * into v from public.hotel_onboarding where hotel_id = p_hotel_id for update;
  if coalesce(v.version, 0) <> coalesce(p_expected_version, 0) then raise exception 'VERSION_CONFLICT' using errcode = '40001'; end if;
  insert into public.hotel_onboarding as o (hotel_id, organization_id, current_step, not_applicable, declared_sources, updated_by)
  values (p_hotel_id, v_org, p_step, coalesce(p_not_applicable, '{}'::jsonb), coalesce(p_declared_sources, '[]'::jsonb), (select auth.uid()))
  on conflict (hotel_id) do update set current_step = excluded.current_step, not_applicable = excluded.not_applicable,
    declared_sources = excluded.declared_sources, updated_by = excluded.updated_by, updated_at = now(), version = o.version + 1
  returning * into v;
  return jsonb_build_object('version', v.version);
end $$;

-- Faits lus dans les données réelles ; les règles de complétude sont dans _shared/onboarding.ts.
create or replace function public.hotel_onboarding_facts(p_hotel_id uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select jsonb_build_object(
    'hotel', jsonb_build_object('id', h.id, 'organizationId', h.organization_id, 'name', h.name, 'city', h.city, 'country', h.country, 'address', h.address, 'groupName', h.group_name,
      'stars', h.stars, 'segment', h.segment, 'timezone', h.timezone, 'currency', h.currency, 'roomCount', h.room_count,
      'rateFloor', h.rate_floor, 'rateCeiling', h.rate_ceiling, 'maxRateChangePct', h.max_rate_change_pct, 'updatedAt', h.updated_at),
    'parameters', (select jsonb_build_object('floor', p.floor_rate, 'ceiling', p.ceiling_rate, 'maxChangePct', p.max_daily_rate_change_pct) from public.hotel_parameters_profiles p where p.hotel_id = h.id),
    'roomTypes', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'capacity', r.capacity, 'roomsCount', r.rooms_count) order by r.code), '[]'::jsonb) from public.hotel_room_types r where r.hotel_id = h.id and r.is_active),
    'ratePlans', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'refundable', r.refundable, 'mealPlan', r.meal_plan) order by r.code), '[]'::jsonb) from public.hotel_rate_plans r where r.hotel_id = h.id and r.is_active),
    'competitors', (select coalesce(jsonb_agg(jsonb_build_object('name', c.competitor_name, 'stars', c.stars) order by c.competitor_name), '[]'::jsonb) from public.competitor_hotels c where c.hotel_id = h.id and c.is_active),
    'connections', (select coalesce(jsonb_agg(jsonb_build_object('provider', c.provider, 'name', c.connection_name, 'status', c.connection_status, 'lastSuccessAt', c.last_success_at)), '[]'::jsonb) from public.integration_connections c where c.hotel_id = h.id),
    'imports', jsonb_build_object(
      'jobs', (select count(*) from public.data_ingestion_jobs j where j.hotel_id = h.id and j.status in ('completed','partial') and j.records_written > 0),
      'historical', (select count(*) from public.hotel_historical_import_logs l where l.hotel_id = h.id and l.import_status in ('completed','validated','warning') and l.records_count > 0),
      'lastAt', (select max(d) from (select max(j.created_at) d from public.data_ingestion_jobs j where j.hotel_id = h.id and j.status in ('completed','partial') and j.records_written > 0
        union all select max(l.imported_at) from public.hotel_historical_import_logs l where l.hotel_id = h.id and l.records_count > 0) q),
      'reservations', (select count(*) from (select 1 from public.hotel_reservation_events e where e.hotel_id = h.id limit 1000) q),
      'historyDays', (select count(*) from (select 1 from public.hotel_historical_daily d where d.hotel_id = h.id limit 2000) q)),
    'progress', (select jsonb_build_object('currentStep', o.current_step, 'notApplicable', o.not_applicable, 'declaredSources', o.declared_sources, 'version', o.version, 'updatedAt', o.updated_at) from public.hotel_onboarding o where o.hotel_id = h.id),
    'canManage', flowtym_private.can_manage_hotel(h.id, h.organization_id),
    'asOf', now())
  from public.hotels h where h.id = p_hotel_id;
$$;

-- Saisie groupée des référentiels de démarrage. Ajoute ou met à jour par code ; ne supprime rien.
create or replace function public.save_hotel_referential(p_hotel_id uuid, p_kind text, p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); r jsonb; v_code text; v_name text; n integer := 0; v_before jsonb;
begin
  if p_kind not in ('room_types','rate_plans','competitors') then raise exception 'KIND_UNKNOWN' using errcode = '22023'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'ROWS_INVALID' using errcode = '22023'; end if;
  v_before := (public.hotel_onboarding_facts(p_hotel_id)) -> case p_kind when 'room_types' then 'roomTypes' when 'rate_plans' then 'ratePlans' else 'competitors' end;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_code := upper(btrim(coalesce(r->>'code', ''))); v_name := btrim(coalesce(r->>'name', ''));
    if char_length(v_name) not between 2 and 120 or (p_kind <> 'competitors' and v_code !~ '^[A-Z0-9_-]{1,20}$') then
      raise exception 'ROW_INVALID' using errcode = '22023', detail = left(coalesce(nullif(v_code, ''), v_name), 60);
    end if;
    if p_kind = 'room_types' then
      insert into public.hotel_room_types (organization_id, hotel_id, code, name, capacity, rooms_count)
      values (v_org, p_hotel_id, v_code, v_name, nullif(r->>'capacity', '')::integer, nullif(r->>'roomsCount', '')::integer)
      on conflict (hotel_id, code) do update set name = excluded.name, capacity = excluded.capacity, rooms_count = excluded.rooms_count, is_active = true, updated_at = now();
    elsif p_kind = 'rate_plans' then
      insert into public.hotel_rate_plans (organization_id, hotel_id, code, name, refundable, meal_plan, currency)
      select v_org, p_hotel_id, v_code, v_name, (r->>'refundable')::boolean, nullif(left(r->>'mealPlan', 60), ''), h.currency from public.hotels h where h.id = p_hotel_id
      on conflict (hotel_id, code) do update set name = excluded.name, refundable = excluded.refundable, meal_plan = excluded.meal_plan, is_active = true;
    else
      insert into public.competitor_hotels (organization_id, hotel_id, competitor_name, stars)
      values (v_org, p_hotel_id, v_name, nullif(r->>'stars', '')::integer)
      on conflict (hotel_id, competitor_name) do update set stars = coalesce(excluded.stars, public.competitor_hotels.stars), is_active = true, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  insert into public.hotel_settings_audit_logs (organization_id, hotel_id, actor_user_id, action_type, entity_type, before_state, after_state, reason_text)
  values (v_org, p_hotel_id, (select auth.uid()), 'onboarding_' || p_kind, 'hotel', v_before, p_rows, 'Assistant de démarrage');
  return jsonb_build_object('saved', n);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Confidentialité : l'export est livré par l'API, la suppression n'est JAMAIS exécutée ici
-- ---------------------------------------------------------------------------
create table if not exists public.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  -- La demande survit à la suppression de l'organisation : c'est la preuve qu'elle a été traitée.
  organization_id uuid references public.organizations(id) on delete set null,
  organization_name text not null,
  kind text not null check (kind in ('export','deletion')),
  status text not null check (status in ('delivered','waiting','cancelled','closed')),
  reason_text text check (reason_text is null or char_length(reason_text) <= 1000),
  requested_by uuid references public.users(id) on delete set null,
  requested_by_email text,
  requested_at timestamptz not null default now(),
  not_before timestamptz,
  closed_by uuid references public.users(id) on delete set null,
  closed_at timestamptz,
  closing_note text check (closing_note is null or char_length(closing_note) <= 1000),
  check (kind <> 'deletion' or not_before is not null),
  check ((kind = 'export') = (status = 'delivered'))
);
create unique index if not exists privacy_requests_one_deletion on public.privacy_requests (organization_id) where kind = 'deletion' and status = 'waiting';
create index if not exists privacy_requests_org_idx on public.privacy_requests (organization_id, requested_at desc);
create index if not exists privacy_requests_requested_by_idx on public.privacy_requests (requested_by);
create index if not exists privacy_requests_closed_by_idx on public.privacy_requests (closed_by);
alter table public.privacy_requests enable row level security;
create policy privacy_requests_select on public.privacy_requests for select to authenticated using (flowtym_private.is_org_admin(organization_id));
revoke all on public.privacy_requests from anon, authenticated;
grant select on public.privacy_requests to authenticated;

create or replace function flowtym_private.create_privacy_request_internal(p_organization_id uuid, p_kind text, p_confirmation text, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.privacy_requests; v_name text;
begin
  perform flowtym_private.require_org_admin(p_organization_id);
  perform flowtym_private.require_aal2();
  select name into v_name from public.organizations where id = p_organization_id for no key update;
  if p_kind = 'export' then
    if (select count(*) from public.privacy_requests where organization_id = p_organization_id and kind = 'export' and requested_at > now() - interval '1 day') >= 10 then
      raise exception 'RATE_LIMITED' using errcode = 'P0001';
    end if;
  elsif p_kind = 'deletion' then
    if btrim(coalesce(p_confirmation, '')) <> v_name then raise exception 'CONFIRMATION_MISMATCH' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
    if exists (select 1 from public.privacy_requests where organization_id = p_organization_id and kind = 'deletion' and status = 'waiting') then
      raise exception 'DELETION_ALREADY_REQUESTED' using errcode = 'P0001';
    end if;
  else
    raise exception 'KIND_UNKNOWN' using errcode = '22023';
  end if;
  insert into public.privacy_requests (organization_id, organization_name, kind, status, reason_text, requested_by, requested_by_email, not_before)
  values (p_organization_id, v_name, p_kind, case p_kind when 'export' then 'delivered' else 'waiting' end, nullif(left(btrim(p_reason), 1000), ''),
    (select auth.uid()), (select email from public.users where id = (select auth.uid())), case when p_kind = 'deletion' then now() + interval '30 days' end)
  returning * into v;
  perform flowtym_private.log_access_change(p_organization_id, case p_kind when 'export' then 'privacy_export' else 'privacy_deletion_requested' end, null, null, null, null,
    jsonb_build_object('requestId', v.id, 'notBefore', v.not_before), p_reason);
  return jsonb_build_object('id', v.id, 'status', v.status, 'notBefore', v.not_before);
end $$;

-- p_outcome : 'cancelled' (administrateur de l'organisation) ou 'closed' (FLOWTYM, après le délai,
-- une fois la suppression faite À LA MAIN hors de l'application). Rien n'est effacé ici.
create or replace function flowtym_private.close_privacy_request_internal(p_request_id uuid, p_outcome text, p_note text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v public.privacy_requests;
begin
  select * into v from public.privacy_requests where id = p_request_id for update;
  if not found or not flowtym_private.is_org_admin(v.organization_id) then raise exception 'REQUEST_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.kind <> 'deletion' or v.status <> 'waiting' then raise exception 'REQUEST_NOT_OPEN' using errcode = 'P0001'; end if;
  if p_outcome = 'closed' then
    if not flowtym_private.is_super_admin() then raise exception 'ORG_SCOPE_FORBIDDEN' using errcode = '42501'; end if;
    perform flowtym_private.require_aal2();
    if v.not_before > now() then raise exception 'WAITING_PERIOD' using errcode = 'P0001'; end if;
    if char_length(btrim(coalesce(p_note, ''))) < 10 then raise exception 'NOTE_REQUIRED' using errcode = '22023'; end if;
  elsif p_outcome is distinct from 'cancelled' then
    raise exception 'OUTCOME_UNKNOWN' using errcode = '22023';
  end if;
  update public.privacy_requests set status = p_outcome, closed_by = (select auth.uid()), closed_at = now(), closing_note = nullif(left(btrim(p_note), 1000), '')
    where id = p_request_id;
  if v.organization_id is not null then
    perform flowtym_private.log_access_change(v.organization_id, 'privacy_deletion_' || p_outcome, null, null, null, null, jsonb_build_object('requestId', v.id), p_note);
  end if;
  return jsonb_build_object('status', p_outcome);
end $$;

-- Tables d'une organisation que l'appelant peut lire : couvre d'office les modules à venir. Une
-- table à colonne masquée (jetons d'invitation) n'a pas de droit SELECT entier : elle en sort.
create or replace function public.exportable_tables() returns table (table_name text, key_columns text[])
language sql stable security invoker set search_path = pg_catalog, public as $$
  select c.relname::text, (select array_agg(a.attname::text order by k.n) from pg_index i cross join lateral unnest(i.indkey) with ordinality k(att, n)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.att where i.indrelid = c.oid and i.indisprimary)
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and c.relname <> 'users'
    and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped)
    and has_table_privilege('authenticated', c.oid, 'select') and c.relrowsecurity
    and exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary)
  order by 1;
$$;

-- ---------------------------------------------------------------------------
-- 6. Enveloppes exposées et droits
-- ---------------------------------------------------------------------------
create or replace function public.admin_organization_usage(p_organization_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select flowtym_private.admin_organization_usage_internal(p_organization_id) $$;
create or replace function public.admin_set_subscription(p_organization_id uuid, p_plan_code text, p_status text, p_trial_started_on date, p_trial_ends_on date, p_expected_version integer, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_set_subscription_internal(p_organization_id, p_plan_code, p_status, p_trial_started_on, p_trial_ends_on, p_expected_version, p_reason) $$;
create or replace function public.admin_create_organization(p_name text, p_trial_days integer default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_create_organization_internal(p_name, p_trial_days) $$;
create or replace function public.admin_create_hotel(p_organization_id uuid, p_fields jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_create_hotel_internal(p_organization_id, p_fields) $$;
create or replace function public.admin_set_hotel_active(p_organization_id uuid, p_hotel_id uuid, p_active boolean, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.admin_set_hotel_active_internal(p_organization_id, p_hotel_id, p_active, p_reason) $$;
create or replace function public.update_hotel_profile(p_hotel_id uuid, p_fields jsonb, p_expected_updated_at timestamptz, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.update_hotel_profile_internal(p_hotel_id, p_fields, p_expected_updated_at, p_reason) $$;
create or replace function public.create_privacy_request(p_organization_id uuid, p_kind text, p_confirmation text default null, p_reason text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.create_privacy_request_internal(p_organization_id, p_kind, p_confirmation, p_reason) $$;
create or replace function public.close_privacy_request(p_request_id uuid, p_outcome text, p_note text default null) returns jsonb
language sql security invoker set search_path = '' as $$ select flowtym_private.close_privacy_request_internal(p_request_id, p_outcome, p_note) $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace) and p.proname in (
      'effective_plan','organization_has_feature','check_hotel_fields','save_hotel_onboarding','hotel_onboarding_facts','save_hotel_referential','exportable_tables',
      'admin_organization_usage','admin_organization_usage_internal','admin_set_subscription','admin_set_subscription_internal',
      'admin_create_organization','admin_create_organization_internal','admin_create_hotel','admin_create_hotel_internal',
      'admin_set_hotel_active','admin_set_hotel_active_internal','update_hotel_profile','update_hotel_profile_internal',
      'create_privacy_request','create_privacy_request_internal','close_privacy_request','close_privacy_request_internal') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function flowtym_private.assert_quota(uuid,text,integer) from public, anon, authenticated;

commit;
