-- Connecteurs : file, bail, relances, disjoncteur, idempotence, isolation, journal inaltérable.
begin;
do $$
declare o_a uuid; o_b uuid; h uuid; o uuid; n text; u uuid; r record;
begin
  insert into public.organizations(name, slug) values ('CN A', 'cn-a-' || gen_random_uuid()) returning id into o_a;
  insert into public.organizations(name, slug) values ('CN B', 'cn-b-' || gen_random_uuid()) returning id into o_b;
  for n, o in values ('a1', o_a), ('a2', o_a), ('b1', o_b) loop
    insert into public.hotels(organization_id, name, city, country) values (o, 'Hôtel ' || n, 'Paris', 'FR') returning id into h;
    perform set_config('t.' || n, h::text, true);
    insert into public.hotel_room_types(organization_id, hotel_id, code, name) values (o, h, 'DBL', 'Double') returning id into u;
    perform set_config('t.rt_' || n, u::text, true);
    insert into public.competitor_hotels(organization_id, hotel_id, competitor_name) values (o, h, 'Concurrent') returning id into u;
    perform set_config('t.c_' || n, u::text, true);
  end loop;
  for r in select * from (values ('rm_a', o_a, 'revenue_manager'), ('viewer', o_a, 'analyst'), ('rm_b', o_b, 'revenue_manager')) x(k, org, role) loop
    u := gen_random_uuid();
    insert into auth.users(id, email) values (u, r.k || '@cn.invalid');
    insert into public.users(id, organization_id, email, role) values (u, r.org, r.k || '@cn.invalid', r.role);
    perform set_config('t.' || r.k, u::text, true);
  end loop;
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o_a, current_setting('t.a1')::uuid, current_setting('t.viewer')::uuid, 'viewer');
  perform set_config('t.o_a', o_a::text, true);
end $$;

create function pg_temp.act(k text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.' || k), 'role', 'authenticated', 'aal', 'aal2')::text, true),
         set_config('request.jwt.claim.sub', current_setting('t.' || k), true);
$$;
create function pg_temp.refused(q text, state text, label text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlstate = state then return; end if;
    raise exception '% : % inattendu (%)', label, sqlstate, sqlerrm;
  end;
  raise exception '% : accepté à tort', label;
end $$;
create function pg_temp.status(j uuid) returns text language sql as $$ select status from public.connector_sync_jobs where id = j $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
select pg_temp.act('rm_a');
do $$
declare a1 uuid := current_setting('t.a1')::uuid; j jsonb; id1 uuid; id2 uuid; r public.connector_sync_jobs; n integer; k integer;
begin
  j := public.enqueue_connector_job(a1, 'mews', 'reservations', 'read', 'nominal', 'cle-0001', '{"a":1}');
  id1 := (j->>'id')::uuid; perform set_config('t.job', id1::text, true);
  if not (j->>'created')::boolean then raise exception 'création'; end if;
  if (public.enqueue_connector_job(a1, 'mews', 'reservations', 'read', 'nominal', 'cle-0001', '{"a":1}')->>'created')::boolean then raise exception 'doublon créé'; end if;
  perform pg_temp.refused(format('select public.enqueue_connector_job(%L,''mews'',''reservations'',''read'',''nominal'',''cle-0001'',''{"a":2}'')', a1), 'P0001', 'clé réutilisée');
  perform pg_temp.refused(format('select public.enqueue_connector_job(%L,''mews'',''reservations'',''write'',''nominal'',''cle-0002'',''{}'')', a1), '23514', 'écriture de réservations');
  perform pg_temp.refused(format('insert into public.connector_sync_jobs(organization_id,hotel_id,provider,flow,direction,mode,idempotency_key) values (%L,%L,''mews'',''rates'',''write'',''live'',''cle-live'')', current_setting('t.o_a'), a1), '23514', 'mode réel');

  select * into r from public.claim_connector_jobs(a1, 5, 60);
  if r.id <> id1 or r.attempts <> 1 or r.lease_token is null then raise exception 'réservation du job'; end if;
  select count(*) into n from public.claim_connector_jobs(a1, 5, 60); if n <> 0 then raise exception 'job pris deux fois'; end if;
  perform pg_temp.refused(format('select public.complete_connector_job(%L,%L,gen_random_uuid(),''succeeded'',null,null,null,null,false)', a1, id1), 'P0001', 'bail étranger');

  -- Trois pannes : deux relances, puis échec définitif et disjoncteur ouvert.
  for k in 1..3 loop
    perform public.complete_connector_job(a1, id1, r.lease_token, 'retry', null, '{"code":"UNAVAILABLE"}', 30, null, true);
    if k < 3 then
      if pg_temp.status(id1) <> 'retry_scheduled' then raise exception 'relance attendue'; end if;
      select count(*) into n from public.claim_connector_jobs(a1, 5, 60); if n <> 0 then raise exception 'délai non respecté'; end if;
      update public.connector_sync_jobs set next_attempt_at = now() where id = id1;
      select * into r from public.claim_connector_jobs(a1, 5, 60);
    end if;
  end loop;
  if pg_temp.status(id1) <> 'dead_letter' then raise exception 'échec définitif attendu : %', pg_temp.status(id1); end if;
  if (select open_until from public.connector_circuit_states where hotel_id = a1 and provider = 'mews') <= now() then raise exception 'disjoncteur fermé'; end if;

  id2 := (public.enqueue_connector_job(a1, 'mews', 'reservations', 'read', 'nominal', 'cle-0003', '{}')->>'id')::uuid;
  perform public.enqueue_connector_job(a1, 'mews', 'rates', 'read', 'nominal', 'cle-0004', '{}');
  select count(*) into n from public.claim_connector_jobs(a1, 5, 60); if n <> 0 then raise exception 'disjoncteur ignoré'; end if;
  perform public.enqueue_connector_job(a1, 'cloudbeds', 'rates', 'read', 'nominal', 'cle-0005', '{}');
  select count(*) into n from public.claim_connector_jobs(a1, 5, 60); if n <> 1 then raise exception 'un autre fournisseur doit passer'; end if;
  update public.connector_circuit_states set open_until = now() - interval '1 second' where provider = 'mews';
  select count(*) into n from public.claim_connector_jobs(a1, 5, 60); if n <> 1 then raise exception 'un seul essai attendu, % pris', n; end if;
  select * into r from public.connector_sync_jobs where hotel_id = a1 and provider = 'mews' and status = 'running';
  perform public.complete_connector_job(a1, r.id, r.lease_token, 'succeeded', '{"metrics":{"received":1}}', null, null, '{"modifiedSince":"x"}', false);
  if (select open_until from public.connector_circuit_states where hotel_id = a1 and provider = 'mews') is not null then raise exception 'disjoncteur non refermé'; end if;

  -- Bail expiré : repris une fois, puis échec définitif à la dernière tentative.
  select * into r from public.claim_connector_jobs(a1, 1, 60);
  update public.connector_sync_jobs set lease_until = now() - interval '1 second' where id = r.id;
  select count(*) into n from public.claim_connector_jobs(a1, 1, 60) x where x.id = r.id and x.attempts = 2; if n <> 1 then raise exception 'bail expiré non repris'; end if;
  update public.connector_sync_jobs set lease_until = now() - interval '1 second', attempts = max_attempts where id = r.id;
  select count(*) into n from public.claim_connector_jobs(a1, 1, 60) x where x.id = r.id; if n <> 0 or pg_temp.status(r.id) <> 'dead_letter' then raise exception 'job abandonné repris'; end if;

  perform public.requeue_connector_job(a1, id1);
  if pg_temp.status(id1) <> 'queued' then raise exception 'relance'; end if;
  perform pg_temp.refused(format('select public.requeue_connector_job(%L,%L)', a1, id1), '22023', 'relance d''un job en file');
  perform public.cancel_connector_job(a1, id1);
  perform pg_temp.refused(format('select public.cancel_connector_job(%L,%L)', a1, id1), '22023', 'double annulation');
  if (select count(*) from public.connector_sync_events where job_id = id1) <> 6 then raise exception 'journal : %', (select string_agg(kind, ',') from public.connector_sync_events where job_id = id1); end if;
  perform pg_temp.refused('update public.connector_sync_events set attempt = 9', '42501', 'journal modifiable');
  perform pg_temp.refused('delete from public.connector_sync_events', '42501', 'journal effaçable');
  perform pg_temp.refused('delete from public.connector_sync_jobs', '42501', 'job effaçable');
end $$;

select pg_temp.act('viewer');
do $$ declare a1 uuid := current_setting('t.a1')::uuid; n integer; begin
  if (select count(*) from public.connector_sync_jobs) = 0 then raise exception 'lecteur : lecture attendue'; end if;
  perform pg_temp.refused(format('select public.enqueue_connector_job(%L,''mews'',''rates'',''read'',''nominal'',''cle-lect'',''{}'')', a1), '42501', 'mise en file par un lecteur');
  perform pg_temp.refused(format('select * from public.claim_connector_jobs(%L)', a1), '42501', 'exécution par un lecteur');
  update public.connector_sync_jobs set status = 'cancelled'; get diagnostics n = row_count; if n <> 0 then raise exception 'lecteur a modifié'; end if;
end $$;

select pg_temp.act('rm_b');
do $$ begin
  if (select count(*) from public.connector_sync_jobs) + (select count(*) from public.connector_sync_events) + (select count(*) from public.connector_circuit_states) <> 0 then raise exception 'fuite entre organisations'; end if;
  perform pg_temp.refused(format('select * from public.claim_connector_jobs(%L)', current_setting('t.a1')), 'P0002', 'exécution inter-organisation');
  perform pg_temp.refused(format('select public.requeue_connector_job(%L,%L)', current_setting('t.b1'), current_setting('t.job')), '22023', 'job d''un autre hôtel');
end $$;
reset role;
set local role anon;
do $$ begin
  perform pg_temp.refused('select 1 from public.connector_sync_jobs', '42501', 'anon lit');
  perform pg_temp.refused('select public.cancel_connector_job(gen_random_uuid(), gen_random_uuid())', '42501', 'anon exécute');
end $$;
reset role;
select 'CONNECTORS_OK';
rollback;
