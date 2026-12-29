-- Groupes : isolation, lecture seule, journal immuable, règles de statut et de décision.
begin;
do $$
declare o1 uuid; o2 uuid; h1 uuid; h2 uuid; h3 uuid; t1 uuid; t3 uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rmb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'g-rm@test.invalid'), (vw, 'g-vw@test.invalid'), (rmb, 'g-rmb@test.invalid');
  insert into public.organizations(name, slug) values ('GA', 'ga-' || gen_random_uuid()) returning id into o1;
  insert into public.organizations(name, slug) values ('GB', 'gb-' || gen_random_uuid()) returning id into o2;
  insert into public.hotels(organization_id, name, city, country, room_count) values (o1, 'GH1', 'Paris', 'FR', 20) returning id into h1;
  insert into public.hotels(organization_id, name, city, country, room_count) values (o1, 'GH2', 'Paris', 'FR', 20) returning id into h2;
  insert into public.hotels(organization_id, name, city, country, room_count) values (o2, 'GH3', 'Lyon', 'FR', 20) returning id into h3;
  insert into public.users(id, organization_id, email, role) values (rm, o1, 'g-rm@test.invalid', 'revenue_manager'), (vw, o1, 'g-vw@test.invalid', 'analyst'), (rmb, o2, 'g-rmb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o1, h1, vw, 'viewer');
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (o1, h1, 'D', 'Double', 20) returning id into t1;
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (o2, h3, 'D', 'Double', 20) returning id into t3;
  perform set_config('t.o1', o1::text, true), set_config('t.h1', h1::text, true), set_config('t.h2', h2::text, true), set_config('t.h3', h3::text, true),
    set_config('t.t1', t1::text, true), set_config('t.t3', t3::text, true), set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rmb', rmb::text, true);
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
create function pg_temp.payload(extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('name', 'Séminaire', 'arrival', '2027-03-30', 'departure', '2027-04-02', 'proposed_rate', 90,
    'blocks', jsonb_build_array(jsonb_build_object('date', '2027-03-30', 'room_type_id', current_setting('t.t1'), 'rooms', 5),
      jsonb_build_object('date', '2027-03-31', 'room_type_id', null, 'rooms', 8), jsonb_build_object('date', '2027-04-01', 'room_type_id', null, 'rooms', 6))) || extra $$;

set local role authenticated;
do $$
declare h uuid := current_setting('t.h1')::uuid; g public.hotel_group_requests; a uuid; n integer; q text;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  g := public.save_group_request(h, null, null, pg_temp.payload());
  if g.room_nights <> 19 or g.peak_rooms <> 8 or g.version <> 1 or g.status <> 'inquiry' then raise exception 'T1 création %', g; end if;
  perform set_config('t.g', g.id::text, true);
  q := format('select public.save_group_request(%L, %%s, %%s, pg_temp.payload(%%L))', h);
  perform pg_temp.refused(format(q, 'null', 'null', jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('date', '2027-04-02', 'rooms', 1)))), 'hors du séjour');
  perform pg_temp.refused(format(q, 'null', 'null', jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('date', '2027-04-01', 'rooms', 1, 'room_type_id', current_setting('t.t3'))))), 'Typologie inconnue');
  perform pg_temp.refused(format(q, 'null', 'null', '{"free_room_nights":19}'), 'gratuites');
  perform pg_temp.refused(format(q, 'null', 'null', '{"notes":"jean@exemple.fr"}'), '23514');
  perform pg_temp.refused(format(q, 'null', 'null', '{"departure":"2027-03-30"}'), 'hors du séjour|23514');
  perform pg_temp.refused(format(q, quote_literal(g.id), 9, '{}'), 'VERSION_CONFLICT');
  perform pg_temp.refused(format(q, quote_literal(g.id), 'null', '{}'), 'VERSION_CONFLICT');

  -- Pas de confirmation sans décision, pas de décision sans analyse de la version en cours.
  perform pg_temp.refused(format('select public.change_group_status(%L,%L,1,''confirmed'')', h, g.id), 'accepter');
  perform pg_temp.refused(format('select public.change_group_status(%L,%L,1,''lost'')', h, g.id), 'motif');
  perform pg_temp.refused(format('select public.decide_group_request(%L,%L,1,%L,''accept'',90,''bon dossier'')', h, g.id, gen_random_uuid()), 'Aucune analyse');
  insert into public.hotel_group_analyses(organization_id, hotel_id, request_id, inputs_version, engine_version, proposal, result, created_by)
  values (g.organization_id, h, g.id, 1, 't', 'accept', '{}', current_setting('t.rm')::uuid) returning id into a;
  perform pg_temp.refused(format('select public.decide_group_request(%L,%L,1,%L,''accept'',90,'''')', h, g.id, a), 'motif');
  perform pg_temp.refused(format('select public.decide_group_request(%L,%L,1,%L,''accept'',null,''bon dossier'')', h, g.id, a), 'tarif');
  g := public.decide_group_request(h, g.id, 1, a, 'accept', 95, 'bon dossier');
  if g.status <> 'offered' or g.decided_rate <> 95 or g.version <> 2 then raise exception 'T1 décision %', g; end if;
  -- Un changement de statut garde la décision et l'analyse ; il reste possible de décider à nouveau.
  g := public.change_group_status(h, g.id, 2, 'option');
  if g.decision <> 'accept' or g.inputs_version <> 1 then raise exception 'T1 statut'; end if;
  g := public.decide_group_request(h, g.id, 3, a, 'accept', 96, 'tarif revu');
  -- Une modification annule la décision ; l'ancienne analyse ne vaut plus.
  g := public.save_group_request(h, g.id, 4, pg_temp.payload('{"proposed_rate":80}'));
  if g.decision is not null or g.version <> 5 then raise exception 'T1 décision conservée après modification'; end if;
  perform pg_temp.refused(format('select public.decide_group_request(%L,%L,5,%L,''accept'',90,''bon dossier'')', h, g.id, a), 'Aucune analyse');
  g := public.change_group_status(h, g.id, 5, 'lost', 'parti ailleurs');
  perform pg_temp.refused(format(q, quote_literal(g.id), 6, '{}'), 'clos');
  g := public.change_group_status(h, g.id, 6, 'inquiry', 'relance du client');
  select count(*) into n from public.hotel_group_events where request_id = g.id;
  if n <> 7 then raise exception 'T1 journal attendu 7, obtenu %', n; end if;
  perform pg_temp.refused('update public.hotel_group_events set reason_text = ''x''', '42501');
  perform pg_temp.refused('delete from public.hotel_group_events', '42501');
  perform pg_temp.refused('update public.hotel_group_analyses set proposal = ''decline''', '42501');
  perform pg_temp.refused('delete from public.hotel_group_requests', '42501');
end $$;

do $$
declare h uuid := current_setting('t.h1')::uuid; n integer;
begin
  -- Lecteur : voit son hôtel, n'écrit rien ; ne voit pas l'autre hôtel de la même organisation.
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  perform public.save_group_request(current_setting('t.h2')::uuid, null, null, pg_temp.payload(jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('date', '2027-04-01', 'rooms', 1)))));
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.hotel_group_requests;
  if n <> 1 then raise exception 'T2 lecteur voit % dossiers', n; end if;
  perform pg_temp.refused(format('select public.save_group_request(%L,null,null,pg_temp.payload())', h), 'HOTEL_SCOPE_FORBIDDEN');
  perform pg_temp.refused(format('select public.change_group_status(%L,%L,4,''offered'')', h, current_setting('t.g')), 'HOTEL_SCOPE_FORBIDDEN');
  update public.hotel_group_requests set name = 'falsifié';
  get diagnostics n = row_count; if n <> 0 then raise exception 'T2 écriture directe du lecteur'; end if;
  -- Autre organisation.
  perform set_config('request.jwt.claim.sub', current_setting('t.rmb'), true);
  select (select count(*) from public.hotel_group_requests) + (select count(*) from public.hotel_group_events) + (select count(*) from public.hotel_group_analyses) into n;
  if n <> 0 then raise exception 'T3 fuite inter-organisation'; end if;
  perform pg_temp.refused(format('select public.save_group_request(%L,null,null,pg_temp.payload())', h), 'HOTEL_NOT_FOUND|HOTEL_SCOPE_FORBIDDEN');
  perform pg_temp.refused(format('insert into public.hotel_group_analyses(organization_id,hotel_id,request_id,inputs_version,engine_version,proposal,result,created_by) values (%L,%L,%L,1,''t'',''accept'',''{}'',%L)',
    current_setting('t.o1'), h, current_setting('t.g'), current_setting('t.rmb')), '42501');
end $$;
reset role;
set local role anon;
select pg_temp.refused('select 1 from public.hotel_group_requests', '42501'), pg_temp.refused('select 1 from public.hotel_group_events', '42501'), pg_temp.refused('select 1 from public.hotel_group_analyses', '42501');
select pg_temp.refused(format('select public.save_group_request(%L,null,null,''{}'')', current_setting('t.h1')), '42501');
reset role;
select 'COMMERCIAL_GROUPS_OK';
rollback;
