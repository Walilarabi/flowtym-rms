-- Stratégies, paramètres économiques et restrictions : isolation, droits, version, journal, calendrier.
begin;
do $$
declare
  oa uuid; ob uuid; ha uuid; ha2 uuid; hb uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rmb uuid := gen_random_uuid(); room uuid; plan uuid; roomb uuid;
begin
  insert into auth.users(id, email) values (rm, 'rm@test.invalid'), (vw, 'vw@test.invalid'), (rmb, 'rmb@test.invalid');
  insert into public.organizations(name, slug) values ('A', 'a-' || gen_random_uuid()) returning id into oa;
  insert into public.organizations(name, slug) values ('B', 'b-' || gen_random_uuid()) returning id into ob;
  insert into public.hotels(organization_id, name, city, country, timezone) values (oa, 'A1', 'Paris', 'FR', 'Europe/Paris') returning id into ha;
  insert into public.hotels(organization_id, name, city, country, timezone) values (oa, 'A2', 'Paris', 'FR', 'Europe/Paris') returning id into ha2;
  insert into public.hotels(organization_id, name, city, country, timezone) values (ob, 'B1', 'Lyon', 'FR', 'Europe/Paris') returning id into hb;
  insert into public.users(id, organization_id, email, role) values (rm, oa, 'rm@test.invalid', 'revenue_manager'), (vw, oa, 'vw@test.invalid', 'analyst'), (rmb, ob, 'rmb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (oa, ha, vw, 'viewer');
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (oa, ha, 'DBL', 'Double', 10) returning id into room;
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (oa, ha2, 'DBL', 'Double', 10) returning id into roomb;
  insert into public.hotel_rate_plans(organization_id, hotel_id, code, name) values (oa, ha, 'BAR', 'BAR') returning id into plan;
  perform set_config('t.v', jsonb_build_object('oa', oa, 'ob', ob, 'ha', ha, 'ha2', ha2, 'hb', hb, 'rm', rm, 'vw', vw, 'rmb', rmb, 'room', room, 'roomb', roomb, 'plan', plan)::text, true);
end $$;

create function pg_temp.v(k text) returns uuid language sql as $$ select (current_setting('t.v')::jsonb->>k)::uuid $$;
create function pg_temp.refused(q text, expected text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ~* expected or sqlstate = expected then return; end if;
    raise exception 'Erreur inattendue pour « % » : % (%)', q, sqlerrm, sqlstate;
  end;
  raise exception 'Accepté à tort : %', q;
end $$;
grant execute on function pg_temp.v(text), pg_temp.refused(text, text) to authenticated, anon;

set local role authenticated;
do $$
declare s public.hotel_pricing_strategies; a uuid; r public.hotel_restriction_rules; r2 uuid; e public.hotel_rate_calendar_entries; d date := current_date + 40; n int;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.v('rm')::text, true);
  insert into public.hotel_pricing_strategies(organization_id, hotel_id, name, kind) values (pg_temp.v('oa'), pg_temp.v('ha'), 'Prudente', 'prudent') returning * into s;
  if s.version <> 1 or s.created_by <> pg_temp.v('rm') then raise exception 'version ou auteur initial'; end if;
  update public.hotel_pricing_strategies set params = '{"intensity":0.4}', version = 99, change_reason = 'essai' where id = s.id returning * into s;
  if s.version <> 2 then raise exception 'version non tenue par la base : %', s.version; end if;
  select count(*) into n from public.hotel_yield_journal where entity_id = s.id;
  if n <> 2 then raise exception 'journal : % lignes', n; end if;

  -- Règles métier.
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategies(organization_id,hotel_id,name,kind) values (%L,%L,''R'',''profit'')', pg_temp.v('oa'), pg_temp.v('ha')), 'coût variable');
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategies(organization_id,hotel_id,name,kind) values (%L,%L,''O'',''occupancy'')', pg_temp.v('oa'), pg_temp.v('ha')), 'tarif minimal');
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategies(organization_id,hotel_id,name,kind) values (%L,%L,'' prudente '',''prudent'')', pg_temp.v('oa'), pg_temp.v('ha')), '23505');
  insert into public.hotel_yield_settings(organization_id, hotel_id, variable_cost_per_room) values (pg_temp.v('oa'), pg_temp.v('ha'), 18);
  insert into public.hotel_pricing_strategies(organization_id, hotel_id, name, kind) values (pg_temp.v('oa'), pg_temp.v('ha'), 'Rentabilité', 'profit');
  perform pg_temp.refused(format('update public.hotel_yield_settings set elasticity_low=-2,elasticity_central=-1,elasticity_high=-0.5 where hotel_id=%L', pg_temp.v('ha')), 'elasticity_check');

  -- Affectations : typologie d'un autre hôtel refusée, archivage protégé.
  insert into public.hotel_pricing_strategy_assignments(organization_id, hotel_id, strategy_id, weekdays) values (pg_temp.v('oa'), pg_temp.v('ha'), s.id, '{5,6}') returning id into a;
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategy_assignments(organization_id,hotel_id,strategy_id,room_type_id) values (%L,%L,%L,%L)', pg_temp.v('oa'), pg_temp.v('ha'), s.id, pg_temp.v('roomb')), '23503');
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategy_assignments(organization_id,hotel_id,strategy_id,weekdays) values (%L,%L,%L,''{7}'')', pg_temp.v('oa'), pg_temp.v('ha'), s.id), '23514');
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategy_assignments(organization_id,hotel_id,strategy_id) values (%L,%L,%L)', pg_temp.v('oa'), pg_temp.v('ha2'), s.id), '23503');
  perform pg_temp.refused(format('update public.hotel_pricing_strategies set is_archived=true where id=%L', s.id), 'encore affectée');
  update public.hotel_pricing_strategy_assignments set is_active = false where id = a;
  update public.hotel_pricing_strategies set is_archived = true where id = s.id;

  -- Suppression et altération du journal interdites.
  perform pg_temp.refused(format('delete from public.hotel_pricing_strategies where id=%L', s.id), '42501');
  perform pg_temp.refused('update public.hotel_yield_journal set reason_text=''x''', '42501');
  perform pg_temp.refused('delete from public.hotel_yield_journal', '42501');

  -- Restriction : écrite au calendrier à l'acceptation, restituée à la levée, sans toucher au prix.
  perform public.save_rate_calendar_entries(pg_temp.v('ha'), jsonb_build_array(jsonb_build_object('room_type_id', pg_temp.v('room'), 'rate_plan_id', pg_temp.v('plan'), 'stay_date', d, 'rate_amount', 150, 'min_stay', 2)));
  insert into public.hotel_restriction_rules(organization_id, hotel_id, label, date_from, date_to, min_stay_arrival, closed_to_arrival, reason, review_date)
    values (pg_temp.v('oa'), pg_temp.v('ha'), 'Pic', d, d + 1, 3, true, 'compression', d - 5) returning * into r;
  perform pg_temp.refused(format('update public.hotel_restriction_rules set status=''accepted'',storage=''rule'' where id=%L', r.id), 'déjà décidée');
  perform pg_temp.refused(format('select public.decide_restriction(%L,%L,''accept'',9)', pg_temp.v('ha'), r.id), 'VERSION_CONFLICT');
  select * into r from public.decide_restriction(pg_temp.v('ha'), r.id, 'accept', 1, 'ok');
  if r.status <> 'accepted' or r.storage <> 'calendar' then raise exception 'acceptation'; end if;
  select * into e from public.hotel_rate_calendar_entries where hotel_id = pg_temp.v('ha') and stay_date = d;
  if e.min_stay <> 3 or not e.closed_to_arrival or e.rate_amount <> 150 then raise exception 'calendrier après acceptation'; end if;
  perform pg_temp.refused(format('update public.hotel_restriction_rules set min_stay_arrival=4 where id=%L', r.id), 'déjà décidée');
  insert into public.hotel_restriction_rules(organization_id, hotel_id, label, date_from, date_to, max_stay, reason, review_date)
    values (pg_temp.v('oa'), pg_temp.v('ha'), 'Chevauche', d + 1, d + 3, 7, 'x', d) returning id into r2;
  perform pg_temp.refused(format('select public.decide_restriction(%L,%L,''accept'',1)', pg_temp.v('ha'), r2), 'couvre déjà');
  -- Changement manuel après acceptation : la levée le conserve.
  perform public.save_rate_calendar_entries(pg_temp.v('ha'), jsonb_build_array(jsonb_build_object('room_type_id', pg_temp.v('room'), 'rate_plan_id', pg_temp.v('plan'), 'stay_date', d, 'rate_amount', 160, 'min_stay', 4, 'closed_to_arrival', true, 'expected_version', e.version)));
  select * into r from public.decide_restriction(pg_temp.v('ha'), r.id, 'lift', r.version, 'fin');
  select * into e from public.hotel_rate_calendar_entries where hotel_id = pg_temp.v('ha') and stay_date = d;
  if e.min_stay <> 4 or e.closed_to_arrival or e.rate_amount <> 160 then raise exception 'levée : % % %', e.min_stay, e.closed_to_arrival, e.rate_amount; end if;
  select * into e from public.hotel_rate_calendar_entries where hotel_id = pg_temp.v('ha') and stay_date = d + 1;
  if e.min_stay is not null or e.closed_to_arrival then raise exception 'levée : case créée non neutralisée'; end if;
  -- Canal : reste dans la table, calendrier intact.
  insert into public.hotel_restriction_rules(organization_id, hotel_id, label, date_from, date_to, channel, stop_sell, reason, review_date)
    values (pg_temp.v('oa'), pg_temp.v('ha'), 'Canal', d + 10, d + 10, 'OTA', true, 'x', d) returning id into r2;
  select * into r from public.decide_restriction(pg_temp.v('ha'), r2, 'accept', 1);
  if r.storage <> 'rule' or exists (select 1 from public.hotel_rate_calendar_entries where hotel_id = pg_temp.v('ha') and stay_date = d + 10) then raise exception 'règle de canal'; end if;
  perform pg_temp.refused(format('insert into public.hotel_restriction_rules(organization_id,hotel_id,label,date_from,date_to,reason,review_date) values (%L,%L,''vide'',%L,%L,''x'',%L)', pg_temp.v('oa'), pg_temp.v('ha'), d, d, d), '23514');
end $$;

-- Lecteur : lit son hôtel, n'écrit rien.
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.v('vw')::text, true);
  select count(*) into n from public.hotel_pricing_strategies; if n <> 2 then raise exception 'lecteur : % stratégies', n; end if;
  perform pg_temp.refused(format('insert into public.hotel_pricing_strategies(organization_id,hotel_id,name,kind) values (%L,%L,''V'',''prudent'')', pg_temp.v('oa'), pg_temp.v('ha')), '42501');
  perform pg_temp.refused(format('select public.decide_restriction(%L,(select id from public.hotel_restriction_rules where label=''Chevauche''),''reject'',1)', pg_temp.v('ha')), 'HOTEL_SCOPE_FORBIDDEN');
  update public.hotel_yield_settings set walk_cost = 1; get diagnostics n = row_count; if n <> 0 then raise exception 'lecteur a modifié les paramètres'; end if;
end $$;

-- Autre organisation : ne voit rien, n'écrit rien.
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', pg_temp.v('rmb')::text, true);
  select (select count(*) from public.hotel_pricing_strategies) + (select count(*) from public.hotel_pricing_strategy_assignments) + (select count(*) from public.hotel_yield_settings)
    + (select count(*) from public.hotel_restriction_rules) + (select count(*) from public.hotel_yield_journal) into n;
  if n <> 0 then raise exception 'fuite inter-organisations : %', n; end if;
  perform pg_temp.refused(format('insert into public.hotel_restriction_rules(organization_id,hotel_id,label,date_from,date_to,stop_sell,reason,review_date) values (%L,%L,''x'',current_date,current_date,true,''x'',current_date)', pg_temp.v('oa'), pg_temp.v('ha')), '42501');
end $$;

set local role anon;
do $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.refused('select * from public.hotel_pricing_strategies', '42501');
  perform pg_temp.refused('select * from public.hotel_yield_journal', '42501');
  perform pg_temp.refused(format('select public.decide_restriction(%L,%L,''accept'',1)', pg_temp.v('ha'), pg_temp.v('ha')), '42501');
end $$;
reset role;
select 'PRICING_STRATEGIES_OK';
rollback;
