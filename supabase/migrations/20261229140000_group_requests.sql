-- Groupes et analyse de déplacement (2026-12-29). Additive ; NON appliquée à la base réelle.
--  * hotel_group_requests : dossiers (aucune donnée personnelle, aucune facture, aucun e-mail).
--  * hotel_group_analyses : photo de chaque calcul enregistré, en ajout seul.
--  * hotel_group_events : journal (création, modification, statut, décision), en ajout seul.
-- Retour arrière : supprimer les fonctions puis les trois tables.
begin;

create table if not exists public.hotel_group_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  name text not null,
  reference text,
  arrival date not null,
  departure date not null,
  -- [{ "date": "2027-03-01", "room_type_id": null | uuid, "rooms": 20 }] ; gratuités comprises.
  blocks jsonb not null,
  room_nights integer not null default 0,
  peak_rooms integer not null default 0,
  currency char(3) not null default 'EUR',
  proposed_rate numeric(12,2),
  free_room_nights integer not null default 0,
  commission_pct numeric(5,2),
  variable_cost_per_room numeric(12,2),
  meals_revenue numeric(14,2),
  meals_margin_pct numeric(5,2),
  meeting_revenue numeric(14,2),
  meeting_margin_pct numeric(5,2),
  transient_distribution_pct numeric(5,2),
  transient_ancillary_margin numeric(12,2),
  max_negotiation_gap_pct numeric(5,2) not null default 25,
  option_date date,
  release_date date,
  cutoff_date date,
  deposit_terms text,
  notes text,
  -- Vrai quand le bloc est déjà compté dans le carnet PMS : il n'est alors plus déduit une seconde fois.
  in_pms boolean not null default false,
  status text not null default 'inquiry',
  decision text,
  decided_rate numeric(12,2),
  decided_at timestamptz,
  version integer not null default 1,
  -- Avance seulement quand les données du calcul changent : un changement de statut ne périme pas l'analyse.
  inputs_version integer not null default 1,
  created_by uuid references public.users(id) on delete set null,
  updated_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hotel_group_requests_scope_unique unique (id, hotel_id, organization_id),
  constraint hotel_group_requests_hotel_org_fk
    foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint hotel_group_requests_status_check
    check (status in ('inquiry','offered','option','confirmed','declined','lost','cancelled')),
  constraint hotel_group_requests_decision_check check (decision is null or decision in ('accept','negotiate','decline')),
  constraint hotel_group_requests_dates_check check (departure > arrival and departure - arrival <= 62),
  constraint hotel_group_requests_text_check check (
    char_length(btrim(name)) between 2 and 120 and char_length(coalesce(reference, '')) <= 60
    and char_length(coalesce(deposit_terms, '')) <= 500 and char_length(coalesce(notes, '')) <= 1000
    -- Garde-fou RGPD : aucune adresse e-mail dans un dossier.
    and position('@' in name || coalesce(reference, '') || coalesce(deposit_terms, '') || coalesce(notes, '')) = 0),
  constraint hotel_group_requests_amounts_check check (
    (proposed_rate is null or proposed_rate > 0) and free_room_nights >= 0
    and (commission_pct is null or (commission_pct >= 0 and commission_pct < 100))
    and (variable_cost_per_room is null or variable_cost_per_room >= 0)
    and (meals_revenue is null or meals_revenue >= 0) and (meeting_revenue is null or meeting_revenue >= 0)
    and (meals_margin_pct is null or meals_margin_pct between 0 and 100)
    and (meeting_margin_pct is null or meeting_margin_pct between 0 and 100)
    and (transient_distribution_pct is null or (transient_distribution_pct >= 0 and transient_distribution_pct < 100))
    and (transient_ancillary_margin is null or transient_ancillary_margin >= 0)
    and max_negotiation_gap_pct between 0 and 100
    and (decided_rate is null or decided_rate > 0))
);
create index if not exists hotel_group_requests_hotel_idx on public.hotel_group_requests (hotel_id, arrival);
create index if not exists hotel_group_requests_org_idx on public.hotel_group_requests (organization_id);
create index if not exists hotel_group_requests_created_by_idx on public.hotel_group_requests (created_by);
create index if not exists hotel_group_requests_updated_by_idx on public.hotel_group_requests (updated_by);

create table if not exists public.hotel_group_analyses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  request_id uuid not null,
  inputs_version integer not null,
  engine_version text not null,
  proposal text not null,
  target_rate numeric(12,2),
  result jsonb not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint hotel_group_analyses_scope_unique unique (id, request_id, hotel_id, organization_id),
  constraint hotel_group_analyses_request_fk foreign key (request_id, hotel_id, organization_id)
    references public.hotel_group_requests(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_group_analyses_proposal_check check (proposal in ('accept','negotiate','decline','insufficient'))
);
create index if not exists hotel_group_analyses_request_idx on public.hotel_group_analyses (request_id, created_at desc);
create index if not exists hotel_group_analyses_hotel_idx on public.hotel_group_analyses (hotel_id);
create index if not exists hotel_group_analyses_org_idx on public.hotel_group_analyses (organization_id);
create index if not exists hotel_group_analyses_created_by_idx on public.hotel_group_analyses (created_by);

create table if not exists public.hotel_group_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  request_id uuid not null,
  request_version integer not null,
  analysis_id uuid,
  action text not null,
  before_state jsonb,
  after_state jsonb not null,
  reason_text text,
  actor_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint hotel_group_events_request_fk foreign key (request_id, hotel_id, organization_id)
    references public.hotel_group_requests(id, hotel_id, organization_id) on delete cascade,
  constraint hotel_group_events_analysis_fk foreign key (analysis_id, request_id, hotel_id, organization_id)
    references public.hotel_group_analyses(id, request_id, hotel_id, organization_id) on delete cascade,
  constraint hotel_group_events_action_check check (action in ('created','updated','status_changed','decided')),
  constraint hotel_group_events_reason_check check (reason_text is null or char_length(reason_text) <= 500)
);
create index if not exists hotel_group_events_request_idx on public.hotel_group_events (request_id, created_at desc);
create index if not exists hotel_group_events_hotel_idx on public.hotel_group_events (hotel_id);
create index if not exists hotel_group_events_org_idx on public.hotel_group_events (organization_id);
create index if not exists hotel_group_events_analysis_idx on public.hotel_group_events (analysis_id);
create index if not exists hotel_group_events_actor_idx on public.hotel_group_events (actor_user_id);

-- Contrôle du bloc quel que soit le chemin d'écriture (RPC ou API REST directe).
create or replace function flowtym_private.check_group_request() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare b record; n integer := 0;
begin
  if jsonb_typeof(new.blocks) <> 'array' or jsonb_array_length(new.blocks) not between 1 and 1000 then
    raise exception 'Le bloc de chambres est vide ou trop long.' using errcode = '22023';
  end if;
  for b in select x.date, x.room_type_id, x.rooms from jsonb_to_recordset(new.blocks) as x(date date, room_type_id uuid, rooms integer) loop
    if b.date is null or b.date < new.arrival or b.date >= new.departure then
      raise exception 'Une nuit du bloc est hors du séjour.' using errcode = '22023';
    end if;
    if b.rooms is null or b.rooms < 1 or b.rooms > 5000 then
      raise exception 'Le nombre de chambres par nuit doit être un entier positif.' using errcode = '22023';
    end if;
    if b.room_type_id is not null and not exists (
      select 1 from public.hotel_room_types t where t.id = b.room_type_id and t.hotel_id = new.hotel_id) then
      raise exception 'Typologie inconnue pour cet hôtel.' using errcode = '22023';
    end if;
  end loop;
  if exists (select 1 from jsonb_to_recordset(new.blocks) as x(date date, room_type_id uuid) group by x.date, x.room_type_id having count(*) > 1) then
    raise exception 'Une nuit apparaît deux fois pour la même typologie.' using errcode = '22023';
  end if;
  select sum(s.r), max(s.r) into new.room_nights, new.peak_rooms from (
    select sum(x.rooms) as r from jsonb_to_recordset(new.blocks) as x(date date, rooms integer) group by x.date) s;
  if new.free_room_nights >= new.room_nights then
    raise exception 'Les nuitées gratuites doivent rester inférieures au total du bloc.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists hotel_group_requests_check on public.hotel_group_requests;
create trigger hotel_group_requests_check before insert or update on public.hotel_group_requests
  for each row execute function flowtym_private.check_group_request();

do $$
declare t text;
begin
  foreach t in array array['hotel_group_requests','hotel_group_analyses','hotel_group_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id) and %s = (select auth.uid()))',
      t || '_insert', t, case when t = 'hotel_group_events' then 'actor_user_id' else 'created_by' end);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
drop policy if exists hotel_group_requests_update on public.hotel_group_requests;
create policy hotel_group_requests_update on public.hotel_group_requests for update to authenticated
  using (flowtym_private.can_manage_hotel(hotel_id, organization_id))
  with check (flowtym_private.can_manage_hotel(hotel_id, organization_id));
grant update on public.hotel_group_requests to authenticated;

-- Création (p_id nul) ou modification d'un dossier. Une modification remet la décision à zéro.
create or replace function public.save_group_request(p_hotel_id uuid, p_id uuid, p_expected_version integer, p_payload jsonb, p_reason text default null)
returns public.hotel_group_requests
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  v_in public.hotel_group_requests := jsonb_populate_record(null::public.hotel_group_requests, p_payload);
  v_before public.hotel_group_requests;
  v_after public.hotel_group_requests;
  v_currency char(3);
begin
  select h.currency into v_currency from public.hotels h where h.id = p_hotel_id;
  if p_id is null then
    insert into public.hotel_group_requests(
      organization_id, hotel_id, name, reference, arrival, departure, blocks, currency, proposed_rate, free_room_nights, commission_pct,
      variable_cost_per_room, meals_revenue, meals_margin_pct, meeting_revenue, meeting_margin_pct, transient_distribution_pct,
      transient_ancillary_margin, max_negotiation_gap_pct, option_date, release_date, cutoff_date, deposit_terms, notes, in_pms, created_by, updated_by)
    values (v_org, p_hotel_id, btrim(v_in.name), v_in.reference, v_in.arrival, v_in.departure, v_in.blocks, coalesce(v_currency, 'EUR'), v_in.proposed_rate,
      coalesce(v_in.free_room_nights, 0), v_in.commission_pct, v_in.variable_cost_per_room, v_in.meals_revenue, v_in.meals_margin_pct,
      v_in.meeting_revenue, v_in.meeting_margin_pct, v_in.transient_distribution_pct, v_in.transient_ancillary_margin,
      coalesce(v_in.max_negotiation_gap_pct, 25), v_in.option_date, v_in.release_date, v_in.cutoff_date, v_in.deposit_terms, v_in.notes,
      coalesce(v_in.in_pms, false), v_uid, v_uid)
    returning * into v_after;
  else
    select * into v_before from public.hotel_group_requests where id = p_id and hotel_id = p_hotel_id for update;
    if not found then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
    if p_expected_version is null or v_before.version <> p_expected_version then raise exception 'VERSION_CONFLICT'; end if;
    if v_before.status in ('declined','lost','cancelled') then
      raise exception 'Dossier clos : rouvrez-le avant de le modifier.' using errcode = '22023';
    end if;
    update public.hotel_group_requests set
      name = btrim(v_in.name), reference = v_in.reference, arrival = v_in.arrival, departure = v_in.departure, blocks = v_in.blocks,
      proposed_rate = v_in.proposed_rate, free_room_nights = coalesce(v_in.free_room_nights, 0), commission_pct = v_in.commission_pct,
      variable_cost_per_room = v_in.variable_cost_per_room, meals_revenue = v_in.meals_revenue, meals_margin_pct = v_in.meals_margin_pct,
      meeting_revenue = v_in.meeting_revenue, meeting_margin_pct = v_in.meeting_margin_pct,
      transient_distribution_pct = v_in.transient_distribution_pct, transient_ancillary_margin = v_in.transient_ancillary_margin,
      max_negotiation_gap_pct = coalesce(v_in.max_negotiation_gap_pct, 25), option_date = v_in.option_date, release_date = v_in.release_date,
      cutoff_date = v_in.cutoff_date, deposit_terms = v_in.deposit_terms, notes = v_in.notes, in_pms = coalesce(v_in.in_pms, false),
      decision = null, decided_rate = null, decided_at = null, version = version + 1, inputs_version = inputs_version + 1, updated_by = v_uid, updated_at = now()
    where id = p_id returning * into v_after;
  end if;
  insert into public.hotel_group_events(organization_id, hotel_id, request_id, request_version, action, before_state, after_state, reason_text, actor_user_id)
  values (v_org, p_hotel_id, v_after.id, v_after.version, case when p_id is null then 'created' else 'updated' end,
    case when p_id is null then null else to_jsonb(v_before) end, to_jsonb(v_after), left(p_reason, 500), v_uid);
  return v_after;
end $$;

create or replace function public.change_group_status(p_hotel_id uuid, p_id uuid, p_expected_version integer, p_status text, p_reason text default null)
returns public.hotel_group_requests
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  v_before public.hotel_group_requests;
  v_after public.hotel_group_requests;
begin
  select * into v_before from public.hotel_group_requests where id = p_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
  if p_expected_version is null or v_before.version <> p_expected_version then raise exception 'VERSION_CONFLICT'; end if;
  if not (case v_before.status
    when 'inquiry' then p_status in ('offered','option','confirmed','declined','lost')
    when 'offered' then p_status in ('inquiry','option','confirmed','declined','lost')
    when 'option' then p_status in ('offered','confirmed','declined','lost')
    when 'confirmed' then p_status = 'cancelled'
    else p_status = 'inquiry' end) then
    raise exception 'Changement de statut impossible depuis ce statut.' using errcode = '22023';
  end if;
  if p_status = 'confirmed' and v_before.decision is distinct from 'accept' then
    raise exception 'Un groupe se confirme seulement après une décision « accepter » enregistrée sur la version en cours.' using errcode = '22023';
  end if;
  if (p_status in ('declined','lost','cancelled') or v_before.status in ('declined','lost','cancelled')) and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Un motif est obligatoire.' using errcode = '22023';
  end if;
  update public.hotel_group_requests set status = p_status, version = version + 1, updated_by = v_uid, updated_at = now(),
    -- Un dossier rouvert doit être décidé à nouveau.
    decision = case when p_status = 'inquiry' then null else decision end,
    decided_rate = case when p_status = 'inquiry' then null else decided_rate end,
    decided_at = case when p_status = 'inquiry' then null else decided_at end
  where id = p_id returning * into v_after;
  insert into public.hotel_group_events(organization_id, hotel_id, request_id, request_version, action, before_state, after_state, reason_text, actor_user_id)
  values (v_org, p_hotel_id, p_id, v_after.version, 'status_changed', to_jsonb(v_before), to_jsonb(v_after), left(p_reason, 500), v_uid);
  return v_after;
end $$;

-- Décision humaine, toujours rattachée à une analyse enregistrée de la version en cours.
create or replace function public.decide_group_request(p_hotel_id uuid, p_id uuid, p_expected_version integer, p_analysis_id uuid, p_decision text, p_rate numeric, p_reason text)
returns public.hotel_group_requests
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_uid uuid := (select auth.uid());
  v_before public.hotel_group_requests;
  v_after public.hotel_group_requests;
begin
  select * into v_before from public.hotel_group_requests where id = p_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'Dossier introuvable.' using errcode = '22023'; end if;
  if p_expected_version is null or v_before.version <> p_expected_version then raise exception 'VERSION_CONFLICT'; end if;
  if v_before.status not in ('inquiry','offered','option') then raise exception 'Ce dossier n''attend plus de décision.' using errcode = '22023'; end if;
  if p_decision is null or p_decision not in ('accept','negotiate','decline') then raise exception 'Décision inconnue.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Un motif est obligatoire.' using errcode = '22023'; end if;
  if p_decision <> 'decline' and (p_rate is null or p_rate <= 0) then raise exception 'Indiquez le tarif retenu.' using errcode = '22023'; end if;
  if not exists (select 1 from public.hotel_group_analyses a where a.id = p_analysis_id and a.request_id = p_id and a.inputs_version = v_before.inputs_version) then
    raise exception 'Aucune analyse enregistrée pour cette version du dossier : relancez l''analyse.' using errcode = '22023';
  end if;
  update public.hotel_group_requests set decision = p_decision, decided_rate = case when p_decision = 'decline' then null else p_rate end, decided_at = now(), version = version + 1,
    status = case when p_decision = 'decline' then 'declined' when status = 'inquiry' then 'offered' else status end,
    updated_by = v_uid, updated_at = now()
  where id = p_id returning * into v_after;
  insert into public.hotel_group_events(organization_id, hotel_id, request_id, request_version, analysis_id, action, before_state, after_state, reason_text, actor_user_id)
  values (v_org, p_hotel_id, p_id, v_after.version, p_analysis_id, 'decided', to_jsonb(v_before), to_jsonb(v_after), left(p_reason, 500), v_uid);
  return v_after;
end $$;

revoke all on function flowtym_private.check_group_request() from public, anon;
grant execute on function flowtym_private.check_group_request() to authenticated;
revoke all on function public.save_group_request(uuid, uuid, integer, jsonb, text), public.change_group_status(uuid, uuid, integer, text, text),
  public.decide_group_request(uuid, uuid, integer, uuid, text, numeric, text) from public, anon;
grant execute on function public.save_group_request(uuid, uuid, integer, jsonb, text), public.change_group_status(uuid, uuid, integer, text, text),
  public.decide_group_request(uuid, uuid, integer, uuid, text, numeric, text) to authenticated;
commit;
