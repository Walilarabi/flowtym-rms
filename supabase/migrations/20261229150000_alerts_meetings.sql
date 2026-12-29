-- Alertes et Revenue Meeting (2026-12-29). NON appliquée à la base réelle.
--  1. Alertes : réglages par hôtel, alertes dédoublonnées, journal des évaluations, historique
--     écrit par déclencheur (aucun compte applicatif ne peut y écrire ni l'effacer).
--  2. Réunions : photos de chiffres figées, décisions, plan d'actions, clôture immuable, addenda.
-- Retour arrière : supprimer les tables et fonctions créées ici (aucune table existante modifiée).
-- VERSION_CONFLICT porte le code P0001 et non 40001 : PostgREST rejoue sans fin une transaction 40001.
begin;

-- ---------------------------------------------------------------------------
-- 0. Équipe d'un hôtel : lecture minimale (nom, rôle) pour désigner un responsable.
--    SECURITY DEFINER car chacun ne lit que son propre profil ; le périmètre de
--    l'appelant est contrôlé en premier et l'e-mail n'est jamais renvoyé.
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.hotel_team_internal(p_hotel_id uuid)
returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = pg_catalog, public, flowtym_private as $$
  select u.id, coalesce(nullif(btrim(u.full_name), ''), 'Utilisateur sans nom'), u.role
  from public.hotels h
  join public.users u on u.role <> 'integration' and (
       (u.organization_id = h.organization_id and (u.role in ('admin','revenue_manager')
          or exists (select 1 from public.hotel_memberships m where m.hotel_id = h.id and m.user_id = u.id)))
    or (u.role = 'super_admin' and u.id = (select auth.uid())))
  where h.id = p_hotel_id and flowtym_private.can_access_hotel(h.id, h.organization_id)
  order by 2;
$$;
revoke all on function flowtym_private.hotel_team_internal(uuid) from public, anon;
grant execute on function flowtym_private.hotel_team_internal(uuid) to authenticated;

create or replace function public.list_hotel_team(p_hotel_id uuid)
returns table (id uuid, full_name text, role text)
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select * from flowtym_private.hotel_team_internal(p_hotel_id);
$$;
revoke all on function public.list_hotel_team(uuid) from public, anon;
grant execute on function public.list_hotel_team(uuid) to authenticated;

create or replace function flowtym_private.require_hotel_teammate(p_hotel_id uuid, p_user_id uuid) returns void
language plpgsql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if p_user_id is not null and not exists (select 1 from flowtym_private.hotel_team_internal(p_hotel_id) t where t.id = p_user_id) then
    raise exception 'La personne désignée n''a pas accès à cet hôtel' using errcode = '22023';
  end if;
end $$;
revoke all on function flowtym_private.require_hotel_teammate(uuid, uuid) from public, anon;
grant execute on function flowtym_private.require_hotel_teammate(uuid, uuid) to authenticated;

create or replace function flowtym_private.alert_priority_rank(p text) returns integer
language sql immutable set search_path = pg_catalog as $$
  select case p when 'critique' then 4 when 'haute' then 3 when 'moyenne' then 2 else 1 end;
$$;
revoke all on function flowtym_private.alert_priority_rank(text) from public, anon;
grant execute on function flowtym_private.alert_priority_rank(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Alertes
-- ---------------------------------------------------------------------------
create table public.hotel_alert_settings (
  hotel_id uuid primary key,
  organization_id uuid not null,
  thresholds jsonb not null default '{}'::jsonb check (jsonb_typeof(thresholds) = 'object' and length(thresholds::text) <= 8000),
  disabled_rules text[] not null default '{}',
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);

create table public.hotel_alerts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  rule_code text not null check (rule_code ~ '^[a-z_]{3,60}$'),
  dedupe_key text not null check (char_length(dedupe_key) between 3 and 160),
  priority text not null check (priority in ('critique','haute','moyenne','information')),
  score integer not null check (score between 0 and 100),
  score_parts jsonb not null default '[]'::jsonb,
  title text not null check (char_length(title) <= 200),
  summary text not null check (char_length(summary) <= 1000),
  stay_from date,
  stay_to date,
  facts jsonb not null default '[]'::jsonb,
  suggested_action text not null check (char_length(suggested_action) <= 500),
  target_tab text not null check (char_length(target_tab) <= 40),
  nature text not null check (nature in ('observed','computed','forecast')),
  source text not null check (char_length(source) <= 300),
  data_as_of timestamptz,
  status text not null default 'open' check (status in ('open','acknowledged','snoozed','resolved')),
  assigned_to uuid references public.users(id) on delete set null,
  snoozed_until timestamptz,
  resolved_at timestamptz,
  resolved_by uuid references public.users(id) on delete set null,
  resolution_kind text check (resolution_kind in ('manual','auto')),
  resolution_note text check (char_length(resolution_note) <= 2000),
  -- Après une résolution manuelle : instant où la situation a réellement disparu. Tant qu'il est
  -- nul, la même situation ne recrée pas d'alerte, sauf si sa priorité augmente.
  condition_cleared_at timestamptz,
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  occurrences integer not null default 1,
  version integer not null default 1,
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  unique (id, hotel_id, organization_id),
  check (stay_from is null or stay_to is null or stay_from <= stay_to),
  check ((status = 'snoozed') = (snoozed_until is not null)),
  check ((status = 'resolved') = (resolved_at is not null and resolution_kind is not null))
);
create unique index hotel_alerts_active_key on public.hotel_alerts (hotel_id, dedupe_key) where status <> 'resolved';
create index hotel_alerts_list_idx on public.hotel_alerts (hotel_id, status, score desc);
create index hotel_alerts_org_idx on public.hotel_alerts (organization_id);
create index hotel_alerts_assigned_idx on public.hotel_alerts (assigned_to) where assigned_to is not null;
create index hotel_alerts_resolved_by_idx on public.hotel_alerts (resolved_by) where resolved_by is not null;

-- Historique : rempli uniquement par le déclencheur ci-dessous.
create table public.hotel_alert_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  alert_id uuid not null,
  action text not null check (action in ('created','reopened','acknowledged','assigned','unassigned','snoozed','resolved','auto_resolved','priority_changed','note')),
  origin text not null check (origin in ('user','evaluation')),
  actor_user_id uuid references public.users(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (alert_id, hotel_id, organization_id) references public.hotel_alerts(id, hotel_id, organization_id) on delete cascade
);
create index hotel_alert_events_alert_idx on public.hotel_alert_events (alert_id, created_at);
create index hotel_alert_events_hotel_idx on public.hotel_alert_events (hotel_id, organization_id);
create index hotel_alert_events_actor_idx on public.hotel_alert_events (actor_user_id);

-- Journal des évaluations : quand, avec quelles règles, et ce qui n'a pas pu être évalué.
create table public.hotel_alert_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  evaluated_at timestamptz not null default now(),
  actor_user_id uuid references public.users(id) on delete set null,
  evaluated_rules text[] not null,
  unavailable jsonb not null default '[]'::jsonb,
  counts jsonb not null,
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_alert_runs_hotel_idx on public.hotel_alert_runs (hotel_id, evaluated_at desc);
create index hotel_alert_runs_org_idx on public.hotel_alert_runs (organization_id);
create index hotel_alert_runs_actor_idx on public.hotel_alert_runs (actor_user_id);

create or replace function flowtym_private.guard_hotel_alert() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if tg_op = 'UPDATE' and old.status = 'resolved'
     and (to_jsonb(new) - 'condition_cleared_at') is distinct from (to_jsonb(old) - 'condition_cleared_at')
     -- la suppression d'un compte met ces références à nul
     and (to_jsonb(new) - 'condition_cleared_at' - 'resolved_by' - 'assigned_to') is distinct from (to_jsonb(old) - 'condition_cleared_at' - 'resolved_by' - 'assigned_to') then
    raise exception 'Une alerte résolue ne se modifie plus' using errcode = '22023';
  end if;
  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) then
    perform flowtym_private.require_hotel_teammate(new.hotel_id, new.assigned_to);
  end if;
  return new;
end $$;
create trigger hotel_alerts_guard before insert or update on public.hotel_alerts
  for each row execute function flowtym_private.guard_hotel_alert();

create or replace function flowtym_private.journal_hotel_alert() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_origin text := case when current_setting('flowtym.alert_origin', true) = 'evaluation' then 'evaluation' else 'user' end;
  v_note text := nullif(current_setting('flowtym.alert_note', true), '');
  v_actions text[] := '{}';
  v_details jsonb[] := '{}';
  i integer;
begin
  if tg_op = 'INSERT' then
    v_actions := array['created']; v_details := array[jsonb_build_object('priority', new.priority, 'score', new.score)];
  else
    if new.status is distinct from old.status or new.snoozed_until is distinct from old.snoozed_until then
      v_actions := v_actions || case new.status when 'open' then 'reopened' when 'resolved'
        then case new.resolution_kind when 'auto' then 'auto_resolved' else 'resolved' end else new.status end;
      v_details := v_details || jsonb_strip_nulls(jsonb_build_object('from', old.status, 'to', new.status, 'snoozed_until', new.snoozed_until));
    end if;
    if new.assigned_to is distinct from old.assigned_to then
      v_actions := v_actions || case when new.assigned_to is null then 'unassigned' else 'assigned' end;
      v_details := v_details || jsonb_build_object('from', old.assigned_to, 'to', new.assigned_to);
    end if;
    if new.priority is distinct from old.priority then
      v_actions := v_actions || 'priority_changed'::text;
      v_details := v_details || jsonb_build_object('from', old.priority, 'to', new.priority, 'score', new.score);
    end if;
    if cardinality(v_actions) = 0 and v_note is not null then
      v_actions := array['note']; v_details := array['{}'::jsonb];
    end if;
  end if;
  for i in 1 .. cardinality(v_actions) loop
    insert into public.hotel_alert_events(organization_id, hotel_id, alert_id, action, origin, actor_user_id, detail, note)
    values (new.organization_id, new.hotel_id, new.id, v_actions[i], v_origin, (select auth.uid()), v_details[i], case when i = 1 then v_note end);
  end loop;
  return null;
end $$;
revoke all on function flowtym_private.guard_hotel_alert(), flowtym_private.journal_hotel_alert() from public, anon;
create trigger hotel_alerts_journal after insert or update on public.hotel_alerts
  for each row execute function flowtym_private.journal_hotel_alert();

-- Réglages : l'historique va dans le journal des paramètres déjà utilisé par l'hôtel.
create or replace function public.save_hotel_alert_settings(p_hotel_id uuid, p_thresholds jsonb, p_disabled_rules text[], p_version integer)
returns public.hotel_alert_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_old public.hotel_alert_settings; v_new public.hotel_alert_settings;
begin
  select * into v_old from public.hotel_alert_settings where hotel_id = p_hotel_id for update;
  if coalesce(v_old.version, 0) <> coalesce(p_version, 0) then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  insert into public.hotel_alert_settings(hotel_id, organization_id, thresholds, disabled_rules, updated_by)
  values (p_hotel_id, v_org, p_thresholds, coalesce(p_disabled_rules, '{}'), (select auth.uid()))
  on conflict (hotel_id) do update set thresholds = excluded.thresholds, disabled_rules = excluded.disabled_rules,
    updated_by = excluded.updated_by, updated_at = now(), version = hotel_alert_settings.version + 1
  returning * into v_new;
  insert into public.hotel_settings_audit_logs(organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state)
  values (v_org, p_hotel_id, (select auth.uid()), case when v_old.hotel_id is null then 'create' else 'update' end, 'hotel_alert_settings', p_hotel_id, to_jsonb(v_old), to_jsonb(v_new));
  return v_new;
end $$;

-- Synchronise le résultat d'une évaluation : idempotent, une seule alerte active par situation.
-- Seules les règles réellement évaluées peuvent résoudre une alerte : une source muette ne vaut
-- jamais « tout va bien ».
create or replace function public.sync_hotel_alerts(p_hotel_id uuid, p_evaluated_rules text[], p_alerts jsonb, p_unavailable jsonb)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  x jsonb; v public.hotel_alerts; v_keys text[] := '{}'; v_worse boolean;
  n_new integer := 0; n_upd integer := 0; n_sup integer := 0; n_auto integer := 0;
begin
  if jsonb_typeof(p_alerts) is distinct from 'array' or jsonb_array_length(p_alerts) > 500 then
    raise exception 'Lot d''alertes invalide' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel_alerts:' || p_hotel_id::text, 0));
  perform set_config('flowtym.alert_origin', 'evaluation', true);
  for x in select value from jsonb_array_elements(p_alerts) loop
    if not (x->>'rule_code' = any (p_evaluated_rules)) then raise exception 'Alerte d''une règle non évaluée' using errcode = '22023'; end if;
    v_keys := v_keys || (x->>'dedupe_key');
    select * into v from public.hotel_alerts where hotel_id = p_hotel_id and dedupe_key = x->>'dedupe_key' and status <> 'resolved' for update;
    if found then
      v_worse := flowtym_private.alert_priority_rank(x->>'priority') > flowtym_private.alert_priority_rank(v.priority);
      update public.hotel_alerts set
        priority = x->>'priority', score = (x->>'score')::integer, score_parts = x->'score_parts', title = x->>'title', summary = x->>'summary',
        stay_from = (x->>'stay_from')::date, stay_to = (x->>'stay_to')::date, facts = x->'facts', suggested_action = x->>'suggested_action',
        target_tab = x->>'target_tab', nature = x->>'nature', source = x->>'source', data_as_of = (x->>'data_as_of')::timestamptz,
        last_detected_at = now(), occurrences = v.occurrences + 1,
        -- Une aggravation ou la fin d'une mise en pause ramène l'alerte dans la file.
        status = case when v_worse or (v.status = 'snoozed' and v.snoozed_until <= now()) then 'open' else v.status end,
        snoozed_until = case when v_worse or v.snoozed_until <= now() then null else v.snoozed_until end,
        version = v.version + case when v_worse or v.snoozed_until <= now() then 1 else 0 end
      where id = v.id;
      n_upd := n_upd + 1;
    elsif exists (select 1 from public.hotel_alerts r where r.hotel_id = p_hotel_id and r.dedupe_key = x->>'dedupe_key'
                    and r.status = 'resolved' and r.resolution_kind = 'manual' and r.condition_cleared_at is null
                    and flowtym_private.alert_priority_rank(r.priority) >= flowtym_private.alert_priority_rank(x->>'priority')) then
      n_sup := n_sup + 1;
    else
      insert into public.hotel_alerts(organization_id, hotel_id, rule_code, dedupe_key, priority, score, score_parts, title, summary, stay_from, stay_to,
        facts, suggested_action, target_tab, nature, source, data_as_of)
      values (v_org, p_hotel_id, x->>'rule_code', x->>'dedupe_key', x->>'priority', (x->>'score')::integer, x->'score_parts', x->>'title', x->>'summary',
        (x->>'stay_from')::date, (x->>'stay_to')::date, x->'facts', x->>'suggested_action', x->>'target_tab', x->>'nature', x->>'source', (x->>'data_as_of')::timestamptz);
      n_new := n_new + 1;
    end if;
  end loop;
  update public.hotel_alerts set status = 'resolved', resolved_at = now(), resolution_kind = 'auto', snoozed_until = null, condition_cleared_at = now(),
    resolution_note = 'La situation n''est plus détectée.', version = version + 1
  where hotel_id = p_hotel_id and status <> 'resolved' and rule_code = any (p_evaluated_rules) and dedupe_key <> all (v_keys);
  get diagnostics n_auto = row_count;
  update public.hotel_alerts set condition_cleared_at = now()
  where hotel_id = p_hotel_id and status = 'resolved' and condition_cleared_at is null and rule_code = any (p_evaluated_rules) and dedupe_key <> all (v_keys);
  perform set_config('flowtym.alert_origin', '', true);
  insert into public.hotel_alert_runs(organization_id, hotel_id, actor_user_id, evaluated_rules, unavailable, counts)
  values (v_org, p_hotel_id, (select auth.uid()), p_evaluated_rules, coalesce(p_unavailable, '[]'::jsonb),
    jsonb_build_object('created', n_new, 'updated', n_upd, 'autoResolved', n_auto, 'keptResolved', n_sup));
  return jsonb_build_object('created', n_new, 'updated', n_upd, 'autoResolved', n_auto, 'keptResolved', n_sup);
end $$;

create or replace function public.act_on_hotel_alert(
  p_hotel_id uuid, p_alert_id uuid, p_action text, p_version integer, p_assignee uuid default null, p_snoozed_until timestamptz default null, p_note text default null
) returns public.hotel_alerts
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_alerts;
begin
  perform flowtym_private.require_hotel_manager(p_hotel_id);
  if char_length(p_note) > 2000 then raise exception 'Note trop longue (2 000 caractères maximum)' using errcode = '22023'; end if;
  select * into v from public.hotel_alerts where id = p_alert_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if v.version <> p_version then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  if v.status = 'resolved' then raise exception 'Une alerte résolue ne se modifie plus' using errcode = '22023'; end if;
  perform set_config('flowtym.alert_note', coalesce(btrim(p_note), ''), true);
  if p_action = 'acknowledge' then
    update public.hotel_alerts set status = 'acknowledged', snoozed_until = null, version = version + 1 where id = v.id returning * into v;
  elsif p_action = 'reopen' then
    update public.hotel_alerts set status = 'open', snoozed_until = null, version = version + 1 where id = v.id returning * into v;
  elsif p_action = 'assign' then
    update public.hotel_alerts set assigned_to = p_assignee, version = version + 1 where id = v.id returning * into v;
  elsif p_action = 'snooze' then
    if p_snoozed_until is null or p_snoozed_until <= now() or p_snoozed_until > now() + interval '60 days' then
      raise exception 'La mise en pause doit finir dans les 60 jours à venir' using errcode = '22023';
    end if;
    update public.hotel_alerts set status = 'snoozed', snoozed_until = p_snoozed_until, version = version + 1 where id = v.id returning * into v;
  elsif p_action = 'resolve' then
    if coalesce(btrim(p_note), '') = '' then raise exception 'Une note de résolution est obligatoire' using errcode = '22023'; end if;
    update public.hotel_alerts set status = 'resolved', snoozed_until = null, resolved_at = now(), resolved_by = (select auth.uid()),
      resolution_kind = 'manual', resolution_note = btrim(p_note), version = version + 1 where id = v.id returning * into v;
  elsif p_action = 'note' then
    if coalesce(btrim(p_note), '') = '' then raise exception 'La note est vide' using errcode = '22023'; end if;
    update public.hotel_alerts set version = version + 1 where id = v.id returning * into v;
  else
    raise exception 'Action inconnue' using errcode = '22023';
  end if;
  perform set_config('flowtym.alert_note', '', true);
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Revenue Meeting
-- ---------------------------------------------------------------------------
create table public.hotel_revenue_meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  cadence text not null check (cadence in ('daily','weekly','monthly')),
  meeting_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  participants text check (char_length(participants) <= 500),
  notes text check (char_length(notes) <= 20000),
  status text not null default 'draft' check (status in ('draft','prepared','closed')),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_by uuid references public.users(id) on delete set null,
  closed_at timestamptz,
  -- Décisions, actions et photo telles qu'elles étaient à la clôture : base du compte rendu.
  closing_record jsonb,
  version integer not null default 1,
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  unique (id, hotel_id, organization_id),
  unique (hotel_id, cadence, meeting_date),
  check ((status = 'closed') = (closed_at is not null and closing_record is not null))
);
create index hotel_revenue_meetings_org_idx on public.hotel_revenue_meetings (organization_id);
create index hotel_revenue_meetings_created_by_idx on public.hotel_revenue_meetings (created_by);
create index hotel_revenue_meetings_closed_by_idx on public.hotel_revenue_meetings (closed_by);

-- Chaque préparation ajoute une photo ; aucune n'est jamais modifiée. La plus récente fait foi.
create table public.hotel_meeting_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  meeting_id uuid not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and length(snapshot::text) <= 400000),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (meeting_id, hotel_id, organization_id) references public.hotel_revenue_meetings(id, hotel_id, organization_id) on delete cascade
);
create index hotel_meeting_snapshots_meeting_idx on public.hotel_meeting_snapshots (meeting_id, created_at desc);
create index hotel_meeting_snapshots_hotel_idx on public.hotel_meeting_snapshots (hotel_id, organization_id);
create index hotel_meeting_snapshots_created_by_idx on public.hotel_meeting_snapshots (created_by);

create table public.hotel_meeting_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  meeting_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  detail text check (char_length(detail) <= 2000),
  owner_user_id uuid references public.users(id) on delete set null,
  due_date date,
  -- Toujours une hypothèse : jamais présenté comme un effet mesuré.
  expected_impact text check (char_length(expected_impact) <= 500),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (meeting_id, hotel_id, organization_id) references public.hotel_revenue_meetings(id, hotel_id, organization_id) on delete cascade
);
create index hotel_meeting_decisions_meeting_idx on public.hotel_meeting_decisions (meeting_id, created_at);
create index hotel_meeting_decisions_hotel_idx on public.hotel_meeting_decisions (hotel_id, organization_id);
create index hotel_meeting_decisions_owner_idx on public.hotel_meeting_decisions (owner_user_id);
create index hotel_meeting_decisions_created_by_idx on public.hotel_meeting_decisions (created_by);

create table public.hotel_meeting_actions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  meeting_id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  owner_user_id uuid references public.users(id) on delete set null,
  due_date date,
  status text not null default 'todo' check (status in ('todo','in_progress','done','cancelled')),
  progress_note text check (char_length(progress_note) <= 1000),
  completed_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (meeting_id, hotel_id, organization_id) references public.hotel_revenue_meetings(id, hotel_id, organization_id) on delete cascade
);
create index hotel_meeting_actions_meeting_idx on public.hotel_meeting_actions (meeting_id, created_at);
create index hotel_meeting_actions_hotel_idx on public.hotel_meeting_actions (hotel_id, organization_id, status);
create index hotel_meeting_actions_owner_idx on public.hotel_meeting_actions (owner_user_id);
create index hotel_meeting_actions_created_by_idx on public.hotel_meeting_actions (created_by);

create table public.hotel_meeting_addenda (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  meeting_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (meeting_id, hotel_id, organization_id) references public.hotel_revenue_meetings(id, hotel_id, organization_id) on delete cascade
);
create index hotel_meeting_addenda_meeting_idx on public.hotel_meeting_addenda (meeting_id, created_at);
create index hotel_meeting_addenda_hotel_idx on public.hotel_meeting_addenda (hotel_id, organization_id);
create index hotel_meeting_addenda_created_by_idx on public.hotel_meeting_addenda (created_by);

create table public.hotel_meeting_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  meeting_id uuid not null,
  entity text not null,
  action text not null check (action in ('insert','update','delete')),
  before_state jsonb,
  after_state jsonb,
  actor_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (meeting_id, hotel_id, organization_id) references public.hotel_revenue_meetings(id, hotel_id, organization_id) on delete cascade
);
create index hotel_meeting_events_meeting_idx on public.hotel_meeting_events (meeting_id, created_at);
create index hotel_meeting_events_hotel_idx on public.hotel_meeting_events (hotel_id, organization_id);
create index hotel_meeting_events_actor_idx on public.hotel_meeting_events (actor_user_id);

-- Réunion : version, clôture construite par la base (jamais par l'appelant), puis immuable.
create or replace function flowtym_private.guard_revenue_meeting() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.closed_at := null; new.closed_by := null; new.closing_record := null; new.version := 1; new.created_by := (select auth.uid());
    return new;
  end if;
  if old.status = 'closed' then
    if (to_jsonb(new) - 'closed_by' - 'created_by') is distinct from (to_jsonb(old) - 'closed_by' - 'created_by') or (select auth.uid()) is not null then
      raise exception 'Réunion clôturée : ajoutez un addendum' using errcode = '22023';
    end if;
    return new;
  end if;
  if (new.id, new.hotel_id, new.organization_id, new.created_at) is distinct from (old.id, old.hotel_id, old.organization_id, old.created_at) then
    raise exception 'Identité de la réunion non modifiable' using errcode = '22023';
  end if;
  new.version := old.version + 1; new.updated_at := now(); new.created_by := old.created_by;
  if new.status = 'closed' then
    if not exists (select 1 from public.hotel_meeting_snapshots s where s.meeting_id = new.id) then
      raise exception 'Préparez l''ordre du jour avant de clôturer' using errcode = '22023';
    end if;
    new.closed_at := now(); new.closed_by := (select auth.uid());
    new.closing_record := jsonb_build_object(
      'snapshot_id', (select s.id from public.hotel_meeting_snapshots s where s.meeting_id = new.id order by s.created_at desc limit 1),
      'decisions', coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at) from public.hotel_meeting_decisions d where d.meeting_id = new.id), '[]'::jsonb),
      'actions', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.hotel_meeting_actions a where a.meeting_id = new.id), '[]'::jsonb));
  else
    new.closed_at := null; new.closed_by := null; new.closing_record := null;
  end if;
  return new;
end $$;
create trigger hotel_revenue_meetings_guard before insert or update on public.hotel_revenue_meetings
  for each row execute function flowtym_private.guard_revenue_meeting();

-- Éléments d'une réunion. Le verrou partagé sur la réunion interdit d'ajouter une décision
-- pendant qu'une clôture est en cours.
create or replace function flowtym_private.guard_meeting_child() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_status text; r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  select m.status into v_status from public.hotel_revenue_meetings m where m.id = (r->>'meeting_id')::uuid for share;
  if v_status is null then
    if tg_op = 'DELETE' then return old; end if; -- suppression en cascade de l'hôtel
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if tg_op = 'INSERT' then new.created_by := (select auth.uid()); end if;
  if tg_table_name = 'hotel_meeting_addenda' then
    if v_status <> 'closed' then raise exception 'Un addendum ne concerne qu''une réunion clôturée' using errcode = '22023'; end if;
    return new;
  end if;
  if tg_table_name = 'hotel_meeting_actions' and tg_op = 'UPDATE' then
    if (new.id, new.meeting_id, new.hotel_id, new.organization_id, new.created_at) is distinct from (old.id, old.meeting_id, old.hotel_id, old.organization_id, old.created_at)
       or (v_status = 'closed' and new.title is distinct from old.title) then
      raise exception 'Réunion clôturée : seul le suivi de l''action peut évoluer' using errcode = '22023';
    end if;
    new.version := old.version + 1; new.updated_at := now();
    new.completed_at := case when new.status = 'done' then coalesce(old.completed_at, now()) end;
  elsif v_status = 'closed' then
    raise exception 'Réunion clôturée : ajoutez un addendum' using errcode = '22023';
  end if;
  if tg_table_name = 'hotel_meeting_actions' and tg_op = 'INSERT' then
    new.version := 1; new.completed_at := case when new.status = 'done' then now() end;
  end if;
  if tg_table_name in ('hotel_meeting_actions','hotel_meeting_decisions') and tg_op <> 'DELETE' and r->>'owner_user_id' is not null
     and (tg_op = 'INSERT' or r->>'owner_user_id' is distinct from to_jsonb(old)->>'owner_user_id') then
    perform flowtym_private.require_hotel_teammate((r->>'hotel_id')::uuid, (r->>'owner_user_id')::uuid);
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function flowtym_private.journal_meeting() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare
  o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) - 'closing_record' - 'snapshot' end;
  n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) - 'closing_record' - 'snapshot' end;
  r jsonb := coalesce(n, o); v_meeting uuid := coalesce(r->>'meeting_id', r->>'id')::uuid;
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.hotel_revenue_meetings m where m.id = v_meeting) then return null; end if;
  insert into public.hotel_meeting_events(organization_id, hotel_id, meeting_id, entity, action, before_state, after_state, actor_user_id)
  values ((r->>'organization_id')::uuid, (r->>'hotel_id')::uuid, v_meeting, tg_table_name, lower(tg_op), o, n, (select auth.uid()));
  return null;
end $$;
revoke all on function flowtym_private.guard_revenue_meeting(), flowtym_private.guard_meeting_child(), flowtym_private.journal_meeting() from public, anon;

create trigger hotel_revenue_meetings_journal after insert or update on public.hotel_revenue_meetings for each row execute function flowtym_private.journal_meeting();
do $$
declare t text;
begin
  foreach t in array array['hotel_meeting_snapshots','hotel_meeting_decisions','hotel_meeting_actions','hotel_meeting_addenda'] loop
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function flowtym_private.guard_meeting_child()', t || '_guard', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function flowtym_private.journal_meeting()', t || '_journal', t);
  end loop;
end $$;

-- Préparation : ajoute la photo et passe la réunion à « prête », dans la même transaction.
create or replace function public.prepare_revenue_meeting(p_hotel_id uuid, p_meeting_id uuid, p_version integer, p_snapshot jsonb)
returns public.hotel_revenue_meetings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v public.hotel_revenue_meetings;
begin
  select * into v from public.hotel_revenue_meetings where id = p_meeting_id and hotel_id = p_hotel_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if v.version <> p_version then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  insert into public.hotel_meeting_snapshots(organization_id, hotel_id, meeting_id, snapshot) values (v_org, p_hotel_id, p_meeting_id, p_snapshot);
  update public.hotel_revenue_meetings set status = 'prepared' where id = p_meeting_id returning * into v;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Droits et RLS
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  writable constant jsonb := '{"hotel_alert_settings":"insert, update","hotel_alerts":"insert, update","hotel_alert_runs":"insert",
    "hotel_revenue_meetings":"insert, update","hotel_meeting_snapshots":"insert","hotel_meeting_decisions":"insert, delete",
    "hotel_meeting_actions":"insert, update","hotel_meeting_addenda":"insert","hotel_alert_events":"","hotel_meeting_events":""}'::jsonb;
begin
  for t in select jsonb_object_keys(writable) loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
    if writable->>t <> '' then execute format('grant %s on public.%I to authenticated', writable->>t, t); end if;
    if writable->>t like '%insert%' then
      execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
    end if;
    if writable->>t like '%update%' then
      execute format('create policy %I on public.%I for update to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_update', t);
    end if;
    if writable->>t like '%delete%' then
      execute format('create policy %I on public.%I for delete to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_delete', t);
    end if;
  end loop;
end $$;

revoke all on function public.save_hotel_alert_settings(uuid, jsonb, text[], integer), public.sync_hotel_alerts(uuid, text[], jsonb, jsonb),
  public.act_on_hotel_alert(uuid, uuid, text, integer, uuid, timestamptz, text), public.prepare_revenue_meeting(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.save_hotel_alert_settings(uuid, jsonb, text[], integer), public.sync_hotel_alerts(uuid, text[], jsonb, jsonb),
  public.act_on_hotel_alert(uuid, uuid, text, integer, uuid, timestamptz, text), public.prepare_revenue_meeting(uuid, uuid, integer, jsonb) to authenticated;

commit;
