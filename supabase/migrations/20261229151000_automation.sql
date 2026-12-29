-- Automatisation tarifaire (2026-12-29). NON appliquée à la base réelle.
-- Trois modes par hôtel : observation (défaut), assistance, autopilot. L'autopilot est verrouillé
-- par la base : second facteur, confirmation saisie et prérequis tous réunis. Aucun canal
-- d'écriture n'existe dans ce produit : la liste des fournisseurs capables d'écrire est vide,
-- donc l'activation est refusée. Seule une migration peut étendre cette liste.
-- Les exécutions enregistrées ici sont des SIMULATIONS : aucun tarif n'est transmis.
-- Retour arrière : supprimer les objets créés ici (aucune table existante modifiée).
-- VERSION_CONFLICT porte le code P0001 et non 40001 : PostgREST rejoue sans fin une transaction 40001.
begin;

create table public.hotel_automation_settings (
  hotel_id uuid primary key,
  organization_id uuid not null,
  mode text not null default 'observation' check (mode in ('observation','assistance','autopilot')),
  guardrails jsonb not null default '{}'::jsonb check (jsonb_typeof(guardrails) = 'object' and length(guardrails::text) <= 20000),
  guardrails_confirmed_at timestamptz,
  emergency_stop boolean not null default false,
  emergency_stop_reason text check (char_length(emergency_stop_reason) <= 500),
  emergency_stop_at timestamptz,
  emergency_stop_by uuid references public.users(id) on delete set null,
  version integer not null default 1,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);

create table public.hotel_automation_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  action text not null check (action in ('settings_created','mode_changed','guardrails_changed','emergency_stop','restart','autopilot_refused','simulation_run','simulation_rollback','decisions_accepted','simulated_channel_reset')),
  detail jsonb not null default '{}'::jsonb,
  actor_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index hotel_automation_events_hotel_idx on public.hotel_automation_events (hotel_id, created_at desc);
create index hotel_automation_events_org_idx on public.hotel_automation_events (organization_id);
create index hotel_automation_events_actor_idx on public.hotel_automation_events (actor_user_id);

create table public.hotel_automation_runs (
  id uuid primary key default gen_random_uuid(),
  sequence bigint generated always as identity,
  organization_id uuid not null,
  hotel_id uuid not null,
  simulation boolean not null default true check (simulation),
  kind text not null check (kind in ('run','rollback')),
  parent_run_id uuid,
  mode text not null check (mode in ('observation','assistance','autopilot')),
  status text not null check (status in ('completed','rolled_back','rollback_partial')),
  guardrails jsonb not null,
  counts jsonb not null,
  reconciliation jsonb not null,
  actor_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  unique (id, hotel_id, organization_id),
  foreign key (parent_run_id, hotel_id, organization_id) references public.hotel_automation_runs(id, hotel_id, organization_id) on delete cascade,
  check ((kind = 'rollback') = (parent_run_id is not null))
);
create unique index hotel_automation_runs_one_rollback on public.hotel_automation_runs (parent_run_id) where parent_run_id is not null;
create index hotel_automation_runs_hotel_idx on public.hotel_automation_runs (hotel_id, sequence desc);
create index hotel_automation_runs_org_idx on public.hotel_automation_runs (organization_id);
create index hotel_automation_runs_actor_idx on public.hotel_automation_runs (actor_user_id);

create unique index if not exists daily_rate_intelligence_id_hotel_org_uidx on public.daily_rate_intelligence (id, hotel_id, organization_id);
create table public.hotel_automation_run_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  run_id uuid not null,
  recommendation_id uuid,
  room_type_id uuid not null,
  rate_plan_id uuid not null,
  stay_date date not null,
  currency char(3) not null,
  previous_rate numeric(12,2),
  proposed_rate numeric(12,2),
  outcome text not null check (outcome in ('would_apply','blocked','unchanged','restored','restore_conflict')),
  rules jsonb not null default '[]'::jsonb,
  -- Relecture du canal simulé après écriture.
  channel_rate_after numeric(12,2),
  reconciliation text not null check (reconciliation in ('not_applicable','matched','mismatch','rolled_back')),
  foreign key (recommendation_id, hotel_id, organization_id) references public.daily_rate_intelligence(id, hotel_id, organization_id) on delete set null (recommendation_id),
  foreign key (run_id, hotel_id, organization_id) references public.hotel_automation_runs(id, hotel_id, organization_id) on delete cascade,
  foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  foreign key (rate_plan_id, hotel_id, organization_id) references public.hotel_rate_plans(id, hotel_id, organization_id) on delete cascade
);
create index hotel_automation_run_items_run_idx on public.hotel_automation_run_items (run_id, stay_date);
create index hotel_automation_run_items_hotel_idx on public.hotel_automation_run_items (hotel_id, organization_id);
create index hotel_automation_run_items_reco_idx on public.hotel_automation_run_items (recommendation_id);
create index hotel_automation_run_items_room_idx on public.hotel_automation_run_items (room_type_id);
create index hotel_automation_run_items_plan_idx on public.hotel_automation_run_items (rate_plan_id);

-- Canal SIMULÉ : aucun lien avec un PMS ou un channel manager.
create table public.hotel_simulated_channel_rates (
  hotel_id uuid not null,
  organization_id uuid not null,
  room_type_id uuid not null,
  rate_plan_id uuid not null,
  stay_date date not null,
  simulation boolean not null default true check (simulation),
  rate_amount numeric(12,2) not null check (rate_amount > 0 and rate_amount < 100000),
  last_run_id uuid not null,
  updated_at timestamptz not null default now(),
  primary key (hotel_id, room_type_id, rate_plan_id, stay_date),
  foreign key (room_type_id, hotel_id, organization_id) references public.hotel_room_types(id, hotel_id, organization_id) on delete cascade,
  foreign key (rate_plan_id, hotel_id, organization_id) references public.hotel_rate_plans(id, hotel_id, organization_id) on delete cascade,
  foreign key (last_run_id, hotel_id, organization_id) references public.hotel_automation_runs(id, hotel_id, organization_id) on delete cascade
);
create index hotel_simulated_channel_rates_org_idx on public.hotel_simulated_channel_rates (organization_id);
create index hotel_simulated_channel_rates_room_idx on public.hotel_simulated_channel_rates (room_type_id);
create index hotel_simulated_channel_rates_plan_idx on public.hotel_simulated_channel_rates (rate_plan_id);
create index hotel_simulated_channel_rates_run_idx on public.hotel_simulated_channel_rates (last_run_id);
comment on table public.hotel_simulated_channel_rates is 'SIMULATION : canal fictif pour tester écriture, rapprochement et retour arrière. Rien n''est transmis.';

-- ---------------------------------------------------------------------------
-- Prérequis de l'autopilot
-- ---------------------------------------------------------------------------
-- Fournisseurs pour lesquels le produit possède un adaptateur d'ÉCRITURE recetté. Aucun à ce jour.
create or replace function flowtym_private.write_capable_providers() returns text[]
language sql immutable set search_path = pg_catalog as $$ select '{}'::text[]; $$;
revoke all on function flowtym_private.write_capable_providers() from public, anon;
grant execute on function flowtym_private.write_capable_providers() to authenticated;

create or replace function flowtym_private.guardrails_complete(g jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
begin
  -- Une clé absente donne NULL : compté comme incomplet, jamais comme valide.
  return coalesce((g->>'minRate')::numeric > 0 and (g->>'maxRate')::numeric > (g->>'minRate')::numeric
    and (g->>'maxChangePct')::numeric between 0.1 and 50 and (g->>'maxCumulative24hPct')::numeric between 0.1 and 50
    and (g->>'minConfidence')::numeric between 0 and 100 and (g->>'maxChangesPer24h')::numeric between 1 and 24
    and (g->>'maxItemsPerRun')::numeric between 1 and 2000 and (g->>'maxDataAgeHours')::numeric between 1 and 168, false);
exception when others then return false;
end $$;
revoke all on function flowtym_private.guardrails_complete(jsonb) from public, anon;
grant execute on function flowtym_private.guardrails_complete(jsonb) to authenticated;

create or replace function public.automation_prerequisites(p_hotel_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  s public.hotel_automation_settings; b public.hotel_backtest_evaluations;
  v_channel boolean; v_model boolean; v_rails boolean;
begin
  if not exists (select 1 from public.hotels h where h.id = p_hotel_id and flowtym_private.can_access_hotel(h.id, h.organization_id)) then
    raise exception 'HOTEL_SCOPE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into s from public.hotel_automation_settings where hotel_id = p_hotel_id;
  v_channel := exists (select 1 from public.integration_connections c where c.hotel_id = p_hotel_id and c.connection_status = 'connected'
                         and c.provider = any (flowtym_private.write_capable_providers()));
  select * into b from public.hotel_backtest_evaluations e
   where e.hotel_id = p_hotel_id and e.evaluated_at > now() - interval '90 days' and e.sample_count >= 30 and e.wape is not null and e.wape <= 0.25
     and not exists (select 1 from jsonb_each(case when jsonb_typeof(e.leakage_checks) = 'object' then e.leakage_checks else '{}'::jsonb end) l where l.value = 'false'::jsonb)
   order by e.evaluated_at desc limit 1;
  v_model := b.id is not null;
  v_rails := s.guardrails_confirmed_at is not null and flowtym_private.guardrails_complete(s.guardrails);
  return jsonb_build_array(
    jsonb_build_object('code', 'write_channel', 'ok', v_channel, 'label', 'Canal de distribution connecté en écriture',
      'detail', case when v_channel then 'Connexion en écriture active.' when cardinality(flowtym_private.write_capable_providers()) = 0
        then 'Ce produit ne possède aujourd''hui aucun connecteur capable d''écrire un tarif dans un PMS ou un channel manager.'
        else 'Aucune connexion active vers un fournisseur capable d''écrire un tarif.' end),
    jsonb_build_object('code', 'validated_model', 'ok', v_model, 'label', 'Modèle de prévision validé sur cet hôtel',
      'detail', case when v_model then format('Évaluation du %s : %s nuits, erreur WAPE %s %%.', to_char(b.evaluated_at, 'DD/MM/YYYY'), b.sample_count, replace(round(b.wape * 100, 1)::text, '.', ','))
        else 'Il faut une évaluation de moins de 90 jours, sur 30 nuits ou plus, avec une erreur WAPE de 25 % au maximum et aucun contrôle anti-fuite en échec.' end),
    jsonb_build_object('code', 'guardrails', 'ok', v_rails, 'label', 'Garde-fous enregistrés et complets',
      'detail', case when v_rails then format('Confirmés le %s.', to_char(s.guardrails_confirmed_at, 'DD/MM/YYYY')) else 'Enregistrez les bornes, variations, cumul, confiance, fréquence et volume maximum.' end),
    jsonb_build_object('code', 'no_emergency_stop', 'ok', not coalesce(s.emergency_stop, false), 'label', 'Aucun arrêt d''urgence en cours',
      'detail', case when coalesce(s.emergency_stop, false) then 'L''arrêt d''urgence est enclenché.' else 'Aucun arrêt enclenché.' end));
end $$;

-- Verrou de dernier niveau : vaut aussi pour une écriture directe dans la table.
create or replace function flowtym_private.guard_automation_settings() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_missing text;
begin
  if new.mode = 'autopilot' and (tg_op = 'INSERT' or old.mode <> 'autopilot') then
    perform flowtym_private.require_aal2();
    select string_agg(p->>'label', ' ; ') into v_missing from jsonb_array_elements(public.automation_prerequisites(new.hotel_id)) p where (p->>'ok')::boolean is not true;
    if v_missing is not null or tg_op = 'INSERT' then
      raise exception 'AUTOPILOT_PREREQUISITES_MISSING : %', coalesce(v_missing, 'garde-fous') using errcode = '22023';
    end if;
  end if;
  if new.guardrails_confirmed_at is not null and not flowtym_private.guardrails_complete(new.guardrails) then
    raise exception 'Garde-fous incomplets ou hors limites' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    if old.emergency_stop and not new.emergency_stop then perform flowtym_private.require_aal2(); end if;
    if old.mode = 'autopilot' and new.mode = 'autopilot' and new.guardrails is distinct from old.guardrails then perform flowtym_private.require_aal2(); end if;
    new.version := old.version + 1;
  end if;
  if new.emergency_stop and new.mode = 'autopilot' then new.mode := 'observation'; end if;
  new.updated_by := (select auth.uid()); new.updated_at := now();
  return new;
end $$;
create trigger hotel_automation_settings_guard before insert or update on public.hotel_automation_settings
  for each row execute function flowtym_private.guard_automation_settings();

create or replace function flowtym_private.journal_automation() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
begin
  if tg_table_name = 'hotel_automation_runs' then
    insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
    values (new.organization_id, new.hotel_id, case new.kind when 'run' then 'simulation_run' else 'simulation_rollback' end,
      jsonb_build_object('run_id', new.id, 'status', new.status, 'counts', new.counts), (select auth.uid()));
    return null;
  end if;
  if tg_op = 'INSERT' then
    insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
    values (new.organization_id, new.hotel_id, 'settings_created', jsonb_build_object('mode', new.mode, 'guardrails', new.guardrails), (select auth.uid()));
  end if;
  if new.emergency_stop and (tg_op = 'INSERT' or not old.emergency_stop) then
    insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
    values (new.organization_id, new.hotel_id, 'emergency_stop', jsonb_build_object('reason', new.emergency_stop_reason), (select auth.uid()));
  end if;
  if tg_op = 'UPDATE' then
    if old.emergency_stop and not new.emergency_stop then
      insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
      values (new.organization_id, new.hotel_id, 'restart', jsonb_build_object('note', nullif(current_setting('flowtym.automation_note', true), '')), (select auth.uid()));
    end if;
    if new.mode is distinct from old.mode then
      insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
      values (new.organization_id, new.hotel_id, 'mode_changed', jsonb_build_object('from', old.mode, 'to', new.mode), (select auth.uid()));
    end if;
    if new.guardrails is distinct from old.guardrails then
      insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id)
      values (new.organization_id, new.hotel_id, 'guardrails_changed', jsonb_build_object('from', old.guardrails, 'to', new.guardrails), (select auth.uid()));
    end if;
  end if;
  return null;
end $$;
create trigger hotel_automation_settings_journal after insert or update on public.hotel_automation_settings
  for each row execute function flowtym_private.journal_automation();
create trigger hotel_automation_runs_journal after insert on public.hotel_automation_runs
  for each row execute function flowtym_private.journal_automation();

-- Faits qui ne changent aucune ligne de réglage (refus d'activation, décisions validées en lot).
create or replace function flowtym_private.log_automation_fact(p_hotel_id uuid, p_action text, p_detail jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
begin
  if p_action not in ('autopilot_refused','decisions_accepted','simulated_channel_reset') then raise exception 'Action inconnue' using errcode = '22023'; end if;
  insert into public.hotel_automation_events(organization_id, hotel_id, action, detail, actor_user_id) values (v_org, p_hotel_id, p_action, p_detail, (select auth.uid()));
end $$;
revoke all on function flowtym_private.guard_automation_settings(), flowtym_private.journal_automation(), flowtym_private.log_automation_fact(uuid, text, jsonb) from public, anon;
grant execute on function flowtym_private.log_automation_fact(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------------
create or replace function flowtym_private.lock_automation_settings(p_hotel_id uuid, p_version integer) returns public.hotel_automation_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v public.hotel_automation_settings;
begin
  insert into public.hotel_automation_settings(hotel_id, organization_id) values (p_hotel_id, v_org) on conflict (hotel_id) do nothing;
  select * into v from public.hotel_automation_settings where hotel_id = p_hotel_id for update;
  -- Version 0 = « aucun réglage lu » : valable seulement si la ligne vient d'être créée.
  if p_version is not null and v.version <> greatest(p_version, 1) then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  return v;
end $$;
revoke all on function flowtym_private.lock_automation_settings(uuid, integer) from public, anon;
grant execute on function flowtym_private.lock_automation_settings(uuid, integer) to authenticated;

create or replace function public.save_automation_guardrails(p_hotel_id uuid, p_guardrails jsonb, p_version integer)
returns public.hotel_automation_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_automation_settings := flowtym_private.lock_automation_settings(p_hotel_id, p_version);
begin
  update public.hotel_automation_settings set guardrails = p_guardrails, guardrails_confirmed_at = now() where hotel_id = p_hotel_id returning * into v;
  return v;
end $$;

-- Renvoie {changed, missing}. Un refus est journalisé (une exception annulerait la trace).
create or replace function public.set_automation_mode(p_hotel_id uuid, p_mode text, p_version integer, p_confirmation text default null) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_automation_settings; v_missing jsonb; v_name text;
begin
  perform flowtym_private.require_hotel_manager(p_hotel_id);
  if p_mode not in ('observation','assistance','autopilot') then raise exception 'Mode inconnu' using errcode = '22023'; end if;
  if p_mode = 'autopilot' then
    perform flowtym_private.require_aal2();
    select h.name into v_name from public.hotels h where h.id = p_hotel_id;
    if p_confirmation is distinct from 'ACTIVER ' || v_name then raise exception 'Confirmation incorrecte : saisissez exactement « ACTIVER % »', v_name using errcode = '22023'; end if;
  end if;
  v := flowtym_private.lock_automation_settings(p_hotel_id, p_version);
  if p_mode = 'autopilot' then
    select coalesce(jsonb_agg(p), '[]'::jsonb) into v_missing from jsonb_array_elements(public.automation_prerequisites(p_hotel_id)) p where (p->>'ok')::boolean is not true;
    if jsonb_array_length(v_missing) > 0 then
      perform flowtym_private.log_automation_fact(p_hotel_id, 'autopilot_refused', jsonb_build_object('missing', v_missing));
      return jsonb_build_object('changed', false, 'mode', v.mode, 'missing', v_missing);
    end if;
  end if;
  update public.hotel_automation_settings set mode = p_mode where hotel_id = p_hotel_id returning * into v;
  return jsonb_build_object('changed', true, 'mode', v.mode, 'missing', '[]'::jsonb);
end $$;

-- Arrêt : tout gestionnaire, sans second facteur ni version, pour ne jamais retarder un arrêt.
create or replace function public.automation_emergency_stop(p_hotel_id uuid, p_reason text default null) returns public.hotel_automation_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_automation_settings := flowtym_private.lock_automation_settings(p_hotel_id, null);
begin
  if v.emergency_stop then return v; end if;
  update public.hotel_automation_settings set emergency_stop = true, emergency_stop_at = now(), emergency_stop_by = (select auth.uid()),
    emergency_stop_reason = left(nullif(btrim(p_reason), ''), 500) where hotel_id = p_hotel_id returning * into v;
  return v;
end $$;

create or replace function public.automation_restart(p_hotel_id uuid, p_note text) returns public.hotel_automation_settings
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v public.hotel_automation_settings;
begin
  perform flowtym_private.require_hotel_manager(p_hotel_id);
  perform flowtym_private.require_aal2();
  if coalesce(btrim(p_note), '') = '' then raise exception 'Indiquez pourquoi l''automatisation peut reprendre' using errcode = '22023'; end if;
  v := flowtym_private.lock_automation_settings(p_hotel_id, null);
  perform set_config('flowtym.automation_note', left(p_note, 500), true);
  update public.hotel_automation_settings set emergency_stop = false, emergency_stop_at = null, emergency_stop_by = null, emergency_stop_reason = null
    where hotel_id = p_hotel_id returning * into v;
  perform set_config('flowtym.automation_note', '', true);
  return v;
end $$;

-- Enregistre une simulation. p_expected_last_run : dernière exécution lue par l'appelant ; si une
-- autre s'est glissée entre-temps, les limites cumulées calculées ne valent plus : conflit.
create or replace function public.record_automation_run(p_hotel_id uuid, p_expected_last_run uuid, p_run jsonb, p_items jsonb, p_channel jsonb) returns uuid
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid; v_id uuid; v_last uuid; v_settings public.hotel_automation_settings;
begin
  v_settings := flowtym_private.lock_automation_settings(p_hotel_id, null); v_org := v_settings.organization_id;
  select r.id into v_last from public.hotel_automation_runs r where r.hotel_id = p_hotel_id order by r.sequence desc limit 1;
  if v_last is distinct from p_expected_last_run then raise exception 'VERSION_CONFLICT' using errcode = 'P0001'; end if;
  -- Garde-fous modifiés ou arrêt enclenché pendant le calcul : le résultat n'est plus valable.
  if p_run->>'kind' = 'run' and (v_settings.guardrails is distinct from p_run->'guardrails'
     or (v_settings.emergency_stop and exists (select 1 from jsonb_array_elements(p_items) i where i->>'outcome' = 'would_apply'))) then
    raise exception 'VERSION_CONFLICT' using errcode = 'P0001';
  end if;
  insert into public.hotel_automation_runs(organization_id, hotel_id, kind, parent_run_id, mode, status, guardrails, counts, reconciliation, actor_user_id)
  values (v_org, p_hotel_id, p_run->>'kind', (p_run->>'parent_run_id')::uuid, v_settings.mode, p_run->>'status', p_run->'guardrails', p_run->'counts', p_run->'reconciliation', (select auth.uid()))
  returning id into v_id;
  insert into public.hotel_automation_run_items(organization_id, hotel_id, run_id, recommendation_id, room_type_id, rate_plan_id, stay_date, currency,
    previous_rate, proposed_rate, outcome, rules, channel_rate_after, reconciliation)
  select v_org, p_hotel_id, v_id, x.recommendation_id, x.room_type_id, x.rate_plan_id, x.stay_date, x.currency, x.previous_rate, x.proposed_rate, x.outcome,
    coalesce(x.rules, '[]'::jsonb), x.channel_rate_after, x.reconciliation
  from jsonb_to_recordset(p_items) as x(recommendation_id uuid, room_type_id uuid, rate_plan_id uuid, stay_date date, currency text, previous_rate numeric,
    proposed_rate numeric, outcome text, rules jsonb, channel_rate_after numeric, reconciliation text);
  insert into public.hotel_simulated_channel_rates(hotel_id, organization_id, room_type_id, rate_plan_id, stay_date, rate_amount, last_run_id)
  select p_hotel_id, v_org, c.room_type_id, c.rate_plan_id, c.stay_date, c.rate_amount, v_id
  from jsonb_to_recordset(p_channel) as c(room_type_id uuid, rate_plan_id uuid, stay_date date, rate_amount numeric)
  on conflict (hotel_id, room_type_id, rate_plan_id, stay_date) do update set rate_amount = excluded.rate_amount, last_run_id = excluded.last_run_id, updated_at = now();
  return v_id;
end $$;

create or replace function public.reset_simulated_channel(p_hotel_id uuid) returns integer
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare n integer;
begin
  perform flowtym_private.require_hotel_manager(p_hotel_id);
  delete from public.hotel_simulated_channel_rates where hotel_id = p_hotel_id;
  get diagnostics n = row_count;
  perform flowtym_private.log_automation_fact(p_hotel_id, 'simulated_channel_reset', jsonb_build_object('rates', n));
  return n;
end $$;

create or replace function public.log_automation_acceptance(p_hotel_id uuid, p_detail jsonb) returns void
language sql security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select flowtym_private.log_automation_fact(p_hotel_id, 'decisions_accepted', p_detail);
$$;

-- ---------------------------------------------------------------------------
-- Droits et RLS
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  writable constant jsonb := '{"hotel_automation_settings":"insert, update","hotel_automation_events":"","hotel_automation_runs":"insert",
    "hotel_automation_run_items":"insert","hotel_simulated_channel_rates":"insert, update, delete"}'::jsonb;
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
revoke all on function public.automation_prerequisites(uuid), public.save_automation_guardrails(uuid, jsonb, integer), public.set_automation_mode(uuid, text, integer, text),
  public.automation_emergency_stop(uuid, text), public.automation_restart(uuid, text), public.record_automation_run(uuid, uuid, jsonb, jsonb, jsonb),
  public.log_automation_acceptance(uuid, jsonb), public.reset_simulated_channel(uuid) from public, anon;
grant execute on function public.automation_prerequisites(uuid), public.save_automation_guardrails(uuid, jsonb, integer), public.set_automation_mode(uuid, text, integer, text),
  public.automation_emergency_stop(uuid, text), public.automation_restart(uuid, text), public.record_automation_run(uuid, uuid, jsonb, jsonb, jsonb),
  public.log_automation_acceptance(uuid, jsonb), public.reset_simulated_channel(uuid) to authenticated;

commit;
