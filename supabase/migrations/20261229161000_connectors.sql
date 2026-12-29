-- Connecteurs PMS / CM (2026-12-29) : file de synchronisation, journal et disjoncteur. Additive.
-- NON appliquée à la base réelle. Une seule valeur de mode est admise : « simulation ». Un échange
-- réel exigera une migration dédiée, donc une revue. Le résultat d'une simulation reste dans le job :
-- aucune table métier de l'hôtel n'est écrite. Aucun secret ici : integration_connections ne porte
-- qu'une référence (vault: ou env:).
-- Retour arrière : supprimer les cinq fonctions puis les trois tables.
begin;

create table public.connector_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  provider text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  flow text not null check (flow in ('reservations','inventory','rates','restrictions','room_types','rate_plans','history')),
  direction text not null check (direction in ('read','write')),
  mode text not null default 'simulation' check (mode = 'simulation'),
  scenario text not null default 'nominal' check (scenario in ('nominal','rate_limited','outage','auth_refused','invalid_rows')),
  status text not null default 'queued' check (status in ('queued','running','retry_scheduled','succeeded','dead_letter','cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  request jsonb not null default '{}'::jsonb check (jsonb_typeof(request) = 'object' and pg_column_size(request) <= 262144),
  result jsonb check (pg_column_size(result) <= 1048576),
  last_error jsonb,
  cursor_after jsonb,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint connector_sync_jobs_write_flow_check check (direction = 'read' or flow in ('rates','restrictions')),
  constraint connector_sync_jobs_lease_check check ((status = 'running') = (lease_token is not null and lease_until is not null)),
  constraint connector_sync_jobs_scope_unique unique (id, hotel_id, organization_id),
  constraint connector_sync_jobs_idempotency_unique unique (hotel_id, idempotency_key),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index connector_sync_jobs_scope_idx on public.connector_sync_jobs (hotel_id, organization_id, created_at desc);
create index connector_sync_jobs_due_idx on public.connector_sync_jobs (hotel_id, next_attempt_at) where status in ('queued','retry_scheduled','running');
create index connector_sync_jobs_flow_idx on public.connector_sync_jobs (hotel_id, provider, flow, finished_at desc) where status = 'succeeded';
create index connector_sync_jobs_user_idx on public.connector_sync_jobs (created_by);

-- Journal en ajout seul : chaque mise en file, tentative, relance et annulation.
create table public.connector_sync_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  job_id uuid not null,
  kind text not null check (kind in ('enqueued','succeeded','retry_scheduled','dead_letter','requeued','cancelled')),
  attempt integer not null,
  detail jsonb not null default '{}'::jsonb,
  actor_user_id uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  foreign key (job_id, hotel_id, organization_id) references public.connector_sync_jobs(id, hotel_id, organization_id) on delete cascade
);
create index connector_sync_events_job_idx on public.connector_sync_events (job_id, created_at);
create index connector_sync_events_scope_idx on public.connector_sync_events (hotel_id, organization_id, created_at desc);
create index connector_sync_events_actor_idx on public.connector_sync_events (actor_user_id);

-- Disjoncteur par hôtel et fournisseur : 3 pannes de suite l'ouvrent 120 s, puis un seul essai.
create table public.connector_circuit_states (
  hotel_id uuid not null,
  organization_id uuid not null,
  provider text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  open_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (hotel_id, provider),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade
);
create index connector_circuit_states_scope_idx on public.connector_circuit_states (hotel_id, organization_id);

do $$
declare t text;
begin
  foreach t in array array['connector_sync_jobs','connector_sync_events','connector_circuit_states'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using (flowtym_private.can_access_hotel(hotel_id, organization_id))', t || '_select', t);
  end loop;
  foreach t in array array['connector_sync_jobs','connector_circuit_states'] loop
    execute format('grant update on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (flowtym_private.can_manage_hotel(hotel_id, organization_id)) with check (flowtym_private.can_manage_hotel(hotel_id, organization_id))', t || '_update', t);
  end loop;
end $$;
create policy connector_sync_events_insert on public.connector_sync_events for insert to authenticated
  with check (actor_user_id = (select auth.uid()) and flowtym_private.can_manage_hotel(hotel_id, organization_id));

-- Mise en file idempotente : même clé et même demande = même job ; même clé et demande différente = refus.
create function public.enqueue_connector_job(p_hotel_id uuid, p_provider text, p_flow text, p_direction text, p_scenario text, p_idempotency_key text, p_request jsonb, p_max_attempts integer default 3)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  v_job public.connector_sync_jobs; v_created boolean := true;
begin
  insert into public.connector_sync_jobs(organization_id, hotel_id, provider, flow, direction, scenario, idempotency_key, request, max_attempts, created_by)
  values (v_org, p_hotel_id, p_provider, p_flow, p_direction, p_scenario, p_idempotency_key, p_request, p_max_attempts, (select auth.uid()))
  on conflict (hotel_id, idempotency_key) do nothing returning * into v_job;
  if not found then
    v_created := false;
    select * into v_job from public.connector_sync_jobs where hotel_id = p_hotel_id and idempotency_key = p_idempotency_key;
    if (v_job.provider, v_job.flow, v_job.direction, v_job.scenario, v_job.request) is distinct from (p_provider, p_flow, p_direction, p_scenario, p_request) then
      raise exception 'IDEMPOTENCY_KEY_REUSED' using errcode = 'P0001';
    end if;
  else
    insert into public.connector_sync_events(organization_id, hotel_id, job_id, kind, attempt, actor_user_id) values (v_org, p_hotel_id, v_job.id, 'enqueued', 0, (select auth.uid()));
  end if;
  return jsonb_build_object('id', v_job.id, 'status', v_job.status, 'created', v_created);
end $$;

-- Réserve des jobs dus. « skip locked » : deux exécuteurs ne prennent jamais le même job.
create function public.claim_connector_jobs(p_hotel_id uuid, p_limit integer default 5, p_lease_seconds integer default 60)
returns setof public.connector_sync_jobs
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  r public.connector_sync_jobs; c public.connector_circuit_states;
begin
  if p_limit not between 1 and 50 or p_lease_seconds not between 5 and 900 then raise exception 'Paramètres de réservation invalides' using errcode = '22023'; end if;
  -- Exécuteur disparu à la dernière tentative : le job ne peut plus être repris.
  with lost as (
    update public.connector_sync_jobs set status = 'dead_letter', lease_token = null, lease_until = null, finished_at = now(), updated_at = now(),
      last_error = jsonb_build_object('code', 'LEASE_EXPIRED', 'message', 'Exécution interrompue sans réponse')
    where hotel_id = p_hotel_id and status = 'running' and lease_until < now() and attempts >= max_attempts returning id, attempts, last_error)
  insert into public.connector_sync_events(organization_id, hotel_id, job_id, kind, attempt, detail, actor_user_id)
  select v_org, p_hotel_id, id, 'dead_letter', attempts, last_error, (select auth.uid()) from lost;
  for r in
    select * from public.connector_sync_jobs j
    where j.hotel_id = p_hotel_id and ((j.status in ('queued','retry_scheduled') and j.next_attempt_at <= now()) or (j.status = 'running' and j.lease_until < now()))
      and not exists (select 1 from public.connector_circuit_states s where s.hotel_id = j.hotel_id and s.provider = j.provider and s.open_until > now())
    order by j.next_attempt_at, j.id limit p_limit for update of j skip locked
  loop
    select * into c from public.connector_circuit_states s where s.hotel_id = p_hotel_id and s.provider = r.provider for update;
    if found and c.open_until is not null then
      continue when c.open_until > now();
      -- Essai unique après ouverture : le disjoncteur reste ouvert pour les autres jobs le temps du bail.
      update public.connector_circuit_states set open_until = now() + make_interval(secs => p_lease_seconds), updated_at = now() where hotel_id = p_hotel_id and provider = r.provider;
    end if;
    update public.connector_sync_jobs set status = 'running', attempts = attempts + 1, lease_token = gen_random_uuid(), lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
      where id = r.id returning * into r;
    return next r;
  end loop;
end $$;

-- Clôt une tentative : job, journal et disjoncteur ensemble. p_outage : panne du fournisseur (compte pour le disjoncteur).
create function public.complete_connector_job(p_hotel_id uuid, p_job_id uuid, p_lease_token uuid, p_outcome text, p_result jsonb, p_error jsonb, p_retry_in_seconds integer, p_cursor_after jsonb, p_outage boolean)
returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare
  v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id);
  j public.connector_sync_jobs; v_status text;
begin
  if p_outcome not in ('succeeded','retry','dead_letter') then raise exception 'Issue inconnue' using errcode = '22023'; end if;
  select * into j from public.connector_sync_jobs where id = p_job_id and hotel_id = p_hotel_id for update;
  if not found or j.status <> 'running' or j.lease_token is distinct from p_lease_token then raise exception 'LEASE_LOST' using errcode = 'P0001'; end if;
  v_status := case when p_outcome = 'retry' and j.attempts < j.max_attempts then 'retry_scheduled' when p_outcome = 'succeeded' then 'succeeded' else 'dead_letter' end;
  update public.connector_sync_jobs set status = v_status, lease_token = null, lease_until = null, updated_at = now(),
    result = case when v_status = 'succeeded' then p_result else result end, last_error = case when v_status = 'succeeded' then null else p_error end,
    cursor_after = case when v_status = 'succeeded' then p_cursor_after else cursor_after end,
    next_attempt_at = case when v_status = 'retry_scheduled' then now() + make_interval(secs => greatest(1, least(coalesce(p_retry_in_seconds, 15), 86400))) else next_attempt_at end,
    finished_at = case when v_status = 'retry_scheduled' then null else now() end
  where id = p_job_id returning * into j;
  insert into public.connector_sync_events(organization_id, hotel_id, job_id, kind, attempt, detail, actor_user_id)
  values (v_org, p_hotel_id, p_job_id, v_status, j.attempts, coalesce(case when v_status = 'succeeded' then p_result->'metrics' else p_error end, '{}'::jsonb), (select auth.uid()));
  if p_outage then
    insert into public.connector_circuit_states as s (hotel_id, organization_id, provider, consecutive_failures) values (p_hotel_id, v_org, j.provider, 1)
    on conflict (hotel_id, provider) do update set consecutive_failures = s.consecutive_failures + 1, updated_at = now(),
      open_until = case when s.consecutive_failures + 1 >= 3 then now() + interval '120 seconds' else null end;
  else
    -- Le fournisseur a répondu : ce n'est pas une panne, même si la demande est refusée.
    update public.connector_circuit_states set consecutive_failures = 0, open_until = null, updated_at = now() where hotel_id = p_hotel_id and provider = j.provider;
  end if;
  return jsonb_build_object('id', j.id, 'status', j.status, 'nextAttemptAt', case when j.status = 'retry_scheduled' then j.next_attempt_at end);
end $$;

create function public.requeue_connector_job(p_hotel_id uuid, p_job_id uuid) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_attempts integer;
begin
  update public.connector_sync_jobs set status = 'queued', attempts = 0, next_attempt_at = now(), finished_at = null, updated_at = now()
    where id = p_job_id and hotel_id = p_hotel_id and status = 'dead_letter' returning attempts into v_attempts;
  if not found then raise exception 'Seul un job en échec définitif peut être relancé' using errcode = '22023'; end if;
  insert into public.connector_sync_events(organization_id, hotel_id, job_id, kind, attempt, actor_user_id) values (v_org, p_hotel_id, p_job_id, 'requeued', 0, (select auth.uid()));
  return jsonb_build_object('id', p_job_id, 'status', 'queued');
end $$;

create function public.cancel_connector_job(p_hotel_id uuid, p_job_id uuid) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public, flowtym_private as $$
declare v_org uuid := flowtym_private.require_hotel_manager(p_hotel_id); v_attempts integer;
begin
  update public.connector_sync_jobs set status = 'cancelled', finished_at = now(), updated_at = now()
    where id = p_job_id and hotel_id = p_hotel_id and status in ('queued','retry_scheduled','dead_letter') returning attempts into v_attempts;
  if not found then raise exception 'Ce job est terminé ou en cours : il ne peut pas être annulé' using errcode = '22023'; end if;
  insert into public.connector_sync_events(organization_id, hotel_id, job_id, kind, attempt, actor_user_id) values (v_org, p_hotel_id, p_job_id, 'cancelled', v_attempts, (select auth.uid()));
  return jsonb_build_object('id', p_job_id, 'status', 'cancelled');
end $$;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname in ('enqueue_connector_job','claim_connector_jobs','complete_connector_job','requeue_connector_job','cancel_connector_job') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
commit;
