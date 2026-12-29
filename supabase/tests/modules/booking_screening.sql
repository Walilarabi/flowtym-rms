-- Tri du carnet : droits, isolation, version, journal en ajout seul, type de chambre lu par le moteur.
begin;
do $$
declare o uuid; o2 uuid; h uuid; hb uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'bs-rm@test.invalid'), (vw, 'bs-vw@test.invalid'), (rb, 'bs-rb@test.invalid');
  insert into public.organizations(name, slug) values ('BS A', 'bs-a') returning id into o;
  insert into public.organizations(name, slug) values ('BS B', 'bs-b') returning id into o2;
  insert into public.hotels(organization_id, name, city, country) values (o, 'BS H', 'Paris', 'FR') returning id into h;
  insert into public.hotels(organization_id, name, city, country) values (o2, 'BS HB', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, full_name, role) values (rm, o, 'bs-rm@test.invalid', 'RM', 'revenue_manager'),
    (vw, o, 'bs-vw@test.invalid', 'Lecteur', 'analyst'), (rb, o2, 'bs-rb@test.invalid', 'RM B', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o, h, vw, 'viewer');
  -- Une observation dont seul le type de chambre change doit être lue comme un changement.
  insert into public.hotel_reservation_events(organization_id, hotel_id, source_system, external_reservation_id, reservation_key, status, booked_at, arrival_date, departure_date, rooms_count, room_type_label, observed_at)
  values (o, h, 'topsys', 'R1', 'R1', 'confirmed', now() - interval '9 days', current_date + 5, current_date + 7, 1, 'DBL', now() - interval '3 days'),
         (o, h, 'topsys', 'R1', 'R1', 'confirmed', now() - interval '9 days', current_date + 5, current_date + 7, 1, 'FICT', now() - interval '1 day');
  perform set_config('t.h', h::text, true), set_config('t.hb', hb::text, true), set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rb', rb::text, true);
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
grant execute on all functions in schema pg_temp to authenticated, anon;
set local role authenticated;
do $$
declare h uuid := current_setting('t.h')::uuid; s public.hotel_booking_screening_settings; n integer; w jsonb;
  d text := '[{"source_system":"topsys","external_reservation_id":"R1","decision":"exclude","reason":"Visa"}]';
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  s := public.save_booking_screening_settings(h, '{"enabled":true}', 0);
  s := public.save_booking_screening_settings(h, '{"enabled":false}', s.version);
  if s.version <> 2 then raise exception 'version : %', s.version; end if;
  perform pg_temp.must_fail(format('select public.save_booking_screening_settings(%L, ''{}'', 1)', h), 'version périmée', 'VERSION_CONFLICT');
  select count(*) into n from public.hotel_settings_audit_logs where hotel_id = h and entity_type = 'hotel_booking_screening_settings';
  if n <> 2 then raise exception 'audit des réglages : %', n; end if;

  if public.decide_booking_screening(h, d::jsonb) <> 1 then raise exception 'décision non enregistrée'; end if;
  perform public.decide_booking_screening(h, replace(d, 'exclude', 'auto')::jsonb);
  select count(*) into n from public.hotel_booking_screening_decisions where hotel_id = h and decided_by = current_setting('t.rm')::uuid;
  if n <> 2 then raise exception 'journal des décisions : %', n; end if;
  perform pg_temp.must_fail(format('select public.decide_booking_screening(%L, %L)', h, replace(d, 'R1', 'R2')), 'réservation inconnue', '22023');
  perform pg_temp.must_fail(format('select public.decide_booking_screening(%L, %L)', h, replace(d, 'Visa', ' ')), 'motif vide', '23514');
  perform pg_temp.must_fail(format('update public.hotel_booking_screening_decisions set reason = ''x'' where hotel_id = %L', h), 'journal modifié', '42501');
  perform pg_temp.must_fail(format('delete from public.hotel_booking_screening_decisions where hotel_id = %L', h), 'journal effacé', '42501');

  w := public.reservation_events_engine_window(h, current_date, current_date + 30, now(), null);
  if jsonb_array_length(w->'changes') <> 2 or w->'changes'->1->>'room_type_label' is null then raise exception 'type de chambre absent de la fenêtre : %', w->'changes'; end if;

  -- Lecteur : lit, ne décide pas.
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.hotel_booking_screening_decisions where hotel_id = h;
  if n <> 2 then raise exception 'le lecteur ne voit pas le journal'; end if;
  perform pg_temp.must_fail(format('select public.decide_booking_screening(%L, %L)', h, d), 'lecteur qui décide', '42501|FORBIDDEN|refus|droit');
  perform pg_temp.must_fail(format('select public.save_booking_screening_settings(%L, ''{}'', 2)', h), 'lecteur qui règle', '42501|FORBIDDEN|refus|droit');
  -- Autre organisation : ne voit rien, ne décide pas.
  perform set_config('request.jwt.claim.sub', current_setting('t.rb'), true);
  select (select count(*) from public.hotel_booking_screening_decisions) + (select count(*) from public.hotel_booking_screening_settings) into n;
  if n <> 0 then raise exception 'fuite entre organisations : %', n; end if;
  perform pg_temp.must_fail(format('select public.decide_booking_screening(%L, %L)', h, d), 'autre organisation', 'NOT_FOUND|42501');
end $$;
reset role;
select 'BOOKING_SCREENING_OK';
rollback;
