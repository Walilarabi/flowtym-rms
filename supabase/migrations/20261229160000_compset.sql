-- Rate shopper (2026-12-29) : groupes de concurrents, correspondance des catégories, relevés de
-- l'hôtel par canal (parité) et journal. Additive. NON appliquée à la base réelle.
-- Les relevés concurrents restent dans hotel_competitor_rate_observations et
-- lighthouse_rate_observations : aucune table parallèle. Rien n'est collecté automatiquement.
-- Retour arrière : supprimer les trois fonctions puis les cinq tables ci-dessous.
begin;

create table public.hotel_compset_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('primary','secondary','custom')),
  description text check (char_length(description) <= 300),
  is_active boolean not null default true,
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_compset_groups_scope_unique unique (id, hotel_id, organization_id)
);
create unique index hotel_compset_groups_name_uidx on public.hotel_compset_groups (hotel_id, lower(btrim(name)));
-- Un seul compset principal actif : c'est la référence par défaut des écrans.
create unique index hotel_compset_groups_primary_uidx on public.hotel_compset_groups (hotel_id) where kind = 'primary' and is_active;
create index hotel_compset_groups_scope_idx on public.hotel_compset_groups (hotel_id, organization_id);
create index hotel_compset_groups_created_by_idx on public.hotel_compset_groups (created_by);
create index hotel_compset_groups_updated_by_idx on public.hotel_compset_groups (updated_by);

create table public.hotel_compset_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  group_id uuid not null,
  competitor_id uuid not null,
  weight numeric(6,2) not null default 1 check (weight > 0 and weight <= 100),
  active_from date,
  active_to date,
  created_at timestamptz not null default now(),
  constraint hotel_compset_members_dates_check check (active_from is null or active_to is null or active_from <= active_to),
  constraint hotel_compset_members_unique unique (group_id, competitor_id),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  foreign key (group_id, hotel_id, organization_id) references public.hotel_compset_groups(id, hotel_id, organization_id) on delete cascade,
  foreign key (competitor_id, hotel_id, organization_id) references public.competitor_hotels(id, hotel_id, organization_id) on delete cascade
);
create index hotel_compset_members_scope_idx on public.hotel_compset_members (hotel_id, organization_id);
create index hotel_compset_members_competitor_idx on public.hotel_compset_members (competitor_id);

-- Libellé de chambre vu chez le concurrent -> catégorie de l'hôtel, avec un jugement humain.
create table public.hotel_competitor_category_mappings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  competitor_id uuid not null,
  competitor_label text not null check (char_length(btrim(competitor_label)) between 1 and 200),
  room_type_id uuid,
  quality text not null check (quality in ('comparable','approximate','not_comparable')),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint hotel_competitor_category_mappings_target check (quality = 'not_comparable' or room_type_id is not null),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  foreign key (competitor_id, hotel_id, organization_id) references public.competitor_hotels(id, hotel_id, organization_id) on delete cascade,
  foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade
);
create unique index hotel_competitor_category_mappings_uidx on public.hotel_competitor_category_mappings (competitor_id, lower(btrim(competitor_label)));
create index hotel_competitor_category_mappings_scope_idx on public.hotel_competitor_category_mappings (hotel_id, organization_id);
create index hotel_competitor_category_mappings_room_idx on public.hotel_competitor_category_mappings (room_type_id);
create index hotel_competitor_category_mappings_user_idx on public.hotel_competitor_category_mappings (updated_by);

-- Tarifs de l'hôtel lui-même, relevés par canal (contrôle de parité). En ajout seul.
create table public.hotel_own_channel_rate_observations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  stay_date date not null,
  channel text not null check (char_length(btrim(channel)) between 1 and 80),
  is_direct boolean not null,
  observed_at timestamptz not null,
  availability_status text not null check (availability_status in ('available','sold_out','closed')),
  rate_amount numeric(12,2),
  currency char(3) not null,
  los_nights integer not null check (los_nights between 1 and 60),
  guests_count integer not null check (guests_count between 1 and 20),
  conditions text check (char_length(conditions) <= 200),
  source_system text not null default 'manual' check (source_system ~ '^[a-z0-9_]{2,40}$'),
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint hotel_own_channel_rate_amount_check check ((availability_status = 'available') = (rate_amount is not null) and (rate_amount is null or rate_amount between 0.01 and 99999.99)),
  constraint hotel_own_channel_rate_time_check check (observed_at <= created_at + interval '5 minutes'),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create unique index hotel_own_channel_rate_uidx on public.hotel_own_channel_rate_observations (hotel_id, stay_date, lower(btrim(channel)), los_nights, guests_count, observed_at);
create index hotel_own_channel_rate_scope_idx on public.hotel_own_channel_rate_observations (hotel_id, organization_id);
create index hotel_own_channel_rate_user_idx on public.hotel_own_channel_rate_observations (created_by);

create table public.hotel_compset_audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  actor_user_id uuid not null references public.users(id) on delete restrict,
  action text not null check (action in ('group_created','group_updated','competitor_created','mappings_updated')),
  entity_id uuid not null,
  before_state jsonb,
  after_state jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_compset_audit_logs_hotel_idx on public.hotel_compset_audit_logs (hotel_id, organization_id, created_at desc);
create index hotel_compset_audit_logs_actor_idx on public.hotel_compset_audit_logs (actor_user_id);

do $$
declare t text;
begin
  foreach t in array array['hotel_compset_groups','hotel_compset_members','hotel_competitor_category_mappings','hotel_own_channel_rate_observations','hotel_compset_audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
  end loop;
  foreach t in array array['hotel_compset_groups','hotel_compset_members','hotel_competitor_category_mappings'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
  end loop;
end $$;
grant update on public.hotel_compset_groups to authenticated;
create policy hotel_compset_groups_update on public.hotel_compset_groups for update to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
grant delete on public.hotel_compset_members, public.hotel_competitor_category_mappings to authenticated;
create policy hotel_compset_members_delete on public.hotel_compset_members for delete to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_competitor_category_mappings_delete on public.hotel_competitor_category_mappings for delete to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_own_channel_rate_observations_insert on public.hotel_own_channel_rate_observations for insert to authenticated
  with check (created_by = (select auth.uid()) and flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_compset_audit_logs_insert on public.hotel_compset_audit_logs for insert to authenticated
  with check (actor_user_id = (select auth.uid()) and flowtym_private.can_manage_hotel(hotel_id, organization_id));

-- Groupe et membres enregistrés ensemble, avec contrôle de version et journal.
create function public.save_compset_group(
  p_hotel_id uuid, p_group_id uuid, p_name text, p_kind text, p_description text, p_is_active boolean, p_expected_version integer, p_members jsonb
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_before jsonb; v_group public.hotel_compset_groups; v_after jsonb;
begin
  if jsonb_typeof(p_members) is distinct from 'array' or jsonb_array_length(p_members) > 60 then
    raise exception 'La liste des concurrents est invalide (60 au plus)' using errcode = '22023';
  end if;
  if p_is_active and jsonb_array_length(p_members) = 0 then
    raise exception 'Un groupe actif doit contenir au moins un concurrent' using errcode = '22023';
  end if;
  if p_group_id is null then
    insert into public.hotel_compset_groups(organization_id, hotel_id, name, kind, description, is_active, created_by, updated_by)
    values (v_org, p_hotel_id, btrim(p_name), p_kind, nullif(btrim(p_description), ''), p_is_active, (select auth.uid()), (select auth.uid()))
    returning * into v_group;
  else
    select * into v_group from public.hotel_compset_groups where id = p_group_id and hotel_id = p_hotel_id for update;
    if not found then raise exception 'Groupe introuvable' using errcode = '22023'; end if;
    if v_group.version is distinct from p_expected_version then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
    select to_jsonb(v_group) || jsonb_build_object('members', coalesce(jsonb_agg(jsonb_build_object('competitorId', m.competitor_id, 'weight', m.weight, 'activeFrom', m.active_from, 'activeTo', m.active_to)), '[]'::jsonb))
      into v_before from public.hotel_compset_members m where m.group_id = p_group_id;
    update public.hotel_compset_groups set name = btrim(p_name), kind = p_kind, description = nullif(btrim(p_description), ''), is_active = p_is_active,
      version = version + 1, updated_by = (select auth.uid()), updated_at = now()
    where id = p_group_id returning * into v_group;
    delete from public.hotel_compset_members where group_id = p_group_id;
  end if;
  insert into public.hotel_compset_members(organization_id, hotel_id, group_id, competitor_id, weight, active_from, active_to)
  select v_org, p_hotel_id, v_group.id, x."competitorId", coalesce(x.weight, 1), x."activeFrom", x."activeTo"
  from jsonb_to_recordset(p_members) as x("competitorId" uuid, weight numeric, "activeFrom" date, "activeTo" date);
  v_after := to_jsonb(v_group) || jsonb_build_object('members', p_members);
  insert into public.hotel_compset_audit_logs(organization_id, hotel_id, actor_user_id, action, entity_id, before_state, after_state)
  values (v_org, p_hotel_id, (select auth.uid()), case when p_group_id is null then 'group_created' else 'group_updated' end, v_group.id, v_before, v_after);
  return jsonb_build_object('id', v_group.id, 'version', v_group.version);
end $$;

create function public.create_compset_competitor(p_hotel_id uuid, p_name text, p_stars integer, p_room_count integer, p_distance_meters integer)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_row public.competitor_hotels;
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 200 then raise exception 'Nom du concurrent obligatoire' using errcode = '22023'; end if;
  -- Le nom sert au rapprochement des relevés importés, sans tenir compte de la casse.
  if exists (select 1 from public.competitor_hotels where hotel_id = p_hotel_id and lower(competitor_name) = lower(btrim(p_name))) then
    raise exception 'Ce concurrent existe déjà' using errcode = '23505';
  end if;
  insert into public.competitor_hotels(organization_id, hotel_id, competitor_name, stars, room_count, distance_meters)
  values (v_org, p_hotel_id, btrim(p_name), p_stars, p_room_count, p_distance_meters) returning * into v_row;
  insert into public.hotel_compset_audit_logs(organization_id, hotel_id, actor_user_id, action, entity_id, after_state)
  values (v_org, p_hotel_id, (select auth.uid()), 'competitor_created', v_row.id, to_jsonb(v_row));
  return jsonb_build_object('id', v_row.id);
end $$;

-- Remplace les correspondances d'UN concurrent. p_expected : état lu par l'écran (contrôle de concurrence).
create function public.save_competitor_category_mappings(p_hotel_id uuid, p_competitor_id uuid, p_mappings jsonb, p_expected_updated_at timestamptz)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_before jsonb; v_last timestamptz; v_count integer;
begin
  perform 1 from public.competitor_hotels where id = p_competitor_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'Concurrent introuvable' using errcode = '22023'; end if;
  if jsonb_typeof(p_mappings) is distinct from 'array' or jsonb_array_length(p_mappings) > 200 then
    raise exception 'Liste de correspondances invalide (200 au plus)' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb), max(m.updated_at) into v_before, v_last
    from public.hotel_competitor_category_mappings m where m.competitor_id = p_competitor_id;
  if v_last is distinct from p_expected_updated_at then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  delete from public.hotel_competitor_category_mappings where competitor_id = p_competitor_id;
  insert into public.hotel_competitor_category_mappings(organization_id, hotel_id, competitor_id, competitor_label, room_type_id, quality, updated_by)
  select v_org, p_hotel_id, p_competitor_id, btrim(x.label), case when x.quality = 'not_comparable' then null else x."roomTypeId" end, x.quality, (select auth.uid())
  from jsonb_to_recordset(p_mappings) as x(label text, "roomTypeId" uuid, quality text);
  get diagnostics v_count = row_count;
  insert into public.hotel_compset_audit_logs(organization_id, hotel_id, actor_user_id, action, entity_id, before_state, after_state)
  values (v_org, p_hotel_id, (select auth.uid()), 'mappings_updated', p_competitor_id, v_before, p_mappings);
  return jsonb_build_object('saved', v_count);
end $$;

revoke all on function public.save_compset_group(uuid, uuid, text, text, text, boolean, integer, jsonb),
  public.create_compset_competitor(uuid, text, integer, integer, integer),
  public.save_competitor_category_mappings(uuid, uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.save_compset_group(uuid, uuid, text, text, text, boolean, integer, jsonb),
  public.create_compset_competitor(uuid, text, integer, integer, integer),
  public.save_competitor_category_mappings(uuid, uuid, jsonb, timestamptz) to authenticated;
commit;
