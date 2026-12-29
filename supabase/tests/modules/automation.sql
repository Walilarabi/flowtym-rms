-- Automatisation : autopilot verrouillé (aal, rôle, prérequis), arrêt et reprise, immuabilité, simulation.
begin;
do $$
declare o uuid; o2 uuid; h uuid; hb uuid; rt uuid; rp uuid; rec uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'au-rm@test.invalid'), (vw, 'au-vw@test.invalid'), (rb, 'au-rb@test.invalid');
  insert into public.organizations(name, slug) values ('AU A', 'au-a') returning id into o;
  insert into public.organizations(name, slug) values ('AU B', 'au-b') returning id into o2;
  insert into public.hotels(organization_id, name, city, country) values (o, 'AU H1', 'Paris', 'FR') returning id into h;
  insert into public.hotels(organization_id, name, city, country) values (o2, 'AU HB', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, role) values (rm, o, 'au-rm@test.invalid', 'revenue_manager'), (vw, o, 'au-vw@test.invalid', 'analyst'), (rb, o2, 'au-rb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o, h, vw, 'viewer');
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (o, h, 'DBL', 'Double', 10) returning id into rt;
  insert into public.hotel_rate_plans(organization_id, hotel_id, code, name) values (o, h, 'BAR', 'BAR') returning id into rp;
  perform set_config('t.o', o::text, true), set_config('t.h', h::text, true), set_config('t.hb', hb::text, true), set_config('t.rt', rt::text, true), set_config('t.rp', rp::text, true),
          set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rb', rb::text, true);
end $$;
create function pg_temp.must_fail(p_sql text, p_label text, p_pattern text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ~* p_pattern or sqlstate ~ p_pattern then return; end if;
    raise exception '% : mauvais motif de refus (% %)', p_label, sqlstate, sqlerrm;
  end;
  raise exception '% : accepté à tort', p_label;
end $$;
create function pg_temp.login(p_who text, p_aal text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', current_setting('t.' || p_who), true), set_config('request.jwt.claims', json_build_object('sub', current_setting('t.' || p_who), 'aal', p_aal)::text, true);
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
set local role authenticated;

do $$
declare
  h uuid := current_setting('t.h')::uuid; o uuid := current_setting('t.o')::uuid; s public.hotel_automation_settings; r jsonb; run uuid; back uuid; n integer;
  g constant jsonb := '{"minRate":80,"maxRate":300,"maxChangePct":8,"maxCumulative24hPct":12,"minConfidence":70,"maxChangesPer24h":2,"maxDataAgeHours":24,"maxItemsPerRun":50}';
  item jsonb; chan jsonb;
begin
  -- aal1 : refusé avant tout le reste.
  perform pg_temp.login('rm', 'aal1');
  perform pg_temp.must_fail(format('select public.set_automation_mode(%L, ''autopilot'', 0, ''ACTIVER AU H1'')', h), 'aal1', 'MFA_REQUIRED');
  -- Observation et assistance ne demandent pas de second facteur.
  r := public.set_automation_mode(h, 'assistance', 0);
  if not (r->>'changed')::boolean then raise exception 'assistance refusée'; end if;
  -- Contournement direct de la table.
  perform pg_temp.must_fail(format('update public.hotel_automation_settings set mode = ''autopilot'' where hotel_id = %L', h), 'écriture directe aal1', 'MFA_REQUIRED');

  perform pg_temp.login('rm', 'aal2');
  perform pg_temp.must_fail(format('update public.hotel_automation_settings set mode = ''autopilot'' where hotel_id = %L', h), 'écriture directe aal2', 'AUTOPILOT_PREREQUISITES_MISSING');
  perform pg_temp.must_fail(format('select public.set_automation_mode(%L, ''autopilot'', 2, ''oui'')', h), 'confirmation', '22023');
  r := public.set_automation_mode(h, 'autopilot', 2, 'ACTIVER AU H1');
  if (r->>'changed')::boolean or jsonb_array_length(r->'missing') <> 3 or r->>'mode' <> 'assistance' then raise exception 'activation sans prérequis : %', r; end if;
  -- Tous les prérequis que l'hôtel peut remplir, plus une fausse connexion « en écriture » : toujours refusé.
  s := public.save_automation_guardrails(h, g, 2);
  insert into public.hotel_backtest_evaluations(organization_id, hotel_id, model_name, model_version, evaluated_from, evaluated_to, sample_count, wape, baseline_metrics, metrics_by_horizon, calibration, leakage_checks, created_by)
  values (o, h, 'test', '1', current_date - 60, current_date - 1, 60, 0.1, '{}', '{}', '{}', '{"ok":true}', current_setting('t.rm')::uuid);
  insert into public.integration_connections(organization_id, hotel_id, provider, connection_name, connection_status, settings) values (o, h, 'channel_manager', 'x', 'connected', '{"write_enabled":true}');
  r := public.set_automation_mode(h, 'autopilot', s.version, 'ACTIVER AU H1');
  if (r->>'changed')::boolean or jsonb_array_length(r->'missing') <> 1 or r->'missing'->0->>'code' <> 'write_channel' then raise exception 'canal d''écriture : %', r; end if;
  if (select mode from public.hotel_automation_settings where hotel_id = h) <> 'assistance' then raise exception 'mode modifié malgré le refus'; end if;
  if (select count(*) from public.hotel_automation_events where hotel_id = h and action = 'autopilot_refused') <> 2 then raise exception 'refus non journalisés'; end if;
  perform pg_temp.must_fail(format('select public.save_automation_guardrails(%L, ''{"minRate":80}'', %s)', h, s.version), 'garde-fous incomplets', '22023');
  perform pg_temp.must_fail(format('select public.save_automation_guardrails(%L, %L, 1)', h, g), 'version périmée', 'VERSION_CONFLICT');

  -- Simulation : enregistrement, conflit d'exécution, retour arrière unique, étiquette simulation imposée.
  item := jsonb_build_array(jsonb_build_object('room_type_id', current_setting('t.rt'), 'rate_plan_id', current_setting('t.rp'), 'stay_date', '2027-05-01', 'currency', 'EUR', 'previous_rate', 100, 'proposed_rate', 105, 'outcome', 'would_apply', 'channel_rate_after', 105, 'reconciliation', 'matched'));
  chan := jsonb_build_array(jsonb_build_object('room_type_id', current_setting('t.rt'), 'rate_plan_id', current_setting('t.rp'), 'stay_date', '2027-05-01', 'rate_amount', 105));
  run := public.record_automation_run(h, null, jsonb_build_object('kind', 'run', 'status', 'completed', 'guardrails', g, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb), item, chan);
  if (select rate_amount from public.hotel_simulated_channel_rates where hotel_id = h) <> 105 then raise exception 'canal simulé non écrit'; end if;
  perform pg_temp.must_fail(format('select public.record_automation_run(%L, null, %L, ''[]'', ''[]'')', h, jsonb_build_object('kind', 'run', 'status', 'completed', 'guardrails', g, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb)), 'exécution concurrente', 'VERSION_CONFLICT');
  perform pg_temp.must_fail(format('select public.record_automation_run(%L, %L, %L, ''[]'', ''[]'')', h, run, jsonb_build_object('kind', 'run', 'status', 'completed', 'guardrails', '{}'::jsonb, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb)), 'garde-fous différents', 'VERSION_CONFLICT');
  back := public.record_automation_run(h, run, jsonb_build_object('kind', 'rollback', 'parent_run_id', run, 'status', 'rolled_back', 'guardrails', g, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb), '[]', '[]');
  perform pg_temp.must_fail(format('select public.record_automation_run(%L, %L, %L, ''[]'', ''[]'')', h, back, jsonb_build_object('kind', 'rollback', 'parent_run_id', run, 'status', 'rolled_back', 'guardrails', g, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb)), 'double retour arrière', '23505');
  perform pg_temp.must_fail(format('insert into public.hotel_automation_runs(organization_id, hotel_id, simulation, kind, mode, status, guardrails, counts, reconciliation) values (%L, %L, false, ''run'', ''observation'', ''completed'', ''{}'', ''{}'', ''{}'')', o, h), 'exécution réelle', '23514');
  perform pg_temp.must_fail('update public.hotel_automation_runs set status = ''completed''', 'exécution modifiée', '42501');
  perform pg_temp.must_fail('delete from public.hotel_automation_run_items', 'journal effacé', '42501');
  perform pg_temp.must_fail('update public.hotel_automation_events set detail = ''{}''', 'audit modifié', '42501');
  perform pg_temp.must_fail('delete from public.hotel_automation_events', 'audit effacé', '42501');
  perform pg_temp.must_fail(format('insert into public.hotel_automation_events(organization_id, hotel_id, action) values (%L, %L, ''restart'')', o, h), 'audit forgé', '42501');
  if public.reset_simulated_channel(h) <> 1 then raise exception 'remise à zéro'; end if;

  -- Arrêt sans second facteur ; reprise avec.
  perform pg_temp.login('rm', 'aal1');
  s := public.automation_emergency_stop(h, 'Tarifs incohérents');
  if not s.emergency_stop then raise exception 'arrêt non pris en compte'; end if;
  perform pg_temp.must_fail(format('select public.automation_restart(%L, ''ok'')', h), 'reprise aal1', 'MFA_REQUIRED');
  perform pg_temp.must_fail(format('update public.hotel_automation_settings set emergency_stop = false where hotel_id = %L', h), 'reprise directe aal1', 'MFA_REQUIRED');
  perform pg_temp.must_fail(format('select public.record_automation_run(%L, %L, %L, %L, ''[]'')', h, back, jsonb_build_object('kind', 'run', 'status', 'completed', 'guardrails', g, 'counts', '{}'::jsonb, 'reconciliation', '{}'::jsonb), item), 'application pendant l''arrêt', 'VERSION_CONFLICT');
  perform pg_temp.login('rm', 'aal2');
  perform pg_temp.must_fail(format('select public.automation_restart(%L, '' '')', h), 'reprise sans motif', '22023');
  s := public.automation_restart(h, 'Source corrigée');
  if s.emergency_stop then raise exception 'reprise impossible'; end if;
  if not exists (select 1 from public.hotel_automation_events where hotel_id = h and action = 'restart' and detail->>'note' = 'Source corrigée') then raise exception 'reprise non journalisée'; end if;

  -- Lecteur, même en aal2.
  perform pg_temp.login('vw', 'aal2');
  if (select count(*) from public.hotel_automation_events) = 0 then raise exception 'lecteur : audit invisible'; end if;
  perform pg_temp.must_fail(format('select public.set_automation_mode(%L, ''autopilot'', 1, ''ACTIVER AU H1'')', h), 'lecteur active', 'SCOPE_FORBIDDEN');
  perform pg_temp.must_fail(format('select public.automation_emergency_stop(%L)', h), 'lecteur arrête', 'SCOPE_FORBIDDEN');
  update public.hotel_automation_settings set mode = 'observation'; get diagnostics n = row_count; if n <> 0 then raise exception 'lecteur modifie'; end if;
  -- Autre organisation.
  perform pg_temp.login('rb', 'aal2');
  if (select count(*) from public.hotel_automation_settings) + (select count(*) from public.hotel_automation_runs) + (select count(*) from public.hotel_automation_run_items) + (select count(*) from public.hotel_automation_events) <> 0 then raise exception 'fuite inter-organisations'; end if;
  perform pg_temp.must_fail(format('select public.automation_prerequisites(%L)', h), 'prérequis d''un autre hôtel', '42501');
  perform pg_temp.must_fail(format('select public.automation_emergency_stop(%L)', h), 'arrêt d''un autre hôtel', 'HOTEL');
end $$;
reset role;
set local role anon;
select pg_temp.must_fail('select * from public.hotel_automation_settings', 'anon lit', '42501');
select pg_temp.must_fail('select public.automation_emergency_stop(gen_random_uuid())', 'anon arrête', '42501');
reset role;
select 'AUTOMATION_OK';
rollback;
