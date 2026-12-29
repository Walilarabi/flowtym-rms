-- Migration 20261229130000 : verrous, bornes, simulation/application/annulation, isolation, publication, plans.
begin;
do $$
declare a uuid; b uuid; ha uuid; hb uuid; ha2 uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rb uuid := gen_random_uuid(); r1 uuid; r2 uuid; rx uuid; bar uuid; nrf uuid;
begin
  insert into auth.users(id, email) values (rm, 'c-rm@test.invalid'), (vw, 'c-vw@test.invalid'), (rb, 'c-rb@test.invalid');
  insert into public.organizations(name, slug) values ('Cal A', 'cal-a') returning id into a;
  insert into public.organizations(name, slug) values ('Cal B', 'cal-b') returning id into b;
  insert into public.hotels(organization_id, name, city, country, rate_floor, rate_ceiling) values (a, 'Hôtel A', 'Paris', 'FR', 50, 500) returning id into ha;
  insert into public.hotels(organization_id, name, city, country) values (a, 'Hôtel A2', 'Paris', 'FR') returning id into ha2;
  insert into public.hotels(organization_id, name, city, country) values (b, 'Hôtel B', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, role) values (rm, a, 'c-rm@test.invalid', 'revenue_manager'), (vw, a, 'c-vw@test.invalid', 'analyst'), (rb, b, 'c-rb@test.invalid', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (a, ha, vw, 'viewer');
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (a, ha, 'STD', 'Std', 10) returning id into r1;
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (a, ha, 'SUP', 'Sup', 5) returning id into r2;
  insert into public.hotel_room_types(organization_id, hotel_id, code, name, rooms_count) values (b, hb, 'STD', 'Std', 5) returning id into rx;
  insert into public.hotel_rate_plans(organization_id, hotel_id, code, name) values (a, ha, 'BAR', 'Bar') returning id into bar;
  insert into public.hotel_rate_plans(organization_id, hotel_id, code, name) values (a, ha, 'NRF', 'Nrf') returning id into nrf;
  perform set_config('t.ha', ha::text, true), set_config('t.ha2', ha2::text, true), set_config('t.hb', hb::text, true), set_config('t.a', a::text, true), set_config('t.b', b::text, true), set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rb', rb::text, true),
    set_config('t.r1', r1::text, true), set_config('t.r2', r2::text, true), set_config('t.rx', rx::text, true), set_config('t.bar', bar::text, true), set_config('t.nrf', nrf::text, true);
end $$;

-- Exécute p_sql et exige une erreur contenant p_expected.
create function pg_temp.must_fail(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm || ' ' || sqlstate not like '%' || p_expected || '%' then raise exception 'attendu « % », obtenu « % » pour : %', p_expected, sqlerrm, p_sql; end if;
    return;
  end;
  raise exception 'aurait dû échouer (%) : %', p_expected, p_sql;
end $$;
create function pg_temp.line(p_room text, p_date text, p_before numeric, p_version integer, p_after numeric) returns jsonb language sql as $$
  select jsonb_build_object('roomTypeId', current_setting(p_room), 'ratePlanId', current_setting('t.bar'), 'stayDate', p_date, 'kind', 'direct', 'origin', 'bulk', 'blocked', null,
    'before', jsonb_build_object('entryRate', p_before, 'rate', p_before, 'version', p_version, 'minStay', null, 'maxStay', null, 'cta', false, 'ctd', false, 'stop', false),
    'after', jsonb_build_object('rate', p_after, 'minStay', 2, 'maxStay', null, 'cta', false, 'ctd', false, 'stop', false)) $$;
create function pg_temp.sim(p_lines jsonb) returns public.hotel_rate_change_sets language sql as $$
  insert into public.hotel_rate_change_sets(organization_id, hotel_id, kind, lines, config_fingerprint, created_by)
  values (current_setting('t.a')::uuid, current_setting('t.ha')::uuid, 'edit', p_lines, public.rate_calendar_config(current_setting('t.ha')::uuid)->>'fingerprint', auth.uid()) returning * $$;
do $$ begin execute format('grant usage on schema %I to authenticated, anon', (select nspname from pg_namespace where oid = pg_my_temp_schema())); end $$;

set local role authenticated;
do $$
declare
  ha uuid := current_setting('t.ha')::uuid; r1 uuid := current_setting('t.r1')::uuid; r2 uuid := current_setting('t.r2')::uuid; bar uuid := current_setting('t.bar')::uuid; nrf uuid := current_setting('t.nrf')::uuid;
  s public.hotel_rate_change_sets; s2 public.hotel_rate_change_sets; u jsonb; n integer; v numeric; k uuid; d date := current_date + 60; p uuid; prev uuid; i integer;
  entry text;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  entry := format('select public.save_rate_calendar_entries(%L, jsonb_build_array(jsonb_build_object(''room_type_id'', %L, ''rate_plan_id'', %L, ''stay_date'', %%L, ''rate_amount'', %%s, ''origin'', ''bulk'', ''expected_version'', %%s)))', ha, r1, bar);

  -- Application puis conflit
  s := pg_temp.sim(jsonb_build_array(pg_temp.line('t.r1', d::text, null, null, 120), pg_temp.line('t.r2', d::text, null, null, 150)));
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', ha, s.id, 'faux'), 'HASH_MISMATCH');
  u := public.apply_rate_change_set(ha, s.id, s.lines_hash, 'test');
  if (u->>'applied')::int <> 2 or u->>'batchId' is null then raise exception 'application : %', u; end if;
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', ha, s.id, s.lines_hash), 'ALREADY_APPLIED');
  s2 := pg_temp.sim(jsonb_build_array(pg_temp.line('t.r1', d::text, null, null, 130), pg_temp.line('t.r2', (d + 1)::text, null, null, 150)));
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', ha, s2.id, s2.lines_hash), 'VERSION_CONFLICT');
  select count(*) into n from public.hotel_rate_calendar_entries where hotel_id = ha and stay_date = d + 1;
  if n <> 0 then raise exception 'conflit : écriture partielle'; end if;

  -- Annulation : lot compensatoire, historique conservé, une seule fois
  u := public.undo_rate_change_set(ha, s.id, 'erreur de saisie');
  select rate_amount into v from public.hotel_rate_calendar_entries where hotel_id = ha and room_type_id = r1 and stay_date = d;
  if v is not null then raise exception 'annulation : tarif attendu null, obtenu %', v; end if;
  select count(*) into n from public.hotel_planning_audit_logs where hotel_id = ha;
  if n <> 4 then raise exception 'audit attendu 4, obtenu %', n; end if;
  perform pg_temp.must_fail(format('select public.undo_rate_change_set(%L, %L, %L)', ha, s.id, 'encore'), 'ALREADY_UNDONE');
  -- Rétablir : annuler l'annulation remet le tarif du lot
  perform public.undo_rate_change_set(ha, (u->>'id')::uuid, 'finalement bon');
  select rate_amount into v from public.hotel_rate_calendar_entries where hotel_id = ha and room_type_id = r1 and stay_date = d;
  if v <> 120 then raise exception 'rétablissement : %', v; end if;
  -- Annulation refusée si une cellule a changé depuis
  s := pg_temp.sim(jsonb_build_array(pg_temp.line('t.r1', d::text, 120, 3, 140)));
  perform public.apply_rate_change_set(ha, s.id, s.lines_hash);
  execute format(entry, d, 145, 4);
  perform pg_temp.must_fail(format('select public.undo_rate_change_set(%L, %L, %L)', ha, s.id, 'trop tard'), 'VERSION_CONFLICT');

  -- Réglages modifiés après la simulation, simulation périmée
  s := pg_temp.sim(jsonb_build_array(pg_temp.line('t.r2', (d + 2)::text, null, null, 150)));
  perform public.save_rate_bound(ha, jsonb_build_object('label', 'Haute saison', 'floor_amount', 100, 'room_type_id', r1, 'stay_from', d, 'stay_to', d + 10));
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', ha, s.id, s.lines_hash), 'CONFIG_CHANGED');

  -- Bornes : la plus stricte, dans l'écriture directe aussi
  perform pg_temp.must_fail(format(entry, d + 3, 90, 'null'), 'sous le plancher 100');
  perform pg_temp.must_fail(format(entry, d + 20, 40, 'null'), 'sous le plancher 50');
  perform pg_temp.must_fail(format(entry, d + 20, 600, 'null'), 'au-dessus du plafond 500');
  execute format(entry, d + 20, 90, 'null');
  select id into k from public.hotel_rate_bounds where hotel_id = ha;
  perform pg_temp.must_fail(format('select public.save_rate_bound(%L, %L::jsonb)', ha, jsonb_build_object('id', k, 'version', 9, 'label', 'x y', 'floor_amount', 10)), 'VERSION_CONFLICT');

  -- Verrous : lot, RPC, écriture directe et suppression refusés ; levée motivée ; expiration
  perform public.create_rate_locks(ha, jsonb_build_array(jsonb_build_object('stay_from', d, 'stay_to', d, 'reason', 'Salon'), jsonb_build_object('stay_from', d + 30, 'stay_to', d + 43, 'weekdays', jsonb_build_array(6), 'reason', 'Samedis', 'room_type_id', r1)));
  s := pg_temp.sim(jsonb_build_array(pg_temp.line('t.r2', (d + 2)::text, null, null, 150), pg_temp.line('t.r1', d::text, 145, 5, 160)));
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', ha, s.id, s.lines_hash), 'verrouillée');
  if exists (select 1 from public.hotel_rate_calendar_entries where hotel_id = ha and stay_date = d + 2) then raise exception 'verrou : lot partiellement écrit'; end if;
  perform pg_temp.must_fail(format(entry, d, 150, 5), 'verrouillée');
  perform pg_temp.must_fail(format('update public.hotel_rate_calendar_entries set stop_sell = true where hotel_id = %L and stay_date = %L', ha, d), 'verrouillée');
  perform pg_temp.must_fail(format('delete from public.hotel_rate_calendar_entries where hotel_id = %L and stay_date = %L', ha, d), 'verrouillée');
  perform pg_temp.must_fail(format('update public.hotel_rate_calendar_entries set stay_date = %L where hotel_id = %L and stay_date = %L', d + 50, ha, d), 'verrouillée');
  for i in 30..43 loop
    if extract(dow from d + i) = 6 then perform pg_temp.must_fail(format(entry, d + i, 150, 'null'), 'verrouillée');
    else execute format(entry, d + i, 150, 'null'); end if;
  end loop;
  select id into k from public.hotel_rate_locks where hotel_id = ha and reason = 'Salon';
  perform pg_temp.must_fail(format('select public.release_rate_lock(%L, %L, %L)', ha, k, ''), 'REASON_REQUIRED');
  perform pg_temp.must_fail(format('update public.hotel_rate_locks set stay_to = %L where id = %L', d - 1, k), 'permission denied');
  perform pg_temp.must_fail(format('delete from public.hotel_rate_locks where id = %L', k), 'permission denied');
  perform public.release_rate_lock(ha, k, 'accord direction');
  execute format(entry, d, 150, 5);
  perform pg_temp.must_fail(format('select public.release_rate_lock(%L, %L, %L)', ha, k, 'deux fois'), 'LOCK_NOT_FOUND');
  perform public.create_rate_locks(ha, jsonb_build_array(jsonb_build_object('stay_from', d, 'stay_to', d, 'reason', 'Périmé', 'expires_on', current_date - 2)));
  execute format(entry, d, 151, 6);

  -- Journaux et lots immuables
  perform pg_temp.must_fail(format('update public.hotel_rate_change_sets set status = ''applied'', applied_at = now(), applied_by = auth.uid() where id = %L', s.id), 'CHANGE_SET_REQUIRES_RPC');
  perform pg_temp.must_fail('update public.hotel_rate_change_sets set lines = ''[]''', 'permission denied');
  delete from public.hotel_rate_change_sets where status = 'applied';
  select count(*) into n from public.hotel_rate_change_sets where hotel_id = ha and status = 'applied';
  if n <> 4 then raise exception 'lots appliqués supprimables : %', n; end if;
  perform pg_temp.must_fail('delete from public.hotel_planning_audit_logs', 'permission denied');

  -- Publication préparée : photo immuable, seule l'annulation est possible
  insert into public.hotel_rate_publication_sets(organization_id, hotel_id, stay_from, stay_to, lines, created_by) values (current_setting('t.a')::uuid, ha, d, d, '[]', auth.uid()) returning id into k;
  perform pg_temp.must_fail(format('update public.hotel_rate_publication_sets set lines = ''[1]'' where id = %L', k), 'permission denied');
  update public.hotel_rate_publication_sets set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now() where id = k;
  update public.hotel_rate_publication_sets set cancelled_at = now() where id = k;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'publication annulée encore modifiable'; end if;

  -- Plans : création complète, conflit, profondeur, cycle, désactivation d'une référence
  p := public.save_rate_plan(ha, '{"code":"corp","name":"Entreprise"}', jsonb_build_object('plan_nature', 'derived', 'reference_rate_plan_id', bar, 'calculation_mode', 'percent_minus', 'variation_value', 12), '{"plan_type":"corporate","channels":["direct"],"supplements":[]}');
  perform pg_temp.must_fail(format('select public.save_rate_plan(%L, %L, ''{}'', ''{"plan_type":"corporate"}'', 7, 1)', ha, jsonb_build_object('id', p, 'code', 'CORP', 'name', 'X')), 'VERSION_CONFLICT');
  perform pg_temp.must_fail(format('select public.save_rate_plan(%L, %L, ''{}'', ''{}'')', ha, jsonb_build_object('id', bar, 'code', 'BAR', 'name', 'Bar', 'is_active', false)), 'sert de référence');
  prev := p;
  for i in 2..5 loop
    prev := public.save_rate_plan(ha, jsonb_build_object('code', 'N' || i, 'name', 'Niveau ' || i), jsonb_build_object('plan_nature', 'derived', 'reference_rate_plan_id', prev, 'calculation_mode', 'fixed_minus', 'variation_value', 1), '{}');
  end loop;
  perform pg_temp.must_fail(format('select public.save_rate_plan(%L, ''{"code":"N6","name":"Niveau 6"}'', %L, ''{}'')', ha, jsonb_build_object('plan_nature', 'derived', 'reference_rate_plan_id', prev, 'calculation_mode', 'fixed_minus', 'variation_value', 1)), '5 niveaux');
  perform pg_temp.must_fail(format('select public.save_rate_plan(%L, %L, %L, ''{}'')', ha, jsonb_build_object('id', bar, 'code', 'BAR', 'name', 'Bar'), jsonb_build_object('plan_nature', 'derived', 'reference_rate_plan_id', prev, 'calculation_mode', 'fixed_minus', 'variation_value', 1)), 'RATE_PLAN_CYCLE');
  perform public.save_rate_pricing_settings(ha, '{"prices_include_vat":true,"vat_pct":10,"tourist_tax_mode":"fixed","tourist_tax_value":2.6}', '[{"channel_code":"ota","label":"OTA","commission_pct":17}]',
    jsonb_build_array(jsonb_build_object('room_type_id', r1, 'category_rank', 1), jsonb_build_object('room_type_id', r2, 'category_rank', 2, 'reference_room_type_id', r1, 'calculation_mode', 'percent_plus', 'variation_value', 20)));
  perform pg_temp.must_fail(format('select public.save_rate_pricing_settings(%L, ''{}'', ''[]'', ''[]'')', ha), 'VERSION_CONFLICT');

  -- Lien vers un autre hôtel impossible
  perform pg_temp.must_fail(format('select public.create_rate_locks(%L, %L)', ha, jsonb_build_array(jsonb_build_object('stay_from', d, 'stay_to', d, 'reason', 'autre hôtel', 'room_type_id', current_setting('t.rx')))), '23503');
  perform pg_temp.must_fail(format('select public.apply_rate_change_set(%L, %L, %L)', current_setting('t.ha2'), s.id, s.lines_hash), 'CHANGE_SET_NOT_FOUND');
end $$;

-- Lecteur : lit, n'écrit rien.
do $$
declare ha uuid := current_setting('t.ha')::uuid; n integer; t text;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.hotel_rate_locks; if n = 0 then raise exception 'le lecteur ne voit pas les verrous'; end if;
  if jsonb_array_length(public.rate_calendar_window(ha, current_date, current_date + 100)->'entries') = 0 then raise exception 'le lecteur ne voit pas le calendrier'; end if;
  perform pg_temp.must_fail(format('select public.create_rate_locks(%L, ''[{"stay_from":"2027-01-01","stay_to":"2027-01-01","reason":"non"}]'')', ha), '42501');
  perform pg_temp.must_fail(format('select public.save_rate_bound(%L, ''{"label":"non","floor_amount":1}'')', ha), '42501');
  perform pg_temp.must_fail(format('select public.save_rate_plan(%L, ''{"code":"Z","name":"Z"}'', ''{}'', ''{}'')', ha), '42501');
  perform pg_temp.must_fail(format('select public.reject_rate_recommendations(%L, array[gen_random_uuid()], null, ''non'')', ha), '42501');
  perform pg_temp.must_fail(format('insert into public.hotel_rate_change_sets(organization_id, hotel_id, kind, lines, created_by) values (%L, %L, ''edit'', ''[]'', auth.uid())', current_setting('t.a'), ha), '42501');
  perform pg_temp.must_fail(format('insert into public.hotel_rate_publication_sets(organization_id, hotel_id, stay_from, stay_to, lines, created_by) values (%L, %L, current_date, current_date, ''[]'', auth.uid())', current_setting('t.a'), ha), '42501');
end $$;

-- Autre organisation : ne voit rien, n'écrit rien.
do $$
declare ha uuid := current_setting('t.ha')::uuid; n integer; t text; w jsonb;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rb'), true);
  foreach t in array array['hotel_rate_locks','hotel_rate_bounds','hotel_rate_change_sets','hotel_rate_publication_sets','hotel_rate_plan_settings','hotel_room_type_differentials','hotel_rate_tax_settings','hotel_channel_commissions'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'fuite inter-organisations : %', t; end if;
  end loop;
  w := public.rate_calendar_window(ha, current_date, current_date + 100);
  if jsonb_array_length(w->'entries') <> 0 or jsonb_array_length(w#>'{config,plans}') <> 0 then raise exception 'fuite par la lecture groupée'; end if;
  perform pg_temp.must_fail(format('select public.create_rate_locks(%L, ''[{"stay_from":"2027-01-01","stay_to":"2027-01-01","reason":"non"}]'')', ha), 'HOTEL_NOT_FOUND');
end $$;

-- Anonyme : aucun accès.
set local role anon;
do $$
declare t text;
begin
  foreach t in array array['hotel_rate_locks','hotel_rate_bounds','hotel_rate_change_sets','hotel_rate_publication_sets','hotel_rate_plan_settings','hotel_room_type_differentials','hotel_rate_tax_settings','hotel_channel_commissions'] loop
    perform pg_temp.must_fail(format('select 1 from public.%I', t), 'permission denied');
  end loop;
  perform pg_temp.must_fail('select public.rate_calendar_config(gen_random_uuid())', 'permission denied');
  perform pg_temp.must_fail('select public.apply_rate_change_set(gen_random_uuid(), gen_random_uuid(), ''x'')', 'permission denied');
end $$;
reset role;

-- La suppression d'un hôtel n'est pas bloquée par ses propres verrous.
delete from public.hotel_planning_audit_logs where hotel_id = current_setting('t.ha')::uuid;
delete from public.hotels where id = current_setting('t.ha')::uuid;
select 'RATE_CALENDAR_OK';
rollback;
