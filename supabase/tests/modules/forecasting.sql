-- Prévisions émises : isolation, droits, ajout seul, unicité par jour, contraintes. Tout est annulé.
begin;
do $$
declare a uuid; b uuid; h1 uuid; h2 uuid; hb uuid; rm uuid := gen_random_uuid(); lec uuid := gen_random_uuid(); rmb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'f-rm@test.invalid'), (lec, 'f-lec@test.invalid'), (rmb, 'f-rmb@test.invalid');
  insert into public.organizations(name, slug) values ('F A', 'f-a-' || gen_random_uuid()) returning id into a;
  insert into public.organizations(name, slug) values ('F B', 'f-b-' || gen_random_uuid()) returning id into b;
  insert into public.hotels(organization_id, name, city, country) values (a, 'F1', 'Paris', 'FR') returning id into h1;
  insert into public.hotels(organization_id, name, city, country) values (a, 'F2', 'Paris', 'FR') returning id into h2;
  insert into public.hotels(organization_id, name, city, country) values (b, 'FB', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, role) values (rm, a, 'f-rm@test.invalid', 'revenue_manager'), (lec, a, 'f-lec@test.invalid', 'analyst'), (rmb, b, 'f-rmb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (a, h1, lec, 'viewer');
  perform set_config('t.org', a::text, true), set_config('t.h1', h1::text, true), set_config('t.h2', h2::text, true), set_config('t.hb', hb::text, true),
    set_config('t.rm', rm::text, true), set_config('t.lec', lec::text, true), set_config('t.rmb', rmb::text, true),
    set_config('t.day', (select (now() at time zone timezone)::date::text from public.hotels where id = h1), true);
end $$;

create function pg_temp.issue(h uuid, v text, d date, over jsonb default '{}') returns table (issue_id uuid, created boolean) language sql as $$
  select * from public.issue_demand_forecast(h, jsonb_build_object('origin_date', d, 'model_version', v, 'horizon_start', d, 'horizon_end', d + 1, 'history_nights', 900),
    jsonb_build_array(jsonb_build_object('stay_date', d, 'capacity', 40, 'rooms_otb', 10, 'p10', 20, 'p50', 25, 'p90', 30, 'model', 'ensemble', 'interval_basis', 'backtest') || over,
      jsonb_build_object('stay_date', d + 1, 'capacity', 40, 'reason', 'motif')))
$$;
create function pg_temp.refused(q text, label text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlstate in ('42601','42703','42P01','42883','22P02') then raise exception 'TEST MAL ÉCRIT (%) : % %', label, sqlstate, sqlerrm; end if;
    return;
  end;
  raise exception 'ACCEPTÉ À TORT : %', label;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;
set local role authenticated;

do $$
declare h uuid := current_setting('t.h1')::uuid; d date := current_setting('t.day')::date; r record; r2 record; n integer; o uuid := current_setting('t.org')::uuid;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  select * into r from pg_temp.issue(h, 'v1', d);
  if not r.created then raise exception 'première émission'; end if;
  select * into r2 from pg_temp.issue(h, 'v1', d, '{"p50": 29}');
  if r2.created or r2.issue_id <> r.issue_id then raise exception 'idempotence'; end if;
  select count(*) into n from public.demand_forecast_issue_nights where issue_id = r.issue_id;
  if n <> 2 then raise exception 'nuits : %', n; end if;
  if (select p50 from public.demand_forecast_issue_nights where issue_id = r.issue_id and stay_date = d) <> 25 then raise exception 'première émission écrasée'; end if;
  perform set_config('t.issue', r.issue_id::text, true);
  perform pg_temp.refused(format('update public.demand_forecast_issues set model_version = ''x'' where id = %L', r.issue_id), 'modification');
  perform pg_temp.refused(format('delete from public.demand_forecast_issues where id = %L', r.issue_id), 'suppression');
  perform pg_temp.refused(format('update public.demand_forecast_issue_nights set p50 = 1 where issue_id = %L', r.issue_id), 'modification nuit');
  perform pg_temp.refused(format('delete from public.demand_forecast_issue_nights where issue_id = %L', r.issue_id), 'suppression nuit');
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v2'', %L)', h, d - 1), 'antidatage');
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v3'', %L, ''{"p90": 41}'')', h, d), 'au-dessus de la capacité');
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v4'', %L, ''{"p10": 26}'')', h, d), 'quantiles inversés');
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v5'', %L, ''{"p10": null, "p50": null, "p90": null}'')', h, d), 'nuit vide sans motif');
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v6'', %L)', current_setting('t.hb'), d), 'autre organisation');
  insert into public.demand_model_versions(organization_id, hotel_id, model_name, model_version, created_by) values (o, h, 'demand_365', 'v1', current_setting('t.rm')::uuid);
  perform pg_temp.refused('update public.demand_model_versions set model_version = ''z''', 'registre modifié');
  insert into public.hotel_backtest_evaluations(organization_id, hotel_id, model_name, model_version, evaluated_from, evaluated_to, created_by) values (o, h, 'demand_365', 'v1', d - 30, d - 1, current_setting('t.rm')::uuid);
  perform pg_temp.refused('update public.hotel_backtest_evaluations set wape = 0', 'backtest modifié');
  perform pg_temp.refused('delete from public.hotel_backtest_evaluations', 'backtest supprimé');
  perform pg_temp.issue(current_setting('t.h2')::uuid, 'v1', d);
end $$;

do $$
declare n integer; d date := current_setting('t.day')::date;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.lec'), true);
  select count(*) into n from public.demand_forecast_issues; if n <> 1 then raise exception 'lecteur : hôtel non rattaché visible (%)', n; end if;
  select count(*) into n from public.demand_forecast_issue_nights; if n <> 2 then raise exception 'lecteur : nuits (%)', n; end if;
  perform pg_temp.refused(format('select * from pg_temp.issue(%L, ''v9'', %L)', current_setting('t.h1'), d), 'écriture lecteur');
  perform set_config('request.jwt.claim.sub', current_setting('t.rmb'), true);
  select (select count(*) from public.demand_forecast_issues) + (select count(*) from public.demand_forecast_issue_nights) + (select count(*) from public.demand_model_versions) into n;
  if n <> 0 then raise exception 'fuite inter-organisations'; end if;
end $$;

set local role anon;
do $$ begin
  perform pg_temp.refused('select count(*) from public.demand_forecast_issues', 'anon lecture');
  perform pg_temp.refused('select count(*) from public.demand_forecast_issue_nights', 'anon lecture nuits');
  perform pg_temp.refused(format('select * from public.issue_demand_forecast(%L, ''{}'', ''[]'')', current_setting('t.h1')), 'anon émission');
end $$;
reset role;
-- Même émetteur, transaction ultérieure simulée : aucune nuit ne s'ajoute à une prévision figée.
update public.demand_forecast_issues set issued_at = now() - interval '1 hour' where id = current_setting('t.issue')::uuid;
set local role authenticated;
do $$ begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  perform pg_temp.refused(format('insert into public.demand_forecast_issue_nights(issue_id, organization_id, hotel_id, stay_date, lead_days, capacity, reason) values (%L, %L, %L, %L, 5, 40, ''x'')',
    current_setting('t.issue'), current_setting('t.org'), current_setting('t.h1'), current_setting('t.day')::date + 5), 'nuit ajoutée après coup');
end $$;
reset role;
select 'FORECASTING_OK';
rollback;
