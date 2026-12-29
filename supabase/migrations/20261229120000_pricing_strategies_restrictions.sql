-- Stratégies tarifaires, paramètres de rentabilité et restrictions de séjour (2026-12-29).
-- Migration ADDITIVE : aucune table existante n'est modifiée, aucune donnée n'est insérée,
-- rien n'est transmis à un PMS ou à un channel manager.
--  * une stratégie paramètre le moteur unique (pricingEngine.ts), elle ne le remplace pas ;
--  * une restriction acceptée est écrite dans hotel_rate_calendar_entries quand ce calendrier sait
--    la représenter ; sinon (canal, durée minimale « sur séjour ») elle reste dans sa propre table ;
--  * version et journal sont tenus par déclencheur : aucune écriture ne peut les contourner.
-- Retour arrière : drop des 5 tables et des fonctions ci-dessous (docs/PRICING_ENGINE.md).
begin;

-- ---------------------------------------------------------------------------
-- 1. Stratégies et affectations
-- ---------------------------------------------------------------------------
create table public.hotel_pricing_strategies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('revenue_max','revpar','net_revenue','occupancy','profit','prudent','balanced','dynamic','custom')),
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object' and pg_column_size(params) < 4096),
  is_archived boolean not null default false,
  change_reason text check (change_reason is null or char_length(change_reason) <= 500),
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null default auth.uid(),
  updated_by uuid references public.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, hotel_id, organization_id),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create unique index hotel_pricing_strategies_name_idx on public.hotel_pricing_strategies (hotel_id, lower(btrim(name))) where not is_archived;
create index hotel_pricing_strategies_hotel_org_idx on public.hotel_pricing_strategies (hotel_id, organization_id);
create index hotel_pricing_strategies_created_by_idx on public.hotel_pricing_strategies (created_by);
create index hotel_pricing_strategies_updated_by_idx on public.hotel_pricing_strategies (updated_by);

create table public.hotel_pricing_strategy_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  strategy_id uuid not null,
  -- null = toutes les typologies, toutes les dates, tous les jours.
  room_type_id uuid,
  date_from date,
  date_to date,
  -- 0 = dimanche … 6 = samedi.
  weekdays smallint[] check (weekdays is null or (cardinality(weekdays) between 1 and 7 and weekdays <@ array[0,1,2,3,4,5,6]::smallint[])),
  priority integer not null default 0 check (priority between 0 and 100),
  is_active boolean not null default true,
  change_reason text check (change_reason is null or char_length(change_reason) <= 500),
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null default auth.uid(),
  updated_by uuid references public.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((date_from is null) = (date_to is null)),
  check (date_from is null or date_from <= date_to),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  foreign key (strategy_id, hotel_id, organization_id) references public.hotel_pricing_strategies(id, hotel_id, organization_id) on delete cascade,
  foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade
);
create index hotel_pricing_strategy_assignments_hotel_idx on public.hotel_pricing_strategy_assignments (hotel_id, organization_id);
create index hotel_pricing_strategy_assignments_strategy_idx on public.hotel_pricing_strategy_assignments (strategy_id);
create index hotel_pricing_strategy_assignments_room_idx on public.hotel_pricing_strategy_assignments (room_type_id);
create index hotel_pricing_strategy_assignments_created_by_idx on public.hotel_pricing_strategy_assignments (created_by);
create index hotel_pricing_strategy_assignments_updated_by_idx on public.hotel_pricing_strategy_assignments (updated_by);

-- ---------------------------------------------------------------------------
-- 2. Paramètres économiques : null = non renseigné (jamais 0 par défaut)
-- ---------------------------------------------------------------------------
create table public.hotel_yield_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null unique,
  variable_cost_per_room numeric(10,2) check (variable_cost_per_room >= 0),
  commission_pct numeric(5,2) check (commission_pct >= 0 and commission_pct < 100),
  walk_cost numeric(10,2) check (walk_cost > 0),
  -- Hypothèse d'élasticité : low = clientèle peu sensible (proche de 0), high = très sensible.
  elasticity_low numeric(5,2), elasticity_central numeric(5,2), elasticity_high numeric(5,2),
  overbooking_max_pct numeric(5,2) not null default 5 check (overbooking_max_pct between 0 and 20),
  overbooking_min_sample integer not null default 200 check (overbooking_min_sample between 50 and 10000),
  change_reason text check (change_reason is null or char_length(change_reason) <= 500),
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null default auth.uid(),
  updated_by uuid references public.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hotel_yield_settings_elasticity_check check (
    (elasticity_low is null and elasticity_central is null and elasticity_high is null)
    or (elasticity_low is not null and elasticity_central is not null and elasticity_high is not null
        and elasticity_high >= -5 and elasticity_high <= elasticity_central and elasticity_central <= elasticity_low and elasticity_low <= 0)),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_yield_settings_hotel_org_idx on public.hotel_yield_settings (hotel_id, organization_id);
create index hotel_yield_settings_created_by_idx on public.hotel_yield_settings (created_by);
create index hotel_yield_settings_updated_by_idx on public.hotel_yield_settings (updated_by);

-- ---------------------------------------------------------------------------
-- 3. Restrictions : proposition → acceptée ou rejetée → levée
-- ---------------------------------------------------------------------------
create table public.hotel_restriction_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  date_from date not null,
  date_to date not null,
  weekdays smallint[] check (weekdays is null or (cardinality(weekdays) between 1 and 7 and weekdays <@ array[0,1,2,3,4,5,6]::smallint[])),
  room_type_id uuid,
  rate_plan_id uuid,
  channel text check (channel is null or char_length(btrim(channel)) between 1 and 80),
  min_stay_arrival integer check (min_stay_arrival between 2 and 60),
  min_stay_through integer check (min_stay_through between 2 and 60),
  max_stay integer check (max_stay between 1 and 365),
  closed_to_arrival boolean not null default false,
  closed_to_departure boolean not null default false,
  stop_sell boolean not null default false,
  status text not null default 'proposed' check (status in ('proposed','accepted','rejected','lifted')),
  -- Où vit la restriction acceptée : calendrier tarifaire FLOWTYM, ou cette table seule.
  storage text check (storage in ('calendar','rule')),
  origin text not null default 'manual' check (origin in ('manual','compression','orphan_night','late_cancellation','room_protection')),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  review_date date not null,
  evidence jsonb not null default '{}'::jsonb check (pg_column_size(evidence) < 65536),
  -- Cellules écrites dans le calendrier, avec leur valeur d'avant : sert à lever sans rien perdre.
  applied_cells jsonb,
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz,
  change_reason text check (change_reason is null or char_length(change_reason) <= 500),
  version integer not null default 1,
  created_by uuid references public.users(id) on delete set null default auth.uid(),
  updated_by uuid references public.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (date_from <= date_to and date_to - date_from <= 365),
  check (review_date <= date_to),
  check (num_nonnulls(min_stay_arrival, min_stay_through, max_stay) > 0 or closed_to_arrival or closed_to_departure or stop_sell),
  check (max_stay is null or greatest(min_stay_arrival, min_stay_through) is null or greatest(min_stay_arrival, min_stay_through) <= max_stay),
  check ((status in ('accepted','lifted')) = (storage is not null)),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  foreign key (rate_plan_id, hotel_id, organization_id) references public.hotel_rate_plans(id, hotel_id, organization_id) on delete cascade
);
create index hotel_restriction_rules_hotel_idx on public.hotel_restriction_rules (hotel_id, status, date_to);
create index hotel_restriction_rules_hotel_org_idx on public.hotel_restriction_rules (hotel_id, organization_id);
create index hotel_restriction_rules_room_idx on public.hotel_restriction_rules (room_type_id);
create index hotel_restriction_rules_plan_idx on public.hotel_restriction_rules (rate_plan_id);
create index hotel_restriction_rules_decided_by_idx on public.hotel_restriction_rules (decided_by);
create index hotel_restriction_rules_created_by_idx on public.hotel_restriction_rules (created_by);
create index hotel_restriction_rules_updated_by_idx on public.hotel_restriction_rules (updated_by);

-- ---------------------------------------------------------------------------
-- 4. Journal commun, en ajout seul. Chaque ligne porte l'état complet : c'est l'historique des versions.
-- ---------------------------------------------------------------------------
create table public.hotel_yield_journal (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  entity_type text not null check (entity_type in ('strategy','assignment','settings','restriction')),
  entity_id uuid not null,
  entity_version integer not null,
  before_state jsonb,
  after_state jsonb not null,
  reason_text text,
  actor_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_yield_journal_recent_idx on public.hotel_yield_journal (hotel_id, created_at desc);
create index hotel_yield_journal_entity_idx on public.hotel_yield_journal (entity_id, entity_version desc);
create index hotel_yield_journal_hotel_org_idx on public.hotel_yield_journal (hotel_id, organization_id);
create index hotel_yield_journal_actor_idx on public.hotel_yield_journal (actor_user_id);

-- ---------------------------------------------------------------------------
-- 5. RLS et droits
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['hotel_pricing_strategies','hotel_pricing_strategy_assignments','hotel_yield_settings','hotel_restriction_rules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_update', t);
    -- Pas de suppression : on archive, on désactive ou on lève, l'historique reste lisible.
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
alter table public.hotel_yield_journal enable row level security;
create policy hotel_yield_journal_select on public.hotel_yield_journal for select to authenticated
  using (flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy hotel_yield_journal_insert on public.hotel_yield_journal for insert to authenticated
  with check (actor_user_id = (select auth.uid()) and flowtym_private.can_manage_hotel(hotel_id, organization_id));
revoke all on public.hotel_yield_journal from anon, authenticated;
grant select, insert on public.hotel_yield_journal to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Déclencheurs : règles métier, version et journal
-- ---------------------------------------------------------------------------
create function flowtym_private.yield_before_write() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if tg_op = 'UPDATE' then
    if (new.id, new.hotel_id, new.organization_id) is distinct from (old.id, old.hotel_id, old.organization_id) then
      raise exception 'Une ligne ne change pas d''hôtel.' using errcode = 'P0001';
    end if;
    new.version := old.version + 1;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  else
    new.version := 1;
    new.created_by := coalesce(auth.uid(), new.created_by);
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

create function flowtym_private.yield_check_strategy() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if new.is_archived then
    if exists (select 1 from public.hotel_pricing_strategy_assignments a where a.strategy_id = new.id and a.is_active) then
      raise exception 'Stratégie encore affectée : retirez d''abord ses affectations.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if (new.kind = 'profit' or new.params->>'objective' = 'profit') and not exists (
    select 1 from public.hotel_yield_settings s where s.hotel_id = new.hotel_id and s.variable_cost_per_room is not null) then
    raise exception 'La stratégie Rentabilité exige le coût variable par chambre occupée.' using errcode = 'P0001';
  end if;
  if (new.kind = 'occupancy' or new.params->>'objective' = 'occupancy') and coalesce(jsonb_typeof(new.params->'floor'), '') <> 'number' then
    raise exception 'La stratégie Occupation exige un tarif minimal.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create function flowtym_private.yield_check_assignment() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if new.is_active and exists (select 1 from public.hotel_pricing_strategies s where s.id = new.strategy_id and s.is_archived) then
    raise exception 'Cette stratégie est archivée.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Une restriction change de statut uniquement par decide_restriction ; son contenu est figé dès qu'elle est décidée.
create function flowtym_private.yield_check_restriction() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_decision boolean := coalesce(current_setting('flowtym.restriction_decision', true), '') = new.id::text;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'proposed' then raise exception 'Une restriction commence par une proposition.' using errcode = 'P0001'; end if;
  elsif not v_decision then
    if new.status <> old.status or old.status <> 'proposed' then
      raise exception 'Restriction déjà décidée : elle ne se modifie plus, levez-la puis créez-en une autre.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

create function flowtym_private.yield_journal() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if auth.uid() is null then return null; end if; -- maintenance par le propriétaire de la base
  insert into public.hotel_yield_journal (organization_id, hotel_id, entity_type, entity_id, entity_version, before_state, after_state, reason_text, actor_user_id)
  values (new.organization_id, new.hotel_id, tg_argv[0], new.id, new.version,
    case when tg_op = 'UPDATE' then to_jsonb(old) - 'applied_cells' end, to_jsonb(new) - 'applied_cells', new.change_reason, auth.uid());
  return null;
end $$;

create trigger a_version before insert or update on public.hotel_pricing_strategies for each row execute function flowtym_private.yield_before_write();
create trigger b_rules before insert or update on public.hotel_pricing_strategies for each row execute function flowtym_private.yield_check_strategy();
create trigger z_journal after insert or update on public.hotel_pricing_strategies for each row execute function flowtym_private.yield_journal('strategy');
create trigger a_version before insert or update on public.hotel_pricing_strategy_assignments for each row execute function flowtym_private.yield_before_write();
create trigger b_rules before insert or update on public.hotel_pricing_strategy_assignments for each row execute function flowtym_private.yield_check_assignment();
create trigger z_journal after insert or update on public.hotel_pricing_strategy_assignments for each row execute function flowtym_private.yield_journal('assignment');
create trigger a_version before insert or update on public.hotel_yield_settings for each row execute function flowtym_private.yield_before_write();
create trigger z_journal after insert or update on public.hotel_yield_settings for each row execute function flowtym_private.yield_journal('settings');
create trigger a_version before insert or update on public.hotel_restriction_rules for each row execute function flowtym_private.yield_before_write();
create trigger b_rules before insert or update on public.hotel_restriction_rules for each row execute function flowtym_private.yield_check_restriction();
create trigger z_journal after insert or update on public.hotel_restriction_rules for each row execute function flowtym_private.yield_journal('restriction');
revoke all on function flowtym_private.yield_before_write(), flowtym_private.yield_check_strategy(), flowtym_private.yield_check_assignment(),
  flowtym_private.yield_check_restriction(), flowtym_private.yield_journal() from public, anon;

-- ---------------------------------------------------------------------------
-- 7. Décision sur une restriction : statut, calendrier et journaux dans une seule transaction
-- ---------------------------------------------------------------------------
-- Conflit de version en P0001, pas en 40001 : PostgREST rejoue sans fin une transaction qui échoue en 40001.
create function public.decide_restriction(p_hotel_id uuid, p_rule_id uuid, p_action text, p_expected_version integer, p_reason text default null)
returns public.hotel_restriction_rules
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  r public.hotel_restriction_rules;
  v_today date;
  v_calendar boolean;
  v_cells jsonb;
  v_entries jsonb;
  v_n integer;
begin
  select * into r from public.hotel_restriction_rules where id = p_rule_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'Restriction introuvable.' using errcode = 'P0001'; end if;
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  if p_action not in ('accept','reject','lift') then raise exception 'Action inconnue.' using errcode = 'P0001'; end if;
  if (p_action = 'lift') <> (r.status = 'accepted') or (p_action <> 'lift' and r.status <> 'proposed') then
    raise exception 'Action impossible : la restriction a déjà été décidée.' using errcode = 'P0001';
  end if;
  select (now() at time zone coalesce(nullif(h.timezone, ''), 'Europe/Paris'))::date into v_today from public.hotels h where h.id = p_hotel_id;

  if p_action = 'accept' then
    if r.date_to < v_today then raise exception 'La période est passée.' using errcode = 'P0001'; end if;
    v_calendar := r.channel is null and r.min_stay_through is null;
    if v_calendar then
      -- Un verrou par hôtel : deux acceptations simultanées ne peuvent pas se chevaucher.
      perform pg_advisory_xact_lock(hashtextextended('restriction:' || p_hotel_id::text, 0));
      if exists (
        select 1 from public.hotel_restriction_rules o
        where o.hotel_id = p_hotel_id and o.id <> r.id and o.status = 'accepted' and o.storage = 'calendar'
          and (o.room_type_id is null or r.room_type_id is null or o.room_type_id = r.room_type_id)
          and (o.rate_plan_id is null or r.rate_plan_id is null or o.rate_plan_id = r.rate_plan_id)
          and exists (select 1 from generate_series(greatest(o.date_from, r.date_from, v_today), least(o.date_to, r.date_to), interval '1 day') g(d)
            where (o.weekdays is null or extract(dow from g.d)::smallint = any (o.weekdays)) and (r.weekdays is null or extract(dow from g.d)::smallint = any (r.weekdays)))
      ) then
        raise exception 'Une restriction acceptée couvre déjà une partie de ces dates : levez-la d''abord.' using errcode = 'P0001';
      end if;
      select jsonb_agg(jsonb_build_object('room_type_id', c.room_id, 'rate_plan_id', c.plan_id, 'stay_date', c.d, 'rate_amount', c.rate_amount,
          'origin', coalesce(c.origin, 'bulk'), 'source_recommendation_id', c.source_recommendation_id, 'expected_version', c.version,
          'min_stay', greatest(c.min_stay, r.min_stay_arrival), 'max_stay', least(c.max_stay, r.max_stay),
          'closed_to_arrival', coalesce(c.closed_to_arrival, false) or r.closed_to_arrival,
          'closed_to_departure', coalesce(c.closed_to_departure, false) or r.closed_to_departure,
          'stop_sell', coalesce(c.stop_sell, false) or r.stop_sell)),
        jsonb_agg(jsonb_build_object('r', c.room_id, 'p', c.plan_id, 'd', c.d, 'min', c.min_stay, 'max', c.max_stay,
          'cta', coalesce(c.closed_to_arrival, false), 'ctd', coalesce(c.closed_to_departure, false), 'stop', coalesce(c.stop_sell, false))),
        count(*)
        into v_entries, v_cells, v_n
      from (
        select rt.id room_id, rp.id plan_id, g.d::date d, e.rate_amount, e.origin, e.source_recommendation_id, e.version,
          e.min_stay, e.max_stay, e.closed_to_arrival, e.closed_to_departure, e.stop_sell
        from public.hotel_room_types rt
        join public.hotel_rate_plans rp on rp.hotel_id = rt.hotel_id and rp.is_active and (rp.room_type_id is null or rp.room_type_id = rt.id)
        cross join generate_series(greatest(r.date_from, v_today), r.date_to, interval '1 day') g(d)
        left join public.hotel_rate_calendar_entries e on e.hotel_id = rt.hotel_id and e.room_type_id = rt.id and e.rate_plan_id = rp.id and e.stay_date = g.d::date
        where rt.hotel_id = p_hotel_id and rt.is_active
          and (r.room_type_id is null or rt.id = r.room_type_id) and (r.rate_plan_id is null or rp.id = r.rate_plan_id)
          and (r.weekdays is null or extract(dow from g.d)::smallint = any (r.weekdays))
      ) c;
      if coalesce(v_n, 0) = 0 then raise exception 'Aucune case du calendrier ne correspond (typologie, plan ou jours).' using errcode = 'P0001'; end if;
      if v_n > 3000 then raise exception 'Plus de 3 000 cases à écrire : réduisez la période.' using errcode = 'P0001'; end if;
      if exists (select 1 from jsonb_array_elements(v_entries) x where (x->>'min_stay')::int > (x->>'max_stay')::int) then
        raise exception 'Contradiction avec le calendrier : durée minimale supérieure à la durée maximale.' using errcode = 'P0001';
      end if;
      begin
        perform public.save_rate_calendar_entries(p_hotel_id, v_entries, left('Restriction acceptée : ' || r.label, 500));
      exception when serialization_failure then
        raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
      end;
    end if;
    perform set_config('flowtym.restriction_decision', r.id::text, true);
    update public.hotel_restriction_rules set status = 'accepted', storage = case when v_calendar then 'calendar' else 'rule' end,
      applied_cells = v_cells, decided_by = auth.uid(), decided_at = now(), change_reason = left(p_reason, 500)
    where id = r.id returning * into r;
  elsif p_action = 'lift' then
    if r.storage = 'calendar' then
      -- Chaque champ revient à sa valeur d'avant seulement s'il porte encore celle posée par la restriction.
      select jsonb_agg(jsonb_build_object('room_type_id', e.room_type_id, 'rate_plan_id', e.rate_plan_id, 'stay_date', e.stay_date, 'rate_amount', e.rate_amount,
          'origin', e.origin, 'source_recommendation_id', e.source_recommendation_id, 'expected_version', e.version,
          'min_stay', case when r.min_stay_arrival is not null and e.min_stay = greatest((c->>'min')::int, r.min_stay_arrival) then (c->>'min')::int else e.min_stay end,
          'max_stay', case when r.max_stay is not null and e.max_stay = least((c->>'max')::int, r.max_stay) then (c->>'max')::int else e.max_stay end,
          'closed_to_arrival', case when r.closed_to_arrival and e.closed_to_arrival then (c->>'cta')::boolean else e.closed_to_arrival end,
          'closed_to_departure', case when r.closed_to_departure and e.closed_to_departure then (c->>'ctd')::boolean else e.closed_to_departure end,
          'stop_sell', case when r.stop_sell and e.stop_sell then (c->>'stop')::boolean else e.stop_sell end))
        into v_entries
      from jsonb_array_elements(coalesce(r.applied_cells, '[]'::jsonb)) c
      join public.hotel_rate_calendar_entries e on e.hotel_id = p_hotel_id and e.room_type_id = (c->>'r')::uuid and e.rate_plan_id = (c->>'p')::uuid and e.stay_date = (c->>'d')::date
      where e.stay_date >= v_today;
      if v_entries is not null then
        begin
          perform public.save_rate_calendar_entries(p_hotel_id, v_entries, left('Restriction levée : ' || r.label, 500));
        exception when serialization_failure then
          raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
        end;
      end if;
    end if;
    perform set_config('flowtym.restriction_decision', r.id::text, true);
    update public.hotel_restriction_rules set status = 'lifted', decided_by = auth.uid(), decided_at = now(), change_reason = left(p_reason, 500)
    where id = r.id returning * into r;
  else
    perform set_config('flowtym.restriction_decision', r.id::text, true);
    update public.hotel_restriction_rules set status = 'rejected', decided_by = auth.uid(), decided_at = now(), change_reason = left(p_reason, 500)
    where id = r.id returning * into r;
  end if;
  perform set_config('flowtym.restriction_decision', '', true);
  r.applied_cells := null;
  return r;
end $$;
revoke all on function public.decide_restriction(uuid, uuid, text, integer, text) from public, anon;
grant execute on function public.decide_restriction(uuid, uuid, text, integer, text) to authenticated;

commit;
