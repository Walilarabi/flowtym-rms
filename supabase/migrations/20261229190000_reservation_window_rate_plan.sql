-- Ajoute le libellé du plan tarifaire à la fenêtre de réservations lue par le moteur.
-- Il distingue tarifs remboursables et non remboursables, nécessaires au carnet attendu v2 et
-- au filtre des profils non fiables (docs/EXPECTED_ON_THE_BOOKS.md §7).
-- Même signature et mêmes droits que 20261212090000 ; aucune donnée ni table modifiée.
-- Sans cette migration, le code fonctionne avec des conditions « inconnues » (canal × durée).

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
      e.room_type_id, e.room_revenue, e.revenue_basis, e.currency, e.channel, e.segment, e.rate_plan_label, e.observed_at, e.created_at,
      (e.external_reservation_id, e.channel_reference, e.status, e.booked_at, e.source_updated_at, e.cancelled_at,
       e.arrival_date, e.departure_date, e.rooms_count, e.room_type_id, e.room_revenue, e.revenue_basis,
       e.currency, e.channel, e.segment, e.rate_plan_label)
        is distinct from
      lag((e.external_reservation_id, e.channel_reference, e.status, e.booked_at, e.source_updated_at, e.cancelled_at,
           e.arrival_date, e.departure_date, e.rooms_count, e.room_type_id, e.room_revenue, e.revenue_basis,
           e.currency, e.channel, e.segment, e.rate_plan_label)) over w as changed,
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
