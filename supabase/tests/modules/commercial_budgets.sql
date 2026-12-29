-- Budgets et taux de change : isolation, verrou, contraintes, objectifs alimentés, journal immuable.
begin;
do $$
declare o1 uuid; o2 uuid; h1 uuid; h2 uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rmb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'b-rm@test.invalid'), (vw, 'b-vw@test.invalid'), (rmb, 'b-rmb@test.invalid');
  insert into public.organizations(name, slug) values ('BA', 'ba-' || gen_random_uuid()) returning id into o1;
  insert into public.organizations(name, slug) values ('BB', 'bb-' || gen_random_uuid()) returning id into o2;
  insert into public.hotels(organization_id, name, city, country, room_count) values (o1, 'BH1', 'Paris', 'FR', 10) returning id into h1;
  insert into public.hotels(organization_id, name, city, country, room_count) values (o2, 'BH2', 'Lyon', 'FR', 10) returning id into h2;
  insert into public.users(id, organization_id, email, role) values (rm, o1, 'b-rm@test.invalid', 'revenue_manager'), (vw, o1, 'b-vw@test.invalid', 'analyst'), (rmb, o2, 'b-rmb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o1, h1, vw, 'viewer');
  perform set_config('t.o1', o1::text, true), set_config('t.h1', h1::text, true), set_config('t.h2', h2::text, true), set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rmb', rmb::text, true);
end $$;
create function pg_temp.refused(q text, pattern text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm !~ pattern and sqlstate !~ pattern then raise exception 'mauvais refus : % (%) pour %', sqlerrm, sqlstate, q; end if;
    return;
  end;
  raise exception 'accepté à tort : %', q;
end $$;
grant execute on function pg_temp.refused(text, text) to authenticated, anon;
create function pg_temp.lines(y integer, months integer default 12, rooms integer default 200, seg text default 'total') returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('month', make_date(y, m, 1), 'segment', seg, 'rooms_sold', rooms, 'room_revenue', rooms * 100)) from generate_series(1, months) m $$;

set local role authenticated;
do $$
declare h uuid := current_setting('t.h1')::uuid; v public.hotel_budget_versions; n integer; r numeric; s text := 'select public.save_budget_version(%L,%s,%s,%s,null,%s,null,pg_temp.lines(%s),''t'')';
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  v := public.save_budget_version(h, null, null, 2028, null, false, '{"source":"manual"}', pg_temp.lines(2028, 11), null);
  if v.version_number <> 0 or v.label <> 'Budget initial' then raise exception 'T1 création %', v; end if;
  perform pg_temp.refused(format(s, h, 'null', 'null', 2028, 'false', '2028'), 'brouillon existe');
  perform pg_temp.refused(format(s, h, quote_literal(v.id), 9, 2028, 'false', '2028'), 'VERSION_CONFLICT');
  perform pg_temp.refused(format(s, h, quote_literal(v.id), 1, 2028, 'false', '2027'), 'hors de l''exercice');
  perform pg_temp.refused(format(s, h, quote_literal(v.id), 1, 2028, 'true', '2028'), 'ne se mélangent');
  perform pg_temp.refused(format(s, h, quote_literal(v.id), 1, 2028, 'true', '2028, 12, 5, ''=1+1'''), '23514');
  perform pg_temp.refused(format('select public.close_budget_version(%L,%L,1,''approved'')', h, v.id), '11 sur 12');
  -- Année bissextile : 290 nuitées tiennent en février 2028 (29 × 10), 291 non.
  v := public.save_budget_version(h, v.id, 1, 2028, null, false, null, pg_temp.lines(2028, 12, 291), null);
  perform pg_temp.refused(format('select public.close_budget_version(%L,%L,2,''approved'')', h, v.id), 'capacité');
  v := public.save_budget_version(h, v.id, 2, 2028, null, false, null, pg_temp.lines(2028, 12, 290), null);
  if v.assumptions ->> 'source' is distinct from 'manual' then raise exception 'T1 hypothèses perdues'; end if;
  v := public.close_budget_version(h, v.id, 3, 'approved', 'validé en comité');
  if v.approved_by is null then raise exception 'T1 approbation'; end if;
  -- Objectifs repris par le Flowboard : occupation de février sur 29 jours.
  select occupancy_target_pct into r from public.hotel_budget_targets_current where hotel_id = h and period_start = '2028-02-01' and source_system = 'flowtym_budget';
  if r is distinct from 100 then raise exception 'T1 objectif février %', r; end if;
  -- Verrou, y compris en écriture directe.
  perform pg_temp.refused(format(s, h, quote_literal(v.id), 4, 2028, 'false', '2028'), 'verrouillée');
  perform pg_temp.refused(format('delete from public.hotel_budget_version_lines where budget_version_id = %L', v.id), 'verrouillée');
  perform pg_temp.refused(format('update public.hotel_budget_versions set label = ''x'' where id = %L', v.id), 'verrouillée');
  perform pg_temp.refused(format('insert into public.hotel_budget_versions(organization_id,hotel_id,budget_year,version_number,label,status) values (%L,%L,2029,0,''x'',''approved'')', current_setting('t.o1'), h), '42501');
  -- Reprévision par segment, puis mise à l'écart ; elle ne touche pas les objectifs.
  v := public.save_budget_version(h, null, null, 2028, null, true, null, pg_temp.lines(2028, 12, 100, 'Loisir'), null);
  if v.version_number <> 1 then raise exception 'T1 numéro de reprévision %', v.version_number; end if;
  v := public.close_budget_version(h, v.id, 1, 'discarded', null);
  select count(*) into n from public.hotel_budget_targets where hotel_id = h;
  if n <> 12 then raise exception 'T1 objectifs attendus 12, obtenus %', n; end if;
  select count(*) into n from public.hotel_budget_events where hotel_id = h;
  if n <> 6 then raise exception 'T1 journal attendu 6, obtenu %', n; end if;
  perform pg_temp.refused('update public.hotel_budget_events set reason_text = ''x''', '42501');
  perform pg_temp.refused('delete from public.hotel_budget_events', '42501');

  insert into public.organization_fx_rates(organization_id, base_currency, quote_currency, rate, rate_date, source, created_by)
  values (current_setting('t.o1')::uuid, 'CHF', 'EUR', 1.05, '2026-12-01', 'BCE', current_setting('t.rm')::uuid);
  perform pg_temp.refused(format('insert into public.organization_fx_rates(organization_id,base_currency,quote_currency,rate,rate_date,source,created_by) values (%L,''CHF'',''CHF'',1,''2026-12-01'',''BCE'',%L)', current_setting('t.o1'), current_setting('t.rm')), '23514');
  perform pg_temp.refused('update public.organization_fx_rates set rate = 2', '42501');
end $$;
do $$
declare h uuid := current_setting('t.h1')::uuid; n integer; fx text := 'insert into public.organization_fx_rates(organization_id,base_currency,quote_currency,rate,rate_date,source,created_by) values (%L,''CHF'',''EUR'',1,''2026-12-01'',''BCE'',%L)';
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.hotel_budget_versions; if n <> 2 then raise exception 'T2 lecteur voit % versions', n; end if;
  select count(*) into n from public.organization_fx_rates; if n <> 1 then raise exception 'T2 taux non lisible'; end if;
  perform pg_temp.refused(format('select public.save_budget_version(%L,null,null,2030,null,false,null,pg_temp.lines(2030))', h), 'HOTEL_SCOPE_FORBIDDEN');
  perform pg_temp.refused(format(fx, current_setting('t.o1'), current_setting('t.vw')), '42501');
  perform set_config('request.jwt.claim.sub', current_setting('t.rmb'), true);
  select (select count(*) from public.hotel_budget_versions) + (select count(*) from public.hotel_budget_version_lines) + (select count(*) from public.hotel_budget_events) + (select count(*) from public.organization_fx_rates) into n;
  if n <> 0 then raise exception 'T3 fuite inter-organisation'; end if;
  perform pg_temp.refused(format('select public.save_budget_version(%L,null,null,2030,null,false,null,pg_temp.lines(2030))', h), 'HOTEL_NOT_FOUND|HOTEL_SCOPE_FORBIDDEN');
  perform pg_temp.refused(format(fx, current_setting('t.o1'), current_setting('t.rmb')), '42501');
end $$;
reset role;
set local role anon;
select pg_temp.refused('select 1 from public.' || t, '42501') from unnest(array['hotel_budget_versions','hotel_budget_version_lines','hotel_budget_events','organization_fx_rates']) t;
reset role;
-- La suppression d'un hôtel n'est pas bloquée par le verrou.
delete from public.hotels where id = current_setting('t.h1')::uuid;
select 'COMMERCIAL_BUDGETS_OK';
rollback;
