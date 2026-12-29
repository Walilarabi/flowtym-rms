-- Tri du carnet (2026-12-29). NON appliquée à la base réelle.
--  1. Réglages par hôtel : quelles réservations ne comptent pas dans la demande.
--  2. Décisions manuelles « écarter / compter / automatique » : journal en ajout seul, la plus
--     récente fait foi. Rien n'est modifié ni supprimé dans les réservations importées.
--  3. Fenêtre du moteur : ajoute le type de chambre du PMS (lignes fictives).
-- Retour arrière : supprimer les deux tables et les deux fonctions, puis rejouer 20261229190000.
-- Sans cette migration, le code fonctionne sans aucun tri (docs/BOOKING_SCREENING.md).
begin;

create table public.hotel_booking_screening_settings (
  hotel_id uuid primary key,
  organization_id uuid not null,
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and length(settings::text) <= 20000),
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_booking_screening_settings_org_idx on public.hotel_booking_screening_settings (organization_id);
create index hotel_booking_screening_settings_user_idx on public.hotel_booking_screening_settings (updated_by);

create table public.hotel_booking_screening_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  source_system text not null check (char_length(source_system) between 1 and 120),
  external_reservation_id text not null check (char_length(external_reservation_id) between 1 and 200),
  decision text not null check (decision in ('exclude','keep','auto')),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz not null default clock_timestamp(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_booking_screening_decisions_hotel_idx on public.hotel_booking_screening_decisions (hotel_id, organization_id, decided_at);
create index hotel_booking_screening_decisions_user_idx on public.hotel_booking_screening_decisions (decided_by);

create or replace function flowtym_private.stamp_booking_screening_decision() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  -- L'auteur et la date viennent de la session, jamais de l'appelant.
  new.decided_by := (select auth.uid()); new.decided_at := clock_timestamp();
  return new;
end $$;
revoke all on function flowtym_private.stamp_booking_screening_decision() from public, anon;
create trigger hotel_booking_screening_decisions_stamp before insert on public.hotel_booking_screening_decisions
  for each row execute function flowtym_private.stamp_booking_screening_decision();

create or replace function public.save_booking_screening_settings(p_hotel_id uuid, p_settings jsonb, p_version integer)
returns public.hotel_booking_screening_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_old public.hotel_booking_screening_settings; v_new public.hotel_booking_screening_settings;
begin
  perform pg_advisory_xact_lock(hashtextextended('booking_screening:' || p_hotel_id::text, 0));
  select * into v_old from public.hotel_booking_screening_settings where hotel_id = p_hotel_id for update;
  if coalesce(v_old.version, 0) <> coalesce(p_version, 0) then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  insert into public.hotel_booking_screening_settings(hotel_id, organization_id, settings, updated_by)
  values (p_hotel_id, v_org, p_settings, (select auth.uid()))
  on conflict (hotel_id) do update set settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now(),
    version = hotel_booking_screening_settings.version + 1
  returning * into v_new;
  insert into public.hotel_settings_audit_logs(organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state)
  values (v_org, p_hotel_id, (select auth.uid()), case when v_old.hotel_id is null then 'create' else 'update' end, 'hotel_booking_screening_settings', p_hotel_id, to_jsonb(v_old), to_jsonb(v_new));
  return v_new;
end $$;

create or replace function public.decide_booking_screening(p_hotel_id uuid, p_decisions jsonb) returns integer
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_n integer; v_missing text;
begin
  if jsonb_typeof(p_decisions) is distinct from 'array' or jsonb_array_length(p_decisions) not between 1 and 200 then
    raise exception 'De 1 à 200 décisions par envoi' using errcode = '22023';
  end if;
  select x->>'external_reservation_id' into v_missing from jsonb_array_elements(p_decisions) x
  where not exists (select 1 from public.hotel_reservation_events e where e.hotel_id = p_hotel_id
    and e.source_system = x->>'source_system' and e.external_reservation_id = x->>'external_reservation_id') limit 1;
  if found then raise exception 'Réservation inconnue pour cet hôtel : %', left(coalesce(v_missing, '?'), 60) using errcode = '22023'; end if;
  insert into public.hotel_booking_screening_decisions(organization_id, hotel_id, source_system, external_reservation_id, decision, reason)
  select v_org, p_hotel_id, x->>'source_system', x->>'external_reservation_id', x->>'decision', btrim(x->>'reason') from jsonb_array_elements(p_decisions) x;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

do $$
declare t text;
begin
  foreach t in array array['hotel_booking_screening_settings','hotel_booking_screening_decisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
  end loop;
end $$;
grant update on public.hotel_booking_screening_settings to authenticated;
create policy hotel_booking_screening_settings_update on public.hotel_booking_screening_settings for update to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
revoke all on function public.save_booking_screening_settings(uuid, jsonb, integer), public.decide_booking_screening(uuid, jsonb) from public, anon;
grant execute on function public.save_booking_screening_settings(uuid, jsonb, integer), public.decide_booking_screening(uuid, jsonb) to authenticated;

create or replace function public.reservation_events_engine_window(
  p_hotel_id uuid,
  p_start date,
  p_end date,
  p_as_of timestamptz,
  p_since timestamptz default null
) returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with keys as (
    select distinct e.source_system, e.reservation_key
    from public.hotel_reservation_events e
    where e.hotel_id = p_hotel_id
      and e.observed_at <= p_as_of
      and e.arrival_date <= p_end
      and e.departure_date > p_start
  ),
  obs as (
    -- Une seule fenêtre (un seul tri) : changement par rapport à l'observation précédente de
    -- la même réservation, et observation suivante pour repérer l'état juste avant p_since.
    select e.source_system, e.reservation_key, e.external_reservation_id, e.channel_reference, e.status,
      e.booked_at, e.source_updated_at, e.cancelled_at, e.arrival_date, e.departure_date, e.rooms_count,
      e.room_type_id, e.room_revenue, e.revenue_basis, e.currency, e.channel, e.segment, e.rate_plan_label, e.room_type_label, e.observed_at, e.created_at,
      (e.external_reservation_id, e.channel_reference, e.status, e.booked_at, e.source_updated_at, e.cancelled_at,
       e.arrival_date, e.departure_date, e.rooms_count, e.room_type_id, e.room_revenue, e.revenue_basis,
       e.currency, e.channel, e.segment, e.rate_plan_label, e.room_type_label)
        is distinct from
      lag((e.external_reservation_id, e.channel_reference, e.status, e.booked_at, e.source_updated_at, e.cancelled_at,
           e.arrival_date, e.departure_date, e.rooms_count, e.room_type_id, e.room_revenue, e.revenue_basis,
           e.currency, e.channel, e.segment, e.rate_plan_label, e.room_type_label)) over w as changed,
      lead(e.observed_at) over w as next_observed_at
    from public.hotel_reservation_events e
    join keys k on k.source_system = e.source_system and k.reservation_key = e.reservation_key
    where e.hotel_id = p_hotel_id and e.observed_at <= p_as_of
    window w as (partition by e.source_system, e.reservation_key order by e.observed_at)
  ),
  baseline as (
    select * from obs
    where p_since is not null and observed_at < p_since
      and (next_observed_at is null or next_observed_at >= p_since)
  ),
  changes as (
    select * from obs
    where (p_since is null or observed_at >= p_since) and changed
  ),
  exports as (
    select e.source_system, e.observed_at, min(e.arrival_date) as coverage_start,
      max(e.departure_date) as coverage_end, count(*) as rows
    from public.hotel_reservation_events e
    where e.hotel_id = p_hotel_id and e.observed_at <= p_as_of
      and (p_since is null or e.observed_at >= p_since)
    group by e.source_system, e.observed_at
  ),
  source_stats as (
    select source_system, count(*) as exports, max(observed_at) as last_observed_at
    from (select distinct source_system, observed_at from obs) d
    group by source_system
  )
  select jsonb_build_object(
    'baseline', coalesce((select jsonb_agg(to_jsonb(b) - 'changed' - 'next_observed_at') from baseline b), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(to_jsonb(c) - 'changed' - 'next_observed_at') from changes c), '[]'::jsonb),
    'exports', coalesce((select jsonb_agg(to_jsonb(x) order by x.source_system, x.observed_at) from exports x), '[]'::jsonb),
    'source_stats', coalesce((select jsonb_agg(to_jsonb(s) order by s.source_system) from source_stats s), '[]'::jsonb),
    'counts', jsonb_build_object(
      'keys', (select count(*) from keys),
      'observations_scanned', (select count(*) from obs),
      'baseline', (select count(*) from baseline),
      'changes', (select count(*) from changes),
      'exports', (select count(*) from exports)
    )
  );
$$;

comment on function public.reservation_events_engine_window(uuid, date, date, timestamptz, timestamptz) is
  'Fenêtre compacte (état avant p_since + changements + couverture des exports) des réservations importées qui touchent une période. Valeur jsonb unique : pas de plafond de lignes PostgREST. Voir docs/IMPORTED_DATA_IN_ENGINE.md.';

revoke all on function public.reservation_events_engine_window(uuid, date, date, timestamptz, timestamptz) from public, anon;
grant execute on function public.reservation_events_engine_window(uuid, date, date, timestamptz, timestamptz) to authenticated, service_role;

commit;
