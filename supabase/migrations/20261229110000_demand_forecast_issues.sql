-- Prévision de demande 1 à 365 jours : prévisions émises et versions de modèle. NON appliquée à la base réelle.
--
-- Pourquoi de nouvelles tables plutôt que revenue_forecast_runs / daily_demand_forecasts :
--   * la route historique forecasts/baseline MODIFIE ses runs (running -> completed) ; une preuve de
--     prévision émise doit être en ajout seul ;
--   * les écrans historiques lisent toutes les lignes de daily_demand_forecasts d'une période : 366 nuits
--     par jour et par hôtel les auraient fait passer au-dessus de leur plafond de lecture ;
--   * chambres, capacité, carnet et recette à l'émission n'y ont pas de colonne.
-- Les backtests réutilisent hotel_backtest_evaluations, passée ici en ajout seul (aucune route ne la modifie).
-- Retour arrière : drop des trois tables et de la fonction, puis
--   grant update, delete on public.hotel_backtest_evaluations to authenticated.
begin;

create table if not exists public.demand_model_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  model_name text not null,
  model_version text not null,
  catalogue jsonb not null default '[]'::jsonb,
  parameters jsonb not null default '{}'::jsonb,
  first_used_at timestamptz not null default now(),
  created_by uuid not null references public.users(id) on delete restrict,
  constraint demand_model_versions_hotel_org_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint demand_model_versions_unique unique (hotel_id, model_name, model_version)
);
comment on table public.demand_model_versions is 'Registre en ajout seul : première utilisation de chaque version du modèle de demande par hôtel.';
create index if not exists demand_model_versions_org_idx on public.demand_model_versions (organization_id);
create index if not exists demand_model_versions_created_by_idx on public.demand_model_versions (created_by);

create table if not exists public.demand_forecast_issues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  origin_date date not null,
  model_version text not null,
  issued_at timestamptz not null default now(),
  horizon_start date not null,
  horizon_end date not null,
  history_nights integer not null check (history_nights >= 0),
  history_through date,
  reservations_source text,
  reservations_as_of timestamptz,
  parameters jsonb not null default '{}'::jsonb,
  created_by uuid not null references public.users(id) on delete restrict,
  constraint demand_forecast_issues_hotel_org_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint demand_forecast_issues_scope_unique unique (id, hotel_id, organization_id),
  -- Une seule prévision par jour civil de l'hôtel et par version : la première fait foi.
  constraint demand_forecast_issues_day_unique unique (hotel_id, origin_date, model_version),
  constraint demand_forecast_issues_horizon_check check (horizon_start >= origin_date and horizon_end between horizon_start and origin_date + 366)
);
comment on table public.demand_forecast_issues is 'Prévisions de demande émises, conservées sans limite pour mesurer leur erreur réelle. Ajout seul.';
create index if not exists demand_forecast_issues_org_idx on public.demand_forecast_issues (organization_id);
create index if not exists demand_forecast_issues_created_by_idx on public.demand_forecast_issues (created_by);

create table if not exists public.demand_forecast_issue_nights (
  issue_id uuid not null,
  organization_id uuid not null,
  hotel_id uuid not null,
  stay_date date not null,
  lead_days integer not null check (lead_days between 0 and 366),
  capacity integer not null check (capacity >= 0),
  rooms_otb integer check (rooms_otb >= 0),
  expected_rooms_otb numeric(8,2) check (expected_rooms_otb >= 0),
  p10 numeric(8,2), p50 numeric(8,2), p90 numeric(8,2),
  unconstrained numeric(8,2),
  adr numeric(12,2), revenue numeric(14,2),
  model text, interval_basis text, reason text,
  constraint demand_forecast_issue_nights_pk primary key (issue_id, stay_date),
  constraint demand_forecast_issue_nights_issue_fk foreign key (issue_id, hotel_id, organization_id)
    references public.demand_forecast_issues(id, hotel_id, organization_id) on delete cascade,
  constraint demand_forecast_issue_nights_bounds_check check (
    (p50 is null or (p50 >= 0 and p50 <= capacity)) and (p10 is null or (p10 >= 0 and p10 <= p50)) and (p90 is null or (p90 >= p50 and p90 <= capacity))),
  -- Une nuit sans prévision porte toujours son motif.
  constraint demand_forecast_issue_nights_reason_check check ((p50 is null) = (reason is not null)),
  constraint demand_forecast_issue_nights_basis_check check (interval_basis is null or interval_basis in ('backtest','samples'))
);
create index if not exists demand_forecast_issue_nights_hotel_date_idx on public.demand_forecast_issue_nights (hotel_id, stay_date);
create index if not exists demand_forecast_issue_nights_issue_scope_idx on public.demand_forecast_issue_nights (issue_id, hotel_id, organization_id);

do $$
declare t text;
begin
  foreach t in array array['demand_model_versions','demand_forecast_issues','demand_forecast_issue_nights'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated, service_role', t);
  end loop;
end $$;
create policy demand_model_versions_insert on public.demand_model_versions for insert to authenticated
  with check (created_by = (select auth.uid()) and flowtym_private.can_manage_hotel(hotel_id, organization_id));
-- Ni antidatage, ni ajout de nuits après coup : une prévision émise est figée avec sa transaction.
create policy demand_forecast_issues_insert on public.demand_forecast_issues for insert to authenticated
  with check (created_by = (select auth.uid()) and issued_at = now() and flowtym_private.can_manage_hotel(hotel_id, organization_id)
    and origin_date = (select (now() at time zone h.timezone)::date from public.hotels h where h.id = hotel_id));
create policy demand_forecast_issue_nights_insert on public.demand_forecast_issue_nights for insert to authenticated
  with check (flowtym_private.can_manage_hotel(hotel_id, organization_id)
    and exists (select 1 from public.demand_forecast_issues i where i.id = issue_id and i.issued_at = now() and i.created_by = (select auth.uid())));

drop policy if exists flowtym_tenant_update on public.hotel_backtest_evaluations;
drop policy if exists flowtym_tenant_delete on public.hotel_backtest_evaluations;
revoke update, delete, truncate on public.hotel_backtest_evaluations from authenticated;

create or replace function public.issue_demand_forecast(p_hotel_id uuid, p_issue jsonb, p_nights jsonb)
returns table (issue_id uuid, created boolean)
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private
as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_id uuid; v_origin date := (p_issue->>'origin_date')::date; v_version text := p_issue->>'model_version';
begin
  if v_origin is null or coalesce(v_version, '') = '' or jsonb_typeof(p_nights) is distinct from 'array' or jsonb_array_length(p_nights) not between 1 and 367 then
    raise exception 'Prévision incomplète : date d''origine, version et nuits sont obligatoires' using errcode = '22023';
  end if;
  if v_origin <> (select (now() at time zone h.timezone)::date from public.hotels h where h.id = p_hotel_id) then
    raise exception 'Une prévision s''émet à la date du jour de l''hôtel' using errcode = '22023';
  end if;
  insert into public.demand_forecast_issues (organization_id, hotel_id, origin_date, model_version, horizon_start, horizon_end, history_nights,
    history_through, reservations_source, reservations_as_of, parameters, created_by)
  values (v_org, p_hotel_id, v_origin, v_version, (p_issue->>'horizon_start')::date, (p_issue->>'horizon_end')::date, coalesce((p_issue->>'history_nights')::integer, 0),
    (p_issue->>'history_through')::date, p_issue->>'reservations_source', (p_issue->>'reservations_as_of')::timestamptz, coalesce(p_issue->'parameters', '{}'::jsonb), (select auth.uid()))
  on conflict on constraint demand_forecast_issues_day_unique do nothing
  returning id into v_id;
  if v_id is null then
    return query select i.id, false from public.demand_forecast_issues i where i.hotel_id = p_hotel_id and i.origin_date = v_origin and i.model_version = v_version;
    return;
  end if;
  insert into public.demand_forecast_issue_nights (issue_id, organization_id, hotel_id, stay_date, lead_days, capacity, rooms_otb, expected_rooms_otb,
    p10, p50, p90, unconstrained, adr, revenue, model, interval_basis, reason)
  select v_id, v_org, p_hotel_id, n.stay_date, n.stay_date - v_origin, n.capacity, n.rooms_otb, n.expected_rooms_otb,
    n.p10, n.p50, n.p90, n.unconstrained, n.adr, n.revenue, n.model, n.interval_basis, n.reason
  from jsonb_to_recordset(p_nights) as n(stay_date date, capacity integer, rooms_otb integer, expected_rooms_otb numeric, p10 numeric, p50 numeric, p90 numeric,
    unconstrained numeric, adr numeric, revenue numeric, model text, interval_basis text, reason text);
  return query select v_id, true;
end $$;
revoke all on function public.issue_demand_forecast(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.issue_demand_forecast(uuid, jsonb, jsonb) to authenticated;

commit;
