-- Budget versionné et taux de change du portefeuille (2026-12-29). Additive ; NON appliquée à la base réelle.
--  * hotel_budget_versions / _lines : budget initial (numéro 0) et reprévisions (1, 2, …), verrouillés
--    à l'approbation. L'approbation du budget initial alimente hotel_budget_targets, déjà lu par le
--    Flowboard et compareWithBudget : une seule référence budgétaire.
--  * hotel_budget_events : journal en ajout seul.
--  * organization_fx_rates : taux saisis à la main, datés et sourcés, en ajout seul.
-- Retour arrière : supprimer les fonctions puis les quatre tables.
begin;

create table if not exists public.hotel_budget_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  budget_year integer not null,
  version_number integer not null,
  label text not null,
  status text not null default 'draft',
  by_segment boolean not null default false,
  -- Origine et hypothèses de construction (source, croissances…) : trace, jamais recalculée.
  assumptions jsonb not null default '{}'::jsonb,
  currency char(3) not null default 'EUR',
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null,
  approved_by uuid references public.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hotel_budget_versions_scope_unique unique (id, hotel_id, organization_id),
  constraint hotel_budget_versions_hotel_org_fk
    foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_budget_versions_status_check check (status in ('draft','approved','discarded')),
  constraint hotel_budget_versions_values_check check (
    budget_year between 2000 and 2100 and version_number between 0 and 99 and char_length(btrim(label)) between 1 and 80)
);
create unique index if not exists hotel_budget_versions_number_uidx
  on public.hotel_budget_versions (hotel_id, budget_year, version_number) where status <> 'discarded';
create index if not exists hotel_budget_versions_org_idx on public.hotel_budget_versions (organization_id);
create index if not exists hotel_budget_versions_created_by_idx on public.hotel_budget_versions (created_by);
create index if not exists hotel_budget_versions_approved_by_idx on public.hotel_budget_versions (approved_by);

create table if not exists public.hotel_budget_version_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  budget_version_id uuid not null,
  month date not null,
  -- « total » quand le budget n'est pas ventilé. L'ADR se déduit (CA / nuitées), il n'est pas stocké.
  segment text not null default 'total',
  rooms_sold integer not null,
  room_revenue numeric(14,2) not null,
  constraint hotel_budget_version_lines_unique unique (budget_version_id, month, segment),
  constraint hotel_budget_version_lines_version_fk foreign key (budget_version_id, hotel_id, organization_id)
    references public.hotel_budget_versions(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_budget_version_lines_values_check check (
    extract(day from month) = 1 and rooms_sold >= 0 and room_revenue >= 0 and (rooms_sold > 0 or room_revenue = 0)
    -- Pas de début interprétable comme formule par un tableur, pas de caractère de contrôle.
    and char_length(btrim(segment)) between 1 and 40 and left(segment, 1) !~ '[-=+@''[:space:]]' and segment !~ '[[:cntrl:]]')
);
create index if not exists hotel_budget_version_lines_hotel_idx on public.hotel_budget_version_lines (hotel_id, month);
create index if not exists hotel_budget_version_lines_org_idx on public.hotel_budget_version_lines (organization_id);

create table if not exists public.hotel_budget_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  budget_version_id uuid not null,
  action text not null,
  before_state jsonb,
  after_state jsonb not null,
  reason_text text,
  actor_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint hotel_budget_events_version_fk foreign key (budget_version_id, hotel_id, organization_id)
    references public.hotel_budget_versions(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_budget_events_action_check check (action in ('created','updated','approved','discarded')),
  constraint hotel_budget_events_reason_check check (reason_text is null or char_length(reason_text) <= 500)
);
create index if not exists hotel_budget_events_version_idx on public.hotel_budget_events (budget_version_id, created_at desc);
create index if not exists hotel_budget_events_hotel_idx on public.hotel_budget_events (hotel_id);
create index if not exists hotel_budget_events_org_idx on public.hotel_budget_events (organization_id);
create index if not exists hotel_budget_events_actor_idx on public.hotel_budget_events (actor_user_id);

-- Verrou : une version approuvée ou écartée ne change plus, quel que soit le chemin d'écriture.
create or replace function flowtym_private.lock_budget_version() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if old.status <> 'draft' then
    raise exception 'Version verrouillée : créez une reprévision pour la modifier.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists hotel_budget_versions_lock on public.hotel_budget_versions;
create trigger hotel_budget_versions_lock before update on public.hotel_budget_versions
  for each row execute function flowtym_private.lock_budget_version();
create or replace function flowtym_private.lock_budget_lines() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_budget_versions; m date;
begin
  select * into v from public.hotel_budget_versions
   where id = case when tg_op = 'DELETE' then old.budget_version_id else new.budget_version_id end;
  -- Version absente : suppression en cascade de l'hôtel, rien à protéger.
  if found and v.status <> 'draft' then
    raise exception 'Version verrouillée : créez une reprévision pour la modifier.' using errcode = '22023';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if extract(year from new.month) <> v.budget_year then
    raise exception 'Un mois est hors de l''exercice.' using errcode = '22023';
  end if;
  if (new.segment = 'total') = v.by_segment then
    raise exception 'Budget global et budget par segment ne se mélangent pas.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists hotel_budget_version_lines_lock on public.hotel_budget_version_lines;
create trigger hotel_budget_version_lines_lock before insert or update or delete on public.hotel_budget_version_lines
  for each row execute function flowtym_private.lock_budget_lines();

do $$
declare t text;
begin
  foreach t in array array['hotel_budget_versions','hotel_budget_version_lines','hotel_budget_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id)%s)', t || '_insert', t,
      case t when 'hotel_budget_events' then ' and actor_user_id = (select auth.uid())' when 'hotel_budget_versions' then ' and status = ''draft''' else '' end);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
drop policy if exists hotel_budget_versions_update on public.hotel_budget_versions;
create policy hotel_budget_versions_update on public.hotel_budget_versions for update to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
grant update on public.hotel_budget_versions to authenticated;
drop policy if exists hotel_budget_version_lines_delete on public.hotel_budget_version_lines;
create policy hotel_budget_version_lines_delete on public.hotel_budget_version_lines for delete to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id));
grant delete on public.hotel_budget_version_lines to authenticated;

-- Création (p_id nul : numéro 0 si l'exercice n'a pas de budget, sinon reprévision suivante) ou modification.
create or replace function public.save_budget_version(p_hotel_id uuid, p_id uuid, p_expected_version integer, p_year integer, p_label text,
  p_by_segment boolean, p_assumptions jsonb, p_lines jsonb, p_reason text default null)
returns public.hotel_budget_versions
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  v_before public.hotel_budget_versions;
  v_after public.hotel_budget_versions;
  v_lines_before jsonb;
  v_number integer;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 400 then
    raise exception 'Lignes de budget invalides.' using errcode = '22023';
  end if;
  if p_id is null then
    -- Sérialise les créations concurrentes du même exercice.
    perform pg_advisory_xact_lock(hashtextextended('budget:' || p_hotel_id::text || ':' || p_year::text, 0));
    if exists (select 1 from public.hotel_budget_versions where hotel_id = p_hotel_id and budget_year = p_year and status = 'draft') then
      raise exception 'Un brouillon existe déjà pour cet exercice : approuvez-le ou écartez-le.' using errcode = '22023';
    end if;
    select coalesce(max(version_number) + 1, 0) into v_number from public.hotel_budget_versions
     where hotel_id = p_hotel_id and budget_year = p_year and status <> 'discarded';
    insert into public.hotel_budget_versions(organization_id, hotel_id, budget_year, version_number, label, by_segment, assumptions, currency, created_by)
    values (v_org, p_hotel_id, p_year, v_number,
      coalesce(nullif(btrim(p_label), ''), case when v_number = 0 then 'Budget initial' else 'Reprévision ' || v_number end),
      coalesce(p_by_segment, false), coalesce(p_assumptions, '{}'::jsonb), coalesce((select h.currency from public.hotels h where h.id = p_hotel_id), 'EUR'), v_uid)
    returning * into v_after;
  else
    select * into v_before from public.hotel_budget_versions where id = p_id and hotel_id = p_hotel_id for update;
    if not found then raise exception 'Version introuvable.' using errcode = '22023'; end if;
    if p_expected_version is null or v_before.version <> p_expected_version then raise exception 'VERSION_CONFLICT'; end if;
    select jsonb_agg(to_jsonb(l) order by l.month, l.segment) into v_lines_before from public.hotel_budget_version_lines l where l.budget_version_id = p_id;
    delete from public.hotel_budget_version_lines where budget_version_id = p_id;
    update public.hotel_budget_versions set label = coalesce(nullif(btrim(p_label), ''), label), by_segment = coalesce(p_by_segment, by_segment),
      assumptions = coalesce(p_assumptions, assumptions), version = version + 1, updated_at = now()
    where id = p_id returning * into v_after;
  end if;
  insert into public.hotel_budget_version_lines(organization_id, hotel_id, budget_version_id, month, segment, rooms_sold, room_revenue)
  select v_org, p_hotel_id, v_after.id, x.month, coalesce(x.segment, 'total'), x.rooms_sold, x.room_revenue
  from jsonb_to_recordset(p_lines) as x(month date, segment text, rooms_sold integer, room_revenue numeric);
  insert into public.hotel_budget_events(organization_id, hotel_id, budget_version_id, action, before_state, after_state, reason_text, actor_user_id)
  values (v_org, p_hotel_id, v_after.id, case when p_id is null then 'created' else 'updated' end,
    case when p_id is null then null else to_jsonb(v_before) || jsonb_build_object('lines', v_lines_before) end,
    to_jsonb(v_after) || jsonb_build_object('lines', p_lines), left(p_reason, 500), v_uid);
  return v_after;
end $$;

create or replace function public.close_budget_version(p_hotel_id uuid, p_id uuid, p_expected_version integer, p_status text, p_reason text default null)
returns public.hotel_budget_versions
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  v_before public.hotel_budget_versions;
  v_after public.hotel_budget_versions;
  v_rooms integer;
  v_months integer;
begin
  if p_status is null or p_status not in ('approved','discarded') then raise exception 'Statut inconnu.' using errcode = '22023'; end if;
  select * into v_before from public.hotel_budget_versions where id = p_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'Version introuvable.' using errcode = '22023'; end if;
  if p_expected_version is null or v_before.version <> p_expected_version then raise exception 'VERSION_CONFLICT'; end if;
  if v_before.status <> 'draft' then raise exception 'Version verrouillée : créez une reprévision pour la modifier.' using errcode = '22023'; end if;
  select room_count into v_rooms from public.hotels where id = p_hotel_id;
  if p_status = 'approved' then
    select count(distinct month) into v_months from public.hotel_budget_version_lines where budget_version_id = p_id;
    if v_months <> 12 then raise exception 'Les 12 mois doivent être renseignés avant l''approbation (% sur 12).', v_months using errcode = '22023'; end if;
    if exists (select 1 from public.hotel_budget_version_lines l where l.budget_version_id = p_id group by l.month
       having v_rooms is not null and sum(l.rooms_sold) > v_rooms * extract(day from (l.month + interval '1 month' - interval '1 day'))) then
      raise exception 'Un mois dépasse la capacité de l''hôtel.' using errcode = '22023';
    end if;
  end if;
  update public.hotel_budget_versions set status = p_status, version = version + 1, updated_at = now(),
    approved_by = case when p_status = 'approved' then v_uid end, approved_at = case when p_status = 'approved' then now() end
  where id = p_id returning * into v_after;
  -- Le budget initial approuvé devient l'objectif mensuel de l'hôtel (Flowboard, compareWithBudget).
  if p_status = 'approved' and v_after.version_number = 0 then
    insert into public.hotel_budget_targets(organization_id, hotel_id, granularity, period_start, rooms_sold_target, occupancy_target_pct,
      adr_target, room_revenue_target, currency, source_system, created_by)
    select v_org, p_hotel_id, 'month', l.month, sum(l.rooms_sold)::integer,
      case when v_rooms > 0 then round(100.0 * sum(l.rooms_sold) / (v_rooms * extract(day from (l.month + interval '1 month' - interval '1 day'))), 2) end,
      nullif(round(sum(l.room_revenue) / nullif(sum(l.rooms_sold), 0), 2), 0), sum(l.room_revenue), v_after.currency, 'flowtym_budget', v_uid
    from public.hotel_budget_version_lines l where l.budget_version_id = p_id group by l.month;
  end if;
  insert into public.hotel_budget_events(organization_id, hotel_id, budget_version_id, action, before_state, after_state, reason_text, actor_user_id)
  values (v_org, p_hotel_id, p_id, p_status, to_jsonb(v_before), to_jsonb(v_after), left(p_reason, 500), v_uid);
  return v_after;
end $$;

-- ---------------------------------------------------------------------------
-- Taux de change saisis (portefeuille multi-devises)
-- ---------------------------------------------------------------------------
create table if not exists public.organization_fx_rates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  base_currency char(3) not null,
  quote_currency char(3) not null,
  -- 1 unité de base_currency = rate unités de quote_currency.
  rate numeric(18,8) not null,
  rate_date date not null,
  source text not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint organization_fx_rates_values_check check (
    base_currency ~ '^[A-Z]{3}$' and quote_currency ~ '^[A-Z]{3}$' and base_currency <> quote_currency
    and rate > 0 and char_length(btrim(source)) between 2 and 120)
);
create index if not exists organization_fx_rates_latest_idx on public.organization_fx_rates (organization_id, base_currency, quote_currency, rate_date desc, created_at desc);
create index if not exists organization_fx_rates_created_by_idx on public.organization_fx_rates (created_by);
alter table public.organization_fx_rates enable row level security;
drop policy if exists organization_fx_rates_select on public.organization_fx_rates;
create policy organization_fx_rates_select on public.organization_fx_rates for select to authenticated using (
  exists (select 1 from public.users u where u.id = (select auth.uid()) and u.role <> 'integration'
    and (u.role = 'super_admin' or u.organization_id = organization_fx_rates.organization_id)));
drop policy if exists organization_fx_rates_insert on public.organization_fx_rates;
create policy organization_fx_rates_insert on public.organization_fx_rates for insert to authenticated with check (
  created_by = (select auth.uid()) and exists (select 1 from public.users u where u.id = (select auth.uid())
    and (u.role = 'super_admin' or (u.role in ('admin','revenue_manager') and u.organization_id = organization_fx_rates.organization_id))));
-- Ajout seul : une correction est un nouveau taux, l'ancien reste tracé.
revoke all on public.organization_fx_rates from anon, authenticated;
grant select, insert on public.organization_fx_rates to authenticated;
grant all on public.organization_fx_rates to service_role;

revoke all on function flowtym_private.lock_budget_version(), flowtym_private.lock_budget_lines() from public, anon;
grant execute on function flowtym_private.lock_budget_version(), flowtym_private.lock_budget_lines() to authenticated;
revoke all on function public.save_budget_version(uuid, uuid, integer, integer, text, boolean, jsonb, jsonb, text),
  public.close_budget_version(uuid, uuid, integer, text, text) from public, anon;
grant execute on function public.save_budget_version(uuid, uuid, integer, integer, text, boolean, jsonb, jsonb, text),
  public.close_budget_version(uuid, uuid, integer, text, text) to authenticated;
commit;
