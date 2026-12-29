-- FLOWTYM RMS : calendrier tarifaire (verrous, bornes, simulations, préparation de publication)
-- et plans tarifaires (attributs, écarts entre typologies, taxes, commissions).
--
-- Migration ADDITIVE. NON appliquée à la base réelle. Aucune donnée insérée, aucun envoi externe.
-- Les écritures de cellules passent toujours par save_rate_calendar_entries (20261211120000) :
-- cette migration y ajoute un déclencheur de garde qui vaut pour TOUS les chemins d'écriture
-- (planning existant, modification en masse, automatisation, accès direct à l'API de données).
begin;

create or replace function flowtym_private.hotel_today(p_hotel_id uuid) returns date
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select (now() at time zone coalesce(nullif(h.timezone, ''), 'Europe/Paris'))::date from public.hotels h where h.id = p_hotel_id;
$$;
revoke all on function flowtym_private.hotel_today(uuid) from public, anon;
grant execute on function flowtym_private.hotel_today(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. Verrous : une nuit verrouillée ne change plus tant que le verrou est actif.
--    La table est son propre historique : seule la levée peut être ajoutée, une fois.
-- ---------------------------------------------------------------------------
create table public.hotel_rate_locks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  room_type_id uuid,
  rate_plan_id uuid,
  stay_from date not null,
  stay_to date not null,
  weekdays smallint[] not null default '{0,1,2,3,4,5,6}',
  reason text not null,
  expires_on date,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  released_by uuid references public.users(id) on delete restrict,
  release_reason text,
  constraint hotel_rate_locks_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_locks_room_fk foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_rate_locks_plan_fk foreign key (rate_plan_id, hotel_id, organization_id) references public.hotel_rate_plans(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_rate_locks_period_check check (stay_from <= stay_to and stay_to - stay_from <= 730),
  constraint hotel_rate_locks_weekdays_check check (cardinality(weekdays) between 1 and 7 and weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  constraint hotel_rate_locks_reason_check check (char_length(btrim(reason)) between 3 and 500),
  constraint hotel_rate_locks_release_check check ((released_at is null) = (released_by is null) and (release_reason is null or char_length(release_reason) <= 500))
);
comment on column public.hotel_rate_locks.room_type_id is 'null = toutes les typologies';
comment on column public.hotel_rate_locks.rate_plan_id is 'null = tous les plans';
comment on column public.hotel_rate_locks.expires_on is 'Dernier jour (date de l''hôtel) où le verrou agit ; null = jusqu''à levée manuelle';
create index hotel_rate_locks_active_idx on public.hotel_rate_locks (hotel_id, stay_from, stay_to) where released_at is null;
create index hotel_rate_locks_org_idx on public.hotel_rate_locks (organization_id);
create index hotel_rate_locks_room_idx on public.hotel_rate_locks (room_type_id);
create index hotel_rate_locks_plan_idx on public.hotel_rate_locks (rate_plan_id);
create index hotel_rate_locks_created_by_idx on public.hotel_rate_locks (created_by);
create index hotel_rate_locks_released_by_idx on public.hotel_rate_locks (released_by);

-- ---------------------------------------------------------------------------
-- 2. Planchers et plafonds par hôtel, période et typologie. Quand plusieurs bornes couvrent une
--    nuit, la plus stricte gagne (plancher le plus haut, plafond le plus bas), bornes générales
--    de l'hôtel (hotels.rate_floor / rate_ceiling) comprises.
-- ---------------------------------------------------------------------------
create table public.hotel_rate_bounds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  room_type_id uuid,
  stay_from date,
  stay_to date,
  floor_amount numeric(12,2),
  ceiling_amount numeric(12,2),
  label text not null,
  is_active boolean not null default true,
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hotel_rate_bounds_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_bounds_room_fk foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_rate_bounds_period_check check ((stay_from is null) = (stay_to is null) and (stay_from is null or stay_from <= stay_to)),
  constraint hotel_rate_bounds_amount_check check (
    coalesce(floor_amount, ceiling_amount) is not null
    and (floor_amount is null or floor_amount > 0) and (ceiling_amount is null or ceiling_amount > 0)
    and (floor_amount is null or ceiling_amount is null or floor_amount <= ceiling_amount)),
  constraint hotel_rate_bounds_label_check check (char_length(btrim(label)) between 2 and 120)
);
create index hotel_rate_bounds_hotel_idx on public.hotel_rate_bounds (hotel_id) where is_active;
create index hotel_rate_bounds_org_idx on public.hotel_rate_bounds (organization_id);
create index hotel_rate_bounds_room_idx on public.hotel_rate_bounds (room_type_id);
create index hotel_rate_bounds_updated_by_idx on public.hotel_rate_bounds (updated_by);

-- ---------------------------------------------------------------------------
-- 3. Lots : simulation, puis application. Un lot appliqué est immuable ; une annulation est un
--    nouveau lot compensatoire. lines_hash est calculé par la base.
-- ---------------------------------------------------------------------------
create table public.hotel_rate_change_sets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  kind text not null,
  status text not null default 'simulated',
  operation jsonb not null default '{}'::jsonb,
  lines jsonb not null,
  lines_hash text generated always as (md5(lines::text)) stored,
  summary jsonb not null default '{}'::jsonb,
  config_fingerprint text,
  reason_text text,
  undo_of uuid,
  audit_batch_id uuid,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  applied_by uuid references public.users(id) on delete restrict,
  applied_at timestamptz,
  constraint hotel_rate_change_sets_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_change_sets_id_hotel_unique unique (id, hotel_id),
  constraint hotel_rate_change_sets_undo_fk foreign key (undo_of, hotel_id) references public.hotel_rate_change_sets(id, hotel_id) on delete cascade,
  constraint hotel_rate_change_sets_kind_check check (kind in ('edit','recommendation','undo') and (kind = 'undo') = (undo_of is not null)),
  constraint hotel_rate_change_sets_status_check check (status in ('simulated','applied') and (status = 'applied') = (applied_at is not null) and (applied_at is null) = (applied_by is null)),
  constraint hotel_rate_change_sets_lines_check check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) <= 3000),
  constraint hotel_rate_change_sets_reason_check check (reason_text is null or char_length(reason_text) <= 500)
);
create unique index hotel_rate_change_sets_single_undo_idx on public.hotel_rate_change_sets (undo_of) where undo_of is not null;
create index hotel_rate_change_sets_history_idx on public.hotel_rate_change_sets (hotel_id, applied_at desc) where status = 'applied';
create index hotel_rate_change_sets_pending_idx on public.hotel_rate_change_sets (hotel_id, created_by, created_at) where status = 'simulated';
create index hotel_rate_change_sets_org_idx on public.hotel_rate_change_sets (organization_id);
create index hotel_rate_change_sets_created_by_idx on public.hotel_rate_change_sets (created_by);
create index hotel_rate_change_sets_applied_by_idx on public.hotel_rate_change_sets (applied_by);
create index if not exists hotel_planning_audit_logs_recent_idx on public.hotel_planning_audit_logs (hotel_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Préparation de publication : photo contrôlée des tarifs décidés. Rien n'est envoyé.
-- ---------------------------------------------------------------------------
create table public.hotel_rate_publication_sets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  status text not null default 'ready_simulation',
  stay_from date not null,
  stay_to date not null,
  lines jsonb not null,
  lines_hash text generated always as (md5(lines::text)) stored,
  summary jsonb not null default '{}'::jsonb,
  note text,
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  cancelled_by uuid references public.users(id) on delete restrict,
  cancelled_at timestamptz,
  constraint hotel_rate_publication_sets_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_publication_sets_status_check check (status in ('ready_simulation','blocked','cancelled') and (status = 'cancelled') = (cancelled_at is not null) and (cancelled_at is null) = (cancelled_by is null)),
  constraint hotel_rate_publication_sets_lines_check check (jsonb_typeof(lines) = 'array' and stay_from <= stay_to),
  constraint hotel_rate_publication_sets_note_check check (note is null or char_length(note) <= 500)
);
comment on table public.hotel_rate_publication_sets is 'Aucun canal connecté : « ready_simulation » = prêt à publier (simulation), jamais transmis.';
create index hotel_rate_publication_sets_hotel_idx on public.hotel_rate_publication_sets (hotel_id, created_at desc);
create index hotel_rate_publication_sets_org_idx on public.hotel_rate_publication_sets (organization_id);
create index hotel_rate_publication_sets_created_by_idx on public.hotel_rate_publication_sets (created_by);
create index hotel_rate_publication_sets_cancelled_by_idx on public.hotel_rate_publication_sets (cancelled_by);

-- ---------------------------------------------------------------------------
-- 5. Attributs commerciaux d'un plan (la dérivation reste dans hotel_rate_plan_rules)
-- ---------------------------------------------------------------------------
create table public.hotel_rate_plan_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  rate_plan_id uuid not null unique,
  plan_type text not null default 'other',
  valid_from date,
  valid_to date,
  min_lead_days integer,
  max_lead_days integer,
  max_stay_default integer,
  channels text[] not null default '{}',
  base_adults smallint not null default 2,
  single_adjust_mode text not null default 'none',
  single_adjust_value numeric(12,2),
  extra_adult_amount numeric(12,2),
  extra_child_amount numeric(12,2),
  supplements jsonb not null default '[]'::jsonb,
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hotel_rate_plan_settings_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_plan_settings_plan_fk foreign key (rate_plan_id, hotel_id, organization_id) references public.hotel_rate_plans(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_rate_plan_settings_type_check check (plan_type in ('bar','flexible','nrf','corporate','group','negotiated','promo','member','early_booking','last_minute','long_stay','package','other')),
  constraint hotel_rate_plan_settings_validity_check check (valid_from is null or valid_to is null or valid_from <= valid_to),
  constraint hotel_rate_plan_settings_lead_check check ((min_lead_days is null or min_lead_days between 0 and 730) and (max_lead_days is null or max_lead_days between 0 and 730) and (min_lead_days is null or max_lead_days is null or min_lead_days <= max_lead_days)),
  constraint hotel_rate_plan_settings_stay_check check (max_stay_default is null or max_stay_default between 1 and 365),
  constraint hotel_rate_plan_settings_occupancy_check check (
    base_adults between 1 and 10 and single_adjust_mode in ('none','amount','percent')
    and (single_adjust_mode = 'none') = (single_adjust_value is null)
    and (single_adjust_value is null or (single_adjust_value >= 0 and (single_adjust_mode <> 'percent' or single_adjust_value < 100)))
    and (extra_adult_amount is null or extra_adult_amount >= 0) and (extra_child_amount is null or extra_child_amount >= 0)),
  constraint hotel_rate_plan_settings_supplements_check check (jsonb_typeof(supplements) = 'array' and jsonb_array_length(supplements) <= 20),
  constraint hotel_rate_plan_settings_channels_check check (cardinality(channels) <= 30)
);
create index hotel_rate_plan_settings_hotel_idx on public.hotel_rate_plan_settings (hotel_id);
create index hotel_rate_plan_settings_org_idx on public.hotel_rate_plan_settings (organization_id);
create index hotel_rate_plan_settings_updated_by_idx on public.hotel_rate_plan_settings (updated_by);

-- ---------------------------------------------------------------------------
-- 6. Écarts entre typologies, taxes et commissions (une seule version pour la page de réglages)
-- ---------------------------------------------------------------------------
create table public.hotel_room_type_differentials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  room_type_id uuid not null unique,
  category_rank smallint,
  reference_room_type_id uuid,
  calculation_mode text,
  variation_value numeric(12,4),
  rounding_rule text not null default 'nearest_euro',
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint hotel_room_type_differentials_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_room_type_differentials_room_fk foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_room_type_differentials_ref_fk foreign key (reference_room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_room_type_differentials_rank_check check (category_rank is null or category_rank between 1 and 99),
  constraint hotel_room_type_differentials_rounding_check check (rounding_rule in ('none','nearest_euro','nearest_5','end_99')),
  constraint hotel_room_type_differentials_shape_check check (
    (reference_room_type_id is null and calculation_mode is null and variation_value is null)
    or (reference_room_type_id is not null and reference_room_type_id <> room_type_id and variation_value is not null and variation_value >= 0
        and calculation_mode in ('percent_minus','percent_plus','fixed_minus','fixed_plus','multiplier')
        and (calculation_mode not in ('percent_minus','percent_plus') or variation_value < 100 or (calculation_mode = 'percent_plus' and variation_value <= 500))
        and (calculation_mode <> 'multiplier' or variation_value between 0.01 and 10)))
);
create index hotel_room_type_differentials_hotel_idx on public.hotel_room_type_differentials (hotel_id);
create index hotel_room_type_differentials_org_idx on public.hotel_room_type_differentials (organization_id);
create index hotel_room_type_differentials_ref_idx on public.hotel_room_type_differentials (reference_room_type_id);

create table public.hotel_rate_tax_settings (
  hotel_id uuid primary key,
  organization_id uuid not null,
  prices_include_vat boolean,
  vat_pct numeric(5,2),
  tourist_tax_mode text not null default 'unknown',
  tourist_tax_value numeric(8,3),
  tourist_tax_cap numeric(8,2),
  tourist_tax_children boolean not null default false,
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint hotel_rate_tax_settings_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_rate_tax_settings_vat_check check (vat_pct is null or vat_pct between 0 and 50),
  constraint hotel_rate_tax_settings_tourist_check check (
    tourist_tax_mode in ('unknown','none','fixed','percent')
    and (tourist_tax_mode in ('fixed','percent')) = (tourist_tax_value is not null)
    and (tourist_tax_value is null or (tourist_tax_value >= 0 and (tourist_tax_mode <> 'percent' or tourist_tax_value <= 100)))
    and (tourist_tax_cap is null or tourist_tax_cap >= 0))
);
create index hotel_rate_tax_settings_org_idx on public.hotel_rate_tax_settings (organization_id);
create index hotel_rate_tax_settings_updated_by_idx on public.hotel_rate_tax_settings (updated_by);

create table public.hotel_channel_commissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  channel_code text not null,
  label text not null,
  commission_pct numeric(5,2) not null,
  commission_basis text not null default 'ttc',
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  constraint hotel_channel_commissions_unique unique (hotel_id, channel_code),
  constraint hotel_channel_commissions_hotel_fk foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_channel_commissions_values_check check (channel_code ~ '^[a-z0-9_]{2,40}$' and char_length(btrim(label)) between 1 and 80 and commission_pct between 0 and 99.99 and commission_basis in ('ttc','ht'))
);
create index hotel_channel_commissions_org_idx on public.hotel_channel_commissions (organization_id);

-- ---------------------------------------------------------------------------
-- 7. RLS et droits
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['hotel_rate_locks','hotel_rate_bounds','hotel_rate_change_sets','hotel_rate_publication_sets',
                           'hotel_rate_plan_settings','hotel_room_type_differentials','hotel_rate_tax_settings','hotel_channel_commissions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
  end loop;
  foreach t in array array['hotel_rate_bounds','hotel_rate_plan_settings','hotel_room_type_differentials','hotel_rate_tax_settings','hotel_channel_commissions'] loop
    execute format('grant update on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_update', t);
  end loop;
  foreach t in array array['hotel_room_type_differentials','hotel_channel_commissions'] loop
    execute format('grant delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for delete to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_delete', t);
  end loop;
end $$;

create policy hotel_rate_locks_insert on public.hotel_rate_locks for insert to authenticated
  with check (created_by = (select auth.uid()) and released_at is null and flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_rate_locks_release on public.hotel_rate_locks for update to authenticated
  using (released_at is null and flowtym_private.can_manage_hotel(hotel_id, organization_id))
  with check (released_by = (select auth.uid()) and released_at is not null and flowtym_private.can_manage_hotel(hotel_id, organization_id));
grant update (released_at, released_by, release_reason) on public.hotel_rate_locks to authenticated;

create policy hotel_rate_change_sets_insert on public.hotel_rate_change_sets for insert to authenticated
  with check (created_by = (select auth.uid()) and status = 'simulated' and flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_rate_change_sets_apply on public.hotel_rate_change_sets for update to authenticated
  using (status = 'simulated' and flowtym_private.can_manage_hotel(hotel_id, organization_id))
  with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
-- Une simulation jamais appliquée peut être purgée ; un lot appliqué, jamais.
create policy hotel_rate_change_sets_purge on public.hotel_rate_change_sets for delete to authenticated
  using (status = 'simulated' and created_by = (select auth.uid()));
grant update (status, applied_by, applied_at, audit_batch_id, reason_text), delete on public.hotel_rate_change_sets to authenticated;

create policy hotel_rate_publication_sets_insert on public.hotel_rate_publication_sets for insert to authenticated
  with check (created_by = (select auth.uid()) and cancelled_at is null and flowtym_private.can_manage_hotel(hotel_id, organization_id));
create policy hotel_rate_publication_sets_cancel on public.hotel_rate_publication_sets for update to authenticated
  using (cancelled_at is null and flowtym_private.can_manage_hotel(hotel_id, organization_id))
  with check (cancelled_by = (select auth.uid()) and status = 'cancelled');
grant update (status, cancelled_by, cancelled_at) on public.hotel_rate_publication_sets to authenticated;

-- « Appliqué » ne s'écrit que par la RPC, qui applique réellement les cellules.
create or replace function flowtym_private.guard_rate_change_set() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if coalesce(current_setting('flowtym.change_set_rpc', true), '') <> 'on' then
    raise exception 'CHANGE_SET_REQUIRES_RPC' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger hotel_rate_change_sets_guard before update on public.hotel_rate_change_sets
  for each row execute function flowtym_private.guard_rate_change_set();

-- ---------------------------------------------------------------------------
-- 8. Garde des cellules tarifaires : verrous et bornes, quel que soit le chemin d'écriture
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.effective_rate_bounds(p_hotel uuid, p_room uuid, p_date date)
returns table (floor_amount numeric, ceiling_amount numeric)
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select max(b.f), min(b.c) from (
    select h.rate_floor as f, h.rate_ceiling as c from public.hotels h where h.id = p_hotel
    union all
    select x.floor_amount, x.ceiling_amount from public.hotel_rate_bounds x
     where x.hotel_id = p_hotel and x.is_active and (x.room_type_id is null or x.room_type_id = p_room)
       and (x.stay_from is null or p_date between x.stay_from and x.stay_to)
  ) b;
$$;
grant execute on function flowtym_private.effective_rate_bounds(uuid, uuid, date) to authenticated, service_role;

create or replace function flowtym_private.guard_rate_calendar_entry() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  c public.hotel_rate_calendar_entries := case when tg_op = 'DELETE' then old else new end;
  v_lock public.hotel_rate_locks; v_floor numeric; v_ceiling numeric;
begin
  -- Suppression en cascade de l'hôtel : rien à protéger.
  if tg_op = 'DELETE' and not exists (select 1 from public.hotels where id = old.hotel_id) then return old; end if;
  -- Un verrou en cours de pose (verrou consultatif exclusif) attend la fin de cette écriture, et réciproquement.
  perform pg_advisory_xact_lock_shared(hashtextextended('rate_calendar:' || c.hotel_id, 0));
  if tg_op = 'UPDATE' and (new.rate_amount, new.min_stay, new.max_stay, new.closed_to_arrival, new.closed_to_departure, new.stop_sell, new.stay_date, new.room_type_id, new.rate_plan_id)
      is not distinct from (old.rate_amount, old.min_stay, old.max_stay, old.closed_to_arrival, old.closed_to_departure, old.stop_sell, old.stay_date, old.room_type_id, old.rate_plan_id) then
    return new;
  end if;
  select l.* into v_lock from public.hotel_rate_locks l
   where l.hotel_id = c.hotel_id and l.released_at is null
     and (l.room_type_id is null or l.room_type_id = c.room_type_id or (tg_op = 'UPDATE' and l.room_type_id = old.room_type_id))
     and (l.rate_plan_id is null or l.rate_plan_id = c.rate_plan_id or (tg_op = 'UPDATE' and l.rate_plan_id = old.rate_plan_id))
     and ((c.stay_date between l.stay_from and l.stay_to and extract(dow from c.stay_date)::smallint = any (l.weekdays))
       or (tg_op = 'UPDATE' and old.stay_date between l.stay_from and l.stay_to and extract(dow from old.stay_date)::smallint = any (l.weekdays)))
     and (l.expires_on is null or l.expires_on >= flowtym_private.hotel_today(c.hotel_id))
   limit 1;
  if found then
    raise exception 'Nuit du % verrouillée (%) : levez le verrou dans le calendrier tarifaire avant de la modifier.', to_char(c.stay_date, 'DD/MM/YYYY'), v_lock.reason
      using errcode = 'P0001', hint = 'RATE_LOCKED', detail = v_lock.id::text;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.rate_amount is not null and (tg_op = 'INSERT' or new.rate_amount is distinct from old.rate_amount) then
    select b.floor_amount, b.ceiling_amount into v_floor, v_ceiling from flowtym_private.effective_rate_bounds(new.hotel_id, new.room_type_id, new.stay_date) b;
    if new.rate_amount < v_floor then
      raise exception 'Tarif % sous le plancher % pour la nuit du %.', new.rate_amount, v_floor, to_char(new.stay_date, 'DD/MM/YYYY') using errcode = 'P0001', hint = 'RATE_BELOW_FLOOR';
    elsif new.rate_amount > v_ceiling then
      raise exception 'Tarif % au-dessus du plafond % pour la nuit du %.', new.rate_amount, v_ceiling, to_char(new.stay_date, 'DD/MM/YYYY') using errcode = 'P0001', hint = 'RATE_ABOVE_CEILING';
    end if;
  end if;
  return new;
end $$;
create trigger hotel_rate_calendar_entries_guard before insert or update or delete on public.hotel_rate_calendar_entries
  for each row execute function flowtym_private.guard_rate_calendar_entry();

-- Chaîne de dérivation : 5 niveaux au plus sous la racine, quel que soit l'écran utilisé.
create or replace function flowtym_private.guard_rate_plan_depth() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare v_up integer; v_down integer;
begin
  if new.plan_nature <> 'derived' then return new; end if;
  with recursive up(id, d) as (
    select new.reference_rate_plan_id, 1
    union all
    select r.reference_rate_plan_id, u.d + 1 from up u join public.hotel_rate_plan_rules r on r.rate_plan_id = u.id and r.plan_nature = 'derived' where u.d < 20
  ), down(id, d) as (
    select new.rate_plan_id, 0
    union all
    select r.rate_plan_id, x.d + 1 from down x join public.hotel_rate_plan_rules r on r.reference_rate_plan_id = x.id and r.plan_nature = 'derived' where x.d < 20
  )
  select (select max(d) from up), (select max(d) from down) into v_up, v_down;
  if v_up + v_down > 5 then
    raise exception 'Chaîne de dérivation trop longue : 5 niveaux au maximum.' using errcode = 'P0001', hint = 'RATE_PLAN_DEPTH';
  end if;
  return new;
end $$;
create trigger hotel_rate_plan_rules_depth after insert or update on public.hotel_rate_plan_rules
  for each row execute function flowtym_private.guard_rate_plan_depth();

-- ---------------------------------------------------------------------------
-- 9. Lecture groupée du calendrier : une photo cohérente en un aller-retour
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.rate_config_fingerprint(p_hotel uuid) returns text
language sql stable security invoker set search_path = pg_catalog, public as $$
  select md5(concat_ws('|',
    (select concat_ws(':', rate_floor, rate_ceiling, currency) from public.hotels where id = p_hotel),
    (select string_agg(concat_ws(':', id, is_active, room_type_id), ',' order by id) from public.hotel_rate_plans where hotel_id = p_hotel),
    (select string_agg(concat_ws(':', id, is_active), ',' order by id) from public.hotel_room_types where hotel_id = p_hotel),
    (select string_agg(concat_ws(':', id, version), ',' order by id) from public.hotel_rate_plan_rules where hotel_id = p_hotel),
    (select string_agg(concat_ws(':', id, version), ',' order by id) from public.hotel_rate_plan_settings where hotel_id = p_hotel),
    (select string_agg(concat_ws(':', id, version), ',' order by id) from public.hotel_rate_bounds where hotel_id = p_hotel),
    (select string_agg(concat_ws(':', room_type_id, reference_room_type_id, calculation_mode, variation_value, rounding_rule, is_active), ',' order by room_type_id) from public.hotel_room_type_differentials where hotel_id = p_hotel)));
$$;
grant execute on function flowtym_private.rate_config_fingerprint(uuid) to authenticated, service_role;

create or replace function public.rate_calendar_config(p_hotel_id uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select jsonb_build_object(
    'fingerprint', flowtym_private.rate_config_fingerprint(p_hotel_id),
    'room_types', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'rooms_count', rooms_count, 'capacity', capacity, 'is_active', is_active) order by code) from public.hotel_room_types where hotel_id = p_hotel_id), '[]'),
    'plans', coalesce((select jsonb_agg(to_jsonb(p) - 'organization_id' order by p.code) from public.hotel_rate_plans p where p.hotel_id = p_hotel_id), '[]'),
    'rules', coalesce((select jsonb_agg(to_jsonb(r) - 'organization_id') from public.hotel_rate_plan_rules r where r.hotel_id = p_hotel_id), '[]'),
    'settings', coalesce((select jsonb_agg(to_jsonb(s) - 'organization_id') from public.hotel_rate_plan_settings s where s.hotel_id = p_hotel_id), '[]'),
    'differentials', coalesce((select jsonb_agg(to_jsonb(d) - 'organization_id') from public.hotel_room_type_differentials d where d.hotel_id = p_hotel_id), '[]'),
    'taxes', (select to_jsonb(t) - 'organization_id' from public.hotel_rate_tax_settings t where t.hotel_id = p_hotel_id),
    'commissions', coalesce((select jsonb_agg(to_jsonb(c) - 'organization_id' order by c.label) from public.hotel_channel_commissions c where c.hotel_id = p_hotel_id), '[]'),
    'bounds', coalesce((select jsonb_agg(to_jsonb(b) - 'organization_id' order by b.stay_from nulls first, b.label) from public.hotel_rate_bounds b where b.hotel_id = p_hotel_id and b.is_active), '[]'),
    'locks', coalesce((select jsonb_agg(to_jsonb(l) - 'organization_id' order by l.stay_from) from public.hotel_rate_locks l where l.hotel_id = p_hotel_id and l.released_at is null and l.stay_to >= flowtym_private.hotel_today(p_hotel_id) - 60 and (l.expires_on is null or l.expires_on >= flowtym_private.hotel_today(p_hotel_id))), '[]'));
$$;

create or replace function public.rate_calendar_window(p_hotel_id uuid, p_from date, p_to date, p_rate_plan_id uuid default null, p_room_type_id uuid default null, p_market boolean default true)
returns jsonb language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select jsonb_build_object(
    'config', public.rate_calendar_config(p_hotel_id),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('r', e.room_type_id, 'p', e.rate_plan_id, 'd', e.stay_date, 'rate', e.rate_amount, 'min', e.min_stay, 'max', e.max_stay,
        'cta', e.closed_to_arrival, 'ctd', e.closed_to_departure, 'stop', e.stop_sell, 'v', e.version, 'at', e.updated_at, 'origin', e.origin))
      from public.hotel_rate_calendar_entries e where e.hotel_id = p_hotel_id and e.stay_date between p_from and p_to
       and (p_rate_plan_id is null or e.rate_plan_id = p_rate_plan_id) and (p_room_type_id is null or e.room_type_id = p_room_type_id)), '[]'),
    'observations', coalesce((select jsonb_agg(jsonb_build_object('r', o.room_type_id, 'p', o.rate_plan_id, 'd', o.stay_date, 'rate', o.rate_amount, 'status', o.availability_status, 'at', o.snapshot_at, 'src', o.source_system))
      from (select distinct on (stay_date, room_type_id, rate_plan_id) * from public.hotel_rate_plan_observations
             where hotel_id = p_hotel_id and stay_date between p_from and p_to and source_status in ('live','imported')
               and (p_rate_plan_id is null or rate_plan_id = p_rate_plan_id) and (p_room_type_id is null or room_type_id = p_room_type_id)
             order by stay_date, room_type_id, rate_plan_id, snapshot_at desc) o), '[]'),
    'previous', coalesce((select jsonb_agg(jsonb_build_object('r', a.room_type_id, 'p', a.rate_plan_id, 'd', a.stay_date, 'rate', a.before_state->'rate_amount', 'at', a.created_at))
      from (select distinct on (stay_date, room_type_id, rate_plan_id) * from public.hotel_planning_audit_logs
             where hotel_id = p_hotel_id and entity_type = 'rate' and stay_date between p_from and p_to
               and before_state->>'rate_amount' is not null and before_state->>'rate_amount' is distinct from after_state->>'rate_amount'
               and (p_rate_plan_id is null or rate_plan_id = p_rate_plan_id) and (p_room_type_id is null or room_type_id = p_room_type_id)
             order by stay_date, room_type_id, rate_plan_id, created_at desc) a), '[]'),
    'recommendations', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'r', i.room_type_id, 'p', i.rate_plan_id, 'd', i.stay_date, 'rate', i.suggested_bar, 'current', i.current_bar,
        'confidence', i.confidence_score, 'quality', i.data_quality_status, 'at', i.updated_at, 'engine', i.engine_version))
      from (select distinct on (stay_date, room_type_id, rate_plan_id) * from public.daily_rate_intelligence
             where hotel_id = p_hotel_id and stay_date between p_from and p_to and recommendation_status = 'pending'
               and (valid_until is null or valid_until > now())
               and (p_rate_plan_id is null or rate_plan_id = p_rate_plan_id) and (p_room_type_id is null or room_type_id = p_room_type_id)
             order by stay_date, room_type_id, rate_plan_id, updated_at desc) i), '[]'),
    'inventory', coalesce((select jsonb_agg(jsonb_build_object('r', s.room_type_id, 'd', s.stay_date, 'total', s.total_rooms, 'sellable', s.sellable_rooms, 'sold', s.rooms_sold, 'at', s.snapshot_at, 'src', s.source_system))
      from (select distinct on (stay_date, room_type_id) * from public.hotel_inventory_snapshots
             where hotel_id = p_hotel_id and stay_date between p_from and p_to and room_type_id is not null and source_status in ('live','imported')
               and (p_room_type_id is null or room_type_id = p_room_type_id)
             order by stay_date, room_type_id, snapshot_at desc) s), '[]'),
    'overrides', coalesce((select jsonb_agg(jsonb_build_object('r', v.room_type_id, 'd', v.stay_date, 'sellable', v.sellable_rooms, 'stop', v.stop_sell))
      from public.hotel_inventory_overrides v where v.hotel_id = p_hotel_id and v.stay_date between p_from and p_to and (p_room_type_id is null or v.room_type_id = p_room_type_id)), '[]'),
    'competitors', case when p_market then coalesce((select jsonb_agg(to_jsonb(m)) from (
        select distinct on (stay_date, competitor_id, room_type_label, rate_plan_label, channel, los_nights, guests_count)
               stay_date, competitor_id, competitor_name, room_type_label, rate_plan_label, channel, los_nights, guests_count, rate_amount, availability_status, currency, observed_at, source_system
          from (select stay_date, competitor_id, competitor_name, room_type_label, rate_plan_label, channel, los_nights, guests_count, rate_amount, availability_status, currency, observed_at, source_system
                  from public.hotel_competitor_rate_observations where hotel_id = p_hotel_id and stay_date between p_from and p_to
                union all
                select stay_date, competitor_id, competitor_name, room_type, rate_plan, channel, los, pos, rate_amount, availability_status, currency, observed_at, 'lighthouse'
                  from public.lighthouse_rate_observations where hotel_id = p_hotel_id and stay_date between p_from and p_to and source_status in ('live','imported')) u
         order by stay_date, competitor_id, room_type_label, rate_plan_label, channel, los_nights, guests_count, observed_at desc) m), '[]') else '[]'::jsonb end,
    'events', case when p_market then coalesce((select jsonb_agg(jsonb_build_object('title', e.title, 'category', e.category, 'from', o.start_date, 'to', o.end_date, 'score', i.final_rm_score, 'date_status', o.date_status) order by i.final_rm_score desc nulls last)
      from public.event_hotel_impacts i join public.event_occurrences o on o.id = i.occurrence_id join public.events e on e.id = i.event_id
     where i.hotel_id = p_hotel_id and i.impact_status = 'validated' and o.date_status <> 'cancelled' and o.start_date <= p_to and o.end_date >= p_from), '[]') else '[]'::jsonb end);
$$;
revoke all on function public.rate_calendar_config(uuid), public.rate_calendar_window(uuid, date, date, uuid, uuid, boolean) from public, anon;
grant execute on function public.rate_calendar_config(uuid), public.rate_calendar_window(uuid, date, date, uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Application d'une simulation et annulation
-- ---------------------------------------------------------------------------
create or replace function public.apply_rate_change_set(p_hotel_id uuid, p_change_set_id uuid, p_hash text, p_reason text default null)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  s public.hotel_rate_change_sets; v_entries jsonb; v_batch uuid; v_conflicts jsonb; l jsonb; v_suggested numeric; v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  select * into s from public.hotel_rate_change_sets where id = p_change_set_id and hotel_id = p_hotel_id;
  if not found then raise exception 'CHANGE_SET_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status <> 'simulated' then raise exception 'ALREADY_APPLIED' using errcode = '55000'; end if;
  if s.lines_hash is distinct from p_hash then raise exception 'HASH_MISMATCH' using errcode = '55000'; end if;
  if s.expires_at < now() then raise exception 'SIMULATION_EXPIRED' using errcode = '55000'; end if;
  if s.kind <> 'undo' and s.config_fingerprint is distinct from flowtym_private.rate_config_fingerprint(p_hotel_id) then
    raise exception 'CONFIG_CHANGED' using errcode = '55000';
  end if;

  select jsonb_agg(jsonb_build_object('room_type_id', x->>'roomTypeId', 'rate_plan_id', x->>'ratePlanId', 'stay_date', x->>'stayDate',
           'rate_amount', x#>'{after,rate}', 'min_stay', x#>'{after,minStay}', 'max_stay', x#>'{after,maxStay}', 'closed_to_arrival', x#>'{after,cta}',
           'closed_to_departure', x#>'{after,ctd}', 'stop_sell', x#>'{after,stop}', 'origin', x->>'origin',
           'source_recommendation_id', x->>'recommendationId', 'expected_version', x#>'{before,version}'))
    into v_entries from jsonb_array_elements(s.lines) x where jsonb_typeof(coalesce(x->'blocked', 'null')) = 'null';
  if v_entries is null then raise exception 'NOTHING_TO_APPLY' using errcode = '55000'; end if;

  -- Conflits : toute cellule modifiée depuis la simulation. Rien n'est écrit s'il y en a une.
  select jsonb_agg(jsonb_build_object('roomTypeId', x.r, 'ratePlanId', x.p, 'stayDate', x.d) order by x.d) into v_conflicts
    from (select (e->>'room_type_id')::uuid r, (e->>'rate_plan_id')::uuid p, (e->>'stay_date')::date d, (e->>'expected_version')::integer v from jsonb_array_elements(v_entries) e) x
    left join public.hotel_rate_calendar_entries c on c.hotel_id = p_hotel_id and c.room_type_id = x.r and c.rate_plan_id = x.p and c.stay_date = x.d
   where c.version is distinct from x.v;
  if v_conflicts is not null then
    raise exception 'VERSION_CONFLICT' using errcode = '55000', detail = jsonb_path_query_array(v_conflicts, '$[0 to 19]')::text;
  end if;

  for l in select x from jsonb_array_elements(s.lines) x where x ? 'decision' and jsonb_typeof(coalesce(x->'blocked', 'null')) = 'null' loop
    if l->>'decision' = 'accept' then
      select suggested_bar into v_suggested from public.daily_rate_intelligence where id = (l->>'recommendationId')::uuid and hotel_id = p_hotel_id;
      if v_suggested is distinct from (l#>>'{after,rate}')::numeric then raise exception 'RECOMMENDATION_CHANGED' using errcode = '55000'; end if;
    end if;
    perform public.record_rm_decision(p_hotel_id, (l->>'recommendationId')::uuid, l->>'decision', (l#>>'{after,rate}')::numeric, (l#>>'{after,minStay}')::integer,
      'rate_calendar', left(coalesce(p_reason, s.reason_text), 500));
  end loop;

  select count(*) into v_count from public.save_rate_calendar_entries(p_hotel_id, v_entries, left(coalesce(p_reason, s.reason_text), 500));
  select a.batch_id into v_batch from public.hotel_planning_audit_logs a where a.hotel_id = p_hotel_id and a.created_at = now() and a.actor_user_id = v_uid limit 1;

  perform set_config('flowtym.change_set_rpc', 'on', true);
  update public.hotel_rate_change_sets set status = 'applied', applied_at = now(), applied_by = v_uid, audit_batch_id = v_batch, reason_text = left(coalesce(p_reason, reason_text), 500) where id = s.id;
  perform set_config('flowtym.change_set_rpc', '', true);
  return jsonb_build_object('id', s.id, 'applied', v_count, 'batchId', v_batch, 'appliedAt', now());
end $$;

create or replace function public.undo_rate_change_set(p_hotel_id uuid, p_change_set_id uuid, p_reason text)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  s public.hotel_rate_change_sets; v_lines jsonb; v_new public.hotel_rate_change_sets;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  select * into s from public.hotel_rate_change_sets where id = p_change_set_id and hotel_id = p_hotel_id;
  if not found or s.status <> 'applied' then raise exception 'CHANGE_SET_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (select 1 from public.hotel_rate_change_sets where undo_of = s.id) then raise exception 'ALREADY_UNDONE' using errcode = '55000'; end if;
  -- La cellule revient à son état d'avant ; une cellule créée par le lot est vidée, pas supprimée.
  select jsonb_agg(jsonb_build_object('roomTypeId', x->'roomTypeId', 'ratePlanId', x->'ratePlanId', 'stayDate', x->'stayDate', 'kind', x->'kind', 'origin', 'bulk', 'blocked', null,
      'before', (x->'after') || jsonb_build_object('version', coalesce((x#>>'{before,version}')::integer, 0) + 1, 'entryRate', x#>'{after,rate}', 'source', 'flowtym'),
      'after', jsonb_build_object('rate', x#>'{before,entryRate}', 'minStay', x#>'{before,minStay}', 'maxStay', x#>'{before,maxStay}', 'cta', x#>'{before,cta}', 'ctd', x#>'{before,ctd}', 'stop', x#>'{before,stop}')))
    into v_lines from jsonb_array_elements(s.lines) x where jsonb_typeof(coalesce(x->'blocked', 'null')) = 'null';
  insert into public.hotel_rate_change_sets (organization_id, hotel_id, kind, operation, lines, summary, undo_of, reason_text, created_by)
  values (v_org, p_hotel_id, 'undo', jsonb_build_object('type', 'undo', 'undoOf', s.id), v_lines, jsonb_build_object('changed', jsonb_array_length(v_lines), 'blocked', 0), s.id, left(p_reason, 500), (select auth.uid()))
  returning * into v_new;
  return public.apply_rate_change_set(p_hotel_id, v_new.id, v_new.lines_hash, p_reason);
end $$;

-- Refus de recommandations : une décision journalisée par nuit, tout ou rien. Aucun tarif ne change.
create or replace function public.reject_rate_recommendations(p_hotel_id uuid, p_ids uuid[], p_reason_code text, p_reason text)
returns integer language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_id uuid;
begin
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then raise exception 'ENTRIES_REQUIRED' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
  foreach v_id in array p_ids loop
    perform public.record_rm_decision(p_hotel_id, v_id, 'reject', null, null, left(p_reason_code, 80), left(p_reason, 500));
  end loop;
  return cardinality(p_ids);
end $$;

-- ---------------------------------------------------------------------------
-- 11. Verrous et bornes
-- ---------------------------------------------------------------------------
create or replace function public.create_rate_locks(p_hotel_id uuid, p_locks jsonb) returns setof public.hotel_rate_locks
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
begin
  if jsonb_typeof(p_locks) <> 'array' or jsonb_array_length(p_locks) not between 1 and 200 then raise exception 'LOCKS_REQUIRED' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  return query insert into public.hotel_rate_locks (organization_id, hotel_id, room_type_id, rate_plan_id, stay_from, stay_to, weekdays, reason, expires_on, created_by)
    select v_org, p_hotel_id, x.room_type_id, x.rate_plan_id, x.stay_from, x.stay_to, coalesce(x.weekdays, '{0,1,2,3,4,5,6}'), x.reason, x.expires_on, (select auth.uid())
      from jsonb_to_recordset(p_locks) as x(room_type_id uuid, rate_plan_id uuid, stay_from date, stay_to date, weekdays smallint[], reason text, expires_on date)
    returning *;
end $$;

create or replace function public.release_rate_lock(p_hotel_id uuid, p_lock_id uuid, p_reason text) returns public.hotel_rate_locks
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v public.hotel_rate_locks;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
  update public.hotel_rate_locks set released_at = now(), released_by = (select auth.uid()), release_reason = left(p_reason, 500)
   where id = p_lock_id and hotel_id = p_hotel_id and organization_id = v_org and released_at is null returning * into v;
  if not found then raise exception 'LOCK_NOT_FOUND' using errcode = 'P0002'; end if;
  return v;
end $$;

create or replace function public.save_rate_bound(p_hotel_id uuid, p_bound jsonb, p_reason text default null) returns public.hotel_rate_bounds
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_uid uuid := (select auth.uid()); b public.hotel_rate_bounds; a public.hotel_rate_bounds;
  n public.hotel_rate_bounds := jsonb_populate_record(null::public.hotel_rate_bounds, p_bound);
begin
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  if n.id is null then
    insert into public.hotel_rate_bounds (organization_id, hotel_id, room_type_id, stay_from, stay_to, floor_amount, ceiling_amount, label, updated_by)
    values (v_org, p_hotel_id, n.room_type_id, n.stay_from, n.stay_to, n.floor_amount, n.ceiling_amount, n.label, v_uid) returning * into a;
  else
    select * into b from public.hotel_rate_bounds where id = n.id and hotel_id = p_hotel_id for update;
    if not found then raise exception 'BOUND_NOT_FOUND' using errcode = 'P0002'; end if;
    if b.version is distinct from n.version then raise exception 'VERSION_CONFLICT' using errcode = '55000'; end if;
    update public.hotel_rate_bounds set room_type_id = n.room_type_id, stay_from = n.stay_from, stay_to = n.stay_to, floor_amount = n.floor_amount, ceiling_amount = n.ceiling_amount,
      label = n.label, is_active = coalesce(n.is_active, true), version = b.version + 1, updated_by = v_uid, updated_at = now() where id = b.id returning * into a;
  end if;
  insert into public.hotel_settings_audit_logs (organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state, reason_text)
  values (v_org, p_hotel_id, v_uid, case when b.id is null then 'rate_bound_created' else 'rate_bound_updated' end, 'hotel_rate_bounds', a.id, case when b.id is not null then to_jsonb(b) end, to_jsonb(a), left(p_reason, 500));
  return a;
end $$;

-- ---------------------------------------------------------------------------
-- 12. Plans tarifaires : plan + règle + attributs dans une seule transaction
-- ---------------------------------------------------------------------------
create or replace function public.save_rate_plan(p_hotel_id uuid, p_plan jsonb, p_rule jsonb, p_settings jsonb, p_rule_version integer default null, p_settings_version integer default null, p_reason text default null)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_uid uuid := (select auth.uid());
  p public.hotel_rate_plans := jsonb_populate_record(null::public.hotel_rate_plans, p_plan);
  r public.hotel_rate_plan_rules := jsonb_populate_record(null::public.hotel_rate_plan_rules, p_rule);
  s public.hotel_rate_plan_settings := jsonb_populate_record(null::public.hotel_rate_plan_settings, p_settings);
  bp public.hotel_rate_plans; bs public.hotel_rate_plan_settings; a public.hotel_rate_plan_settings; v_id uuid := p.id; v_current integer; v_currency char(3);
begin
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  if char_length(btrim(coalesce(p.code, ''))) not between 1 and 30 or char_length(btrim(coalesce(p.name, ''))) not between 1 and 120 then
    raise exception 'Code (30 caractères au plus) et nom du plan obligatoires.' using errcode = 'P0001';
  end if;
  if v_id is null then
    select currency into v_currency from public.hotels where id = p_hotel_id;
    insert into public.hotel_rate_plans (organization_id, hotel_id, room_type_id, code, name, refundable, meal_plan, currency, is_public, is_active)
    values (v_org, p_hotel_id, p.room_type_id, upper(btrim(p.code)), btrim(p.name), p.refundable, p.meal_plan, coalesce(v_currency, 'EUR'), coalesce(p.is_public, true), coalesce(p.is_active, true)) returning id into v_id;
  else
    select * into bp from public.hotel_rate_plans where id = v_id and hotel_id = p_hotel_id for update;
    if not found then raise exception 'RATE_PLAN_NOT_FOUND' using errcode = 'P0002'; end if;
    select version into v_current from public.hotel_rate_plan_rules where rate_plan_id = v_id;
    if v_current is distinct from p_rule_version then raise exception 'VERSION_CONFLICT' using errcode = '55000'; end if;
    select * into bs from public.hotel_rate_plan_settings where rate_plan_id = v_id for update;
    if bs.version is distinct from p_settings_version then raise exception 'VERSION_CONFLICT' using errcode = '55000'; end if;
    if bp.is_active and not coalesce(p.is_active, true) and exists (select 1 from public.hotel_rate_plan_rules x join public.hotel_rate_plans q on q.id = x.rate_plan_id
        where x.reference_rate_plan_id = v_id and x.plan_nature = 'derived' and x.relation_active and q.is_active) then
      raise exception 'Ce plan sert de référence à des plans actifs : changez leur référence avant de le désactiver.' using errcode = 'P0001';
    end if;
    update public.hotel_rate_plans set room_type_id = p.room_type_id, code = upper(btrim(p.code)), name = btrim(p.name), refundable = p.refundable, meal_plan = p.meal_plan,
      is_public = coalesce(p.is_public, true), is_active = coalesce(p.is_active, true) where id = v_id;
  end if;

  perform public.save_rate_plan_rule(p_hotel_id, v_id, coalesce(r.plan_nature, 'independent'), r.reference_rate_plan_id, r.calculation_mode, r.variation_value, coalesce(r.rounding_rule, 'none'),
    r.floor_amount, r.ceiling_amount, coalesce(r.relation_active, true), coalesce(r.breakfast_included, false), r.cancellation_policy, r.min_stay_default, p_rule_version, p_reason);

  insert into public.hotel_rate_plan_settings as t (organization_id, hotel_id, rate_plan_id, plan_type, valid_from, valid_to, min_lead_days, max_lead_days, max_stay_default, channels, base_adults,
      single_adjust_mode, single_adjust_value, extra_adult_amount, extra_child_amount, supplements, updated_by)
  values (v_org, p_hotel_id, v_id, coalesce(s.plan_type, 'other'), s.valid_from, s.valid_to, s.min_lead_days, s.max_lead_days, s.max_stay_default, coalesce(s.channels, '{}'), coalesce(s.base_adults, 2),
      coalesce(s.single_adjust_mode, 'none'), s.single_adjust_value, s.extra_adult_amount, s.extra_child_amount, coalesce(s.supplements, '[]'), v_uid)
  on conflict (rate_plan_id) do update set plan_type = excluded.plan_type, valid_from = excluded.valid_from, valid_to = excluded.valid_to, min_lead_days = excluded.min_lead_days, max_lead_days = excluded.max_lead_days,
      max_stay_default = excluded.max_stay_default, channels = excluded.channels, base_adults = excluded.base_adults, single_adjust_mode = excluded.single_adjust_mode, single_adjust_value = excluded.single_adjust_value,
      extra_adult_amount = excluded.extra_adult_amount, extra_child_amount = excluded.extra_child_amount, supplements = excluded.supplements, updated_by = excluded.updated_by, updated_at = now(), version = t.version + 1
  returning * into a;
  insert into public.hotel_settings_audit_logs (organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state, reason_text)
  values (v_org, p_hotel_id, v_uid, case when bp.id is null then 'rate_plan_created' else 'rate_plan_updated' end, 'hotel_rate_plans', v_id,
    case when bp.id is not null then jsonb_build_object('plan', to_jsonb(bp), 'settings', to_jsonb(bs)) end,
    jsonb_build_object('plan', (select to_jsonb(q) from public.hotel_rate_plans q where q.id = v_id), 'settings', to_jsonb(a)), left(p_reason, 500));
  return v_id;
end $$;

create or replace function public.save_rate_pricing_settings(p_hotel_id uuid, p_taxes jsonb, p_commissions jsonb, p_differentials jsonb, p_expected_version integer default null, p_reason text default null)
returns public.hotel_rate_tax_settings language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_uid uuid := (select auth.uid());
  t public.hotel_rate_tax_settings := jsonb_populate_record(null::public.hotel_rate_tax_settings, p_taxes);
  b public.hotel_rate_tax_settings; a public.hotel_rate_tax_settings; v_before jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('rate_calendar:' || p_hotel_id, 0));
  select * into b from public.hotel_rate_tax_settings where hotel_id = p_hotel_id for update;
  if b.version is distinct from p_expected_version then raise exception 'VERSION_CONFLICT' using errcode = '55000'; end if;
  v_before := jsonb_build_object('taxes', to_jsonb(b),
    'commissions', (select jsonb_agg(to_jsonb(c)) from public.hotel_channel_commissions c where c.hotel_id = p_hotel_id),
    'differentials', (select jsonb_agg(to_jsonb(d)) from public.hotel_room_type_differentials d where d.hotel_id = p_hotel_id));
  insert into public.hotel_rate_tax_settings as x (hotel_id, organization_id, prices_include_vat, vat_pct, tourist_tax_mode, tourist_tax_value, tourist_tax_cap, tourist_tax_children, updated_by)
  values (p_hotel_id, v_org, t.prices_include_vat, t.vat_pct, coalesce(t.tourist_tax_mode, 'unknown'), t.tourist_tax_value, t.tourist_tax_cap, coalesce(t.tourist_tax_children, false), v_uid)
  on conflict (hotel_id) do update set prices_include_vat = excluded.prices_include_vat, vat_pct = excluded.vat_pct, tourist_tax_mode = excluded.tourist_tax_mode, tourist_tax_value = excluded.tourist_tax_value,
    tourist_tax_cap = excluded.tourist_tax_cap, tourist_tax_children = excluded.tourist_tax_children, updated_by = excluded.updated_by, updated_at = now(), version = x.version + 1
  returning * into a;

  delete from public.hotel_channel_commissions c where c.hotel_id = p_hotel_id and not exists (select 1 from jsonb_array_elements(p_commissions) j where j->>'channel_code' = c.channel_code);
  insert into public.hotel_channel_commissions as c (organization_id, hotel_id, channel_code, label, commission_pct, commission_basis, is_active)
  select v_org, p_hotel_id, j.channel_code, j.label, j.commission_pct, coalesce(j.commission_basis, 'ttc'), coalesce(j.is_active, true)
    from jsonb_to_recordset(p_commissions) as j(channel_code text, label text, commission_pct numeric, commission_basis text, is_active boolean)
  on conflict (hotel_id, channel_code) do update set label = excluded.label, commission_pct = excluded.commission_pct, commission_basis = excluded.commission_basis, is_active = excluded.is_active, updated_at = now();

  delete from public.hotel_room_type_differentials where hotel_id = p_hotel_id;
  insert into public.hotel_room_type_differentials (organization_id, hotel_id, room_type_id, category_rank, reference_room_type_id, calculation_mode, variation_value, rounding_rule, is_active)
  select v_org, p_hotel_id, j.room_type_id, j.category_rank, j.reference_room_type_id, j.calculation_mode, j.variation_value, coalesce(j.rounding_rule, 'nearest_euro'), coalesce(j.is_active, true)
    from jsonb_to_recordset(p_differentials) as j(room_type_id uuid, category_rank smallint, reference_room_type_id uuid, calculation_mode text, variation_value numeric, rounding_rule text, is_active boolean);
  -- Un seul étage : la typologie de référence ne dérive pas elle-même.
  if exists (select 1 from public.hotel_room_type_differentials d join public.hotel_room_type_differentials q on q.room_type_id = d.reference_room_type_id and q.reference_room_type_id is not null where d.hotel_id = p_hotel_id) then
    raise exception 'La typologie de référence ne peut pas dépendre elle-même d''une autre typologie.' using errcode = 'P0001';
  end if;

  insert into public.hotel_settings_audit_logs (organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state, reason_text)
  values (v_org, p_hotel_id, v_uid, 'rate_pricing_settings_updated', 'hotel_rate_tax_settings', p_hotel_id, v_before,
    jsonb_build_object('taxes', to_jsonb(a), 'commissions', p_commissions, 'differentials', p_differentials), left(p_reason, 500));
  return a;
end $$;

do $$
declare f text;
begin
  foreach f in array array['apply_rate_change_set(uuid,uuid,text,text)','undo_rate_change_set(uuid,uuid,text)','reject_rate_recommendations(uuid,uuid[],text,text)','create_rate_locks(uuid,jsonb)','release_rate_lock(uuid,uuid,text)',
    'save_rate_bound(uuid,jsonb,text)','save_rate_plan(uuid,jsonb,jsonb,jsonb,integer,integer,text)','save_rate_pricing_settings(uuid,jsonb,jsonb,jsonb,integer,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function flowtym_private.effective_rate_bounds(uuid, uuid, date), flowtym_private.rate_config_fingerprint(uuid) from public, anon;

commit;
