-- Alertes et Revenue Meeting : isolation, droits, dédoublonnage, cycle de vie, immuabilité.
begin;
do $$
declare o uuid; o2 uuid; h uuid; h2 uuid; hb uuid; rm uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'am-rm@test.invalid'), (vw, 'am-vw@test.invalid'), (rb, 'am-rb@test.invalid');
  insert into public.organizations(name, slug) values ('AM A', 'am-a') returning id into o;
  insert into public.organizations(name, slug) values ('AM B', 'am-b') returning id into o2;
  insert into public.hotels(organization_id, name, city, country) values (o, 'AM H1', 'Paris', 'FR') returning id into h;
  insert into public.hotels(organization_id, name, city, country) values (o, 'AM H2', 'Paris', 'FR') returning id into h2;
  insert into public.hotels(organization_id, name, city, country) values (o2, 'AM HB', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, full_name, role) values (rm, o, 'am-rm@test.invalid', 'RM', 'revenue_manager'), (vw, o, 'am-vw@test.invalid', 'Lecteur', 'analyst'), (rb, o2, 'am-rb@test.invalid', 'RM B', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o, h, vw, 'viewer');
  perform set_config('t.o', o::text, true), set_config('t.h', h::text, true), set_config('t.h2', h2::text, true), set_config('t.hb', hb::text, true),
          set_config('t.rm', rm::text, true), set_config('t.vw', vw::text, true), set_config('t.rb', rb::text, true);
end $$;

-- Exécute une instruction et vérifie qu'elle échoue avec le code attendu.
create function pg_temp.must_fail(p_sql text, p_label text, p_pattern text default '.') returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ~* p_pattern or sqlstate ~ p_pattern then return; end if;
    raise exception '% : mauvais motif de refus (% %)', p_label, sqlstate, sqlerrm;
  end;
  raise exception '% : accepté à tort', p_label;
end $$;
create function pg_temp.alert(k text, p text) returns jsonb language sql as $$
  select jsonb_build_object('rule_code', split_part(k, ':', 1), 'dedupe_key', k, 'priority', p, 'score', 60, 'score_parts', '[]'::jsonb, 'title', 'Titre', 'summary', 'Résumé',
    'facts', '[]'::jsonb, 'suggested_action', 'Agir', 'target_tab', 'planning', 'nature', 'observed', 'source', 'test');
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;
set local role authenticated;

do $$
declare h uuid := current_setting('t.h')::uuid; r jsonb; a public.hotel_alerts; n integer; rules text[] := array['overcapacity','compression'];
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  r := public.sync_hotel_alerts(h, rules, jsonb_build_array(pg_temp.alert('overcapacity:w1', 'haute'), pg_temp.alert('compression:w1', 'moyenne')), '[]');
  if (r->>'created')::int <> 2 then raise exception 'création : %', r; end if;
  r := public.sync_hotel_alerts(h, rules, jsonb_build_array(pg_temp.alert('overcapacity:w1', 'haute'), pg_temp.alert('compression:w1', 'moyenne')), '[]');
  if (r->>'created')::int <> 0 or (r->>'updated')::int <> 2 then raise exception 'idempotence : %', r; end if;
  -- Règle non évaluée : son alerte reste ouverte.
  r := public.sync_hotel_alerts(h, array['compression'], '[]', '[]');
  if (r->>'autoResolved')::int <> 1 then raise exception 'résolution automatique : %', r; end if;
  select * into a from public.hotel_alerts where hotel_id = h and rule_code = 'overcapacity';
  if a.status <> 'open' then raise exception 'une règle non évaluée a refermé son alerte'; end if;

  a := public.act_on_hotel_alert(h, a.id, 'acknowledge', a.version);
  perform pg_temp.must_fail(format('select public.act_on_hotel_alert(%L, %L, ''note'', 1, p_note => ''x'')', h, a.id), 'version périmée', 'VERSION_CONFLICT');
  a := public.act_on_hotel_alert(h, a.id, 'assign', a.version, current_setting('t.vw')::uuid);
  perform pg_temp.must_fail(format('select public.act_on_hotel_alert(%L, %L, ''assign'', %s, %L)', h, a.id, a.version, current_setting('t.rb')), 'assignation hors hôtel', '22023');
  perform pg_temp.must_fail(format('select public.act_on_hotel_alert(%L, %L, ''snooze'', %s, null, now() - interval ''1 day'')', h, a.id, a.version), 'pause passée', '22023');
  a := public.act_on_hotel_alert(h, a.id, 'snooze', a.version, null, now() + interval '2 days');
  -- Aggravation : l'alerte sort de pause.
  r := public.sync_hotel_alerts(h, rules, jsonb_build_array(pg_temp.alert('overcapacity:w1', 'critique')), '[]');
  select * into a from public.hotel_alerts where id = a.id;
  if a.status <> 'open' or a.snoozed_until is not null then raise exception 'aggravation non signalée'; end if;
  perform pg_temp.must_fail(format('select public.act_on_hotel_alert(%L, %L, ''resolve'', %s)', h, a.id, a.version), 'résolution sans note', '22023');
  a := public.act_on_hotel_alert(h, a.id, 'resolve', a.version, null, null, 'Délogement organisé');
  perform pg_temp.must_fail(format('update public.hotel_alerts set title = ''x'' where id = %L', a.id), 'alerte résolue modifiée', '22023');
  -- Traitée à la main : ne revient pas tant que la situation dure, revient si elle a disparu puis reparaît.
  r := public.sync_hotel_alerts(h, rules, jsonb_build_array(pg_temp.alert('overcapacity:w1', 'critique')), '[]');
  if (r->>'keptResolved')::int <> 1 or (r->>'created')::int <> 0 then raise exception 'résolution manuelle ignorée : %', r; end if;
  perform public.sync_hotel_alerts(h, rules, '[]', '[]');
  r := public.sync_hotel_alerts(h, rules, jsonb_build_array(pg_temp.alert('overcapacity:w1', 'haute')), '[]');
  if (r->>'created')::int <> 1 then raise exception 'réapparition ignorée : %', r; end if;

  select count(*) into n from public.hotel_alert_events where alert_id = a.id;
  if n <> 7 then raise exception 'historique : 7 faits attendus, % trouvés', n; end if;
  if exists (select 1 from public.hotel_alert_events where hotel_id = h and actor_user_id is distinct from current_setting('t.rm')::uuid) then raise exception 'auteur manquant'; end if;
  perform pg_temp.must_fail('update public.hotel_alert_events set note = ''x''', 'historique modifié', '42501');
  perform pg_temp.must_fail('delete from public.hotel_alert_events', 'historique effacé', '42501');
  perform pg_temp.must_fail(format('insert into public.hotel_alert_events(organization_id, hotel_id, alert_id, action, origin) values (%L, %L, %L, ''note'', ''user'')', current_setting('t.o'), h, a.id), 'historique forgé', '42501');
  perform pg_temp.must_fail('delete from public.hotel_alerts', 'alerte effacée', '42501');
  perform pg_temp.must_fail('update public.hotel_alert_runs set counts = ''{}''', 'évaluation modifiée', '42501');

  perform public.save_hotel_alert_settings(h, '{"paceGapPoints":12}', '{}', 0);
  perform pg_temp.must_fail(format('select public.save_hotel_alert_settings(%L, ''{}'', ''{}'', 0)', h), 'seuils : version périmée', 'VERSION_CONFLICT');
  perform pg_temp.must_fail(format('select public.sync_hotel_alerts(%L, ''{}'', ''[]'', ''[]'')', current_setting('t.hb')), 'autre organisation', '42501|P0002');
end $$;

-- Réunion.
do $$
declare h uuid := current_setting('t.h')::uuid; o uuid := current_setting('t.o')::uuid; m public.hotel_revenue_meetings; act uuid; n integer;
begin
  insert into public.hotel_revenue_meetings(organization_id, hotel_id, cadence, meeting_date, title) values (o, h, 'weekly', '2027-01-04', 'Hebdo') returning * into m;
  perform pg_temp.must_fail(format('insert into public.hotel_revenue_meetings(organization_id, hotel_id, cadence, meeting_date, title) values (%L, %L, ''weekly'', ''2027-01-04'', ''Bis'')', o, h), 'doublon', '23505');
  perform pg_temp.must_fail(format('update public.hotel_revenue_meetings set status = ''closed'' where id = %L', m.id), 'clôture sans préparation', '22023');
  m := public.prepare_revenue_meeting(h, m.id, m.version, '{"schema":1}');
  insert into public.hotel_meeting_decisions(organization_id, hotel_id, meeting_id, title, owner_user_id, due_date, expected_impact) values (o, h, m.id, 'Relever le samedi', current_setting('t.vw')::uuid, '2027-01-08', '+2 % ADR');
  insert into public.hotel_meeting_actions(organization_id, hotel_id, meeting_id, title) values (o, h, m.id, 'Appeler le groupe') returning id into act;
  perform pg_temp.must_fail(format('insert into public.hotel_meeting_actions(organization_id, hotel_id, meeting_id, title, owner_user_id) values (%L, %L, %L, ''x'', %L)', o, h, m.id, current_setting('t.rb')), 'responsable hors hôtel', '22023');
  perform pg_temp.must_fail(format('insert into public.hotel_meeting_actions(organization_id, hotel_id, meeting_id, title) values (%L, %L, %L, ''x'')', o, current_setting('t.h2'), m.id), 'action rattachée à un autre hôtel', '23503');
  perform pg_temp.must_fail(format('insert into public.hotel_meeting_addenda(organization_id, hotel_id, meeting_id, body) values (%L, %L, %L, ''x'')', o, h, m.id), 'addendum avant clôture', '22023');
  perform pg_temp.must_fail('update public.hotel_meeting_snapshots set snapshot = ''{}''', 'photo modifiée', '42501');
  -- Le compte rendu est construit par la base, quoi que l'appelant envoie.
  update public.hotel_revenue_meetings set status = 'closed', closing_record = '{"faux":true}', closed_at = '2000-01-01' where id = m.id returning * into m;
  if m.closing_record ? 'faux' or jsonb_array_length(m.closing_record->'decisions') <> 1 or m.closed_at < now() then raise exception 'compte rendu forgé : %', m.closing_record; end if;
  perform pg_temp.must_fail(format('update public.hotel_revenue_meetings set notes = ''x'' where id = %L', m.id), 'notes après clôture', '22023');
  perform pg_temp.must_fail(format('update public.hotel_revenue_meetings set status = ''prepared'' where id = %L', m.id), 'réouverture', '22023');
  perform pg_temp.must_fail(format('delete from public.hotel_revenue_meetings where id = %L', m.id), 'suppression', '42501');
  perform pg_temp.must_fail(format('delete from public.hotel_meeting_decisions where meeting_id = %L', m.id), 'décision retirée', '22023');
  perform pg_temp.must_fail(format('insert into public.hotel_meeting_decisions(organization_id, hotel_id, meeting_id, title) values (%L, %L, %L, ''x'')', o, h, m.id), 'décision ajoutée', '22023');
  perform pg_temp.must_fail(format('select public.prepare_revenue_meeting(%L, %L, %s, ''{}'')', h, m.id, m.version), 'nouvelle photo', '22023');
  perform pg_temp.must_fail(format('update public.hotel_meeting_actions set title = ''x'' where id = %L', act), 'libellé d''action modifié', '22023');
  update public.hotel_meeting_actions set status = 'done' where id = act;
  if not exists (select 1 from public.hotel_meeting_actions where id = act and completed_at is not null and version = 2) then raise exception 'suivi impossible après clôture'; end if;
  insert into public.hotel_meeting_addenda(organization_id, hotel_id, meeting_id, body) values (o, h, m.id, 'Correction : dimanche et non samedi');
  perform pg_temp.must_fail('update public.hotel_meeting_addenda set body = ''x''', 'addendum modifié', '42501');
  perform pg_temp.must_fail('delete from public.hotel_meeting_events', 'journal effacé', '42501');
  select count(*) into n from public.hotel_meeting_events where meeting_id = m.id;
  if n <> 8 then raise exception 'journal : 8 lignes attendues, % trouvées', n; end if;
end $$;

-- Lecteur : lit son hôtel, n'écrit rien ; équipe sans e-mail.
do $$
declare h uuid := current_setting('t.h')::uuid; n integer; t text;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.hotel_alerts; if n = 0 then raise exception 'lecteur : alertes invisibles'; end if;
  if (select count(*) from public.list_hotel_team(h)) <> 2 then raise exception 'équipe inattendue'; end if;
  if (select count(*) from public.list_hotel_team(current_setting('t.h2')::uuid)) <> 0 then raise exception 'équipe d''un hôtel non accessible'; end if;
  perform pg_temp.must_fail(format('select public.sync_hotel_alerts(%L, ''{}'', ''[]'', ''[]'')', h), 'lecteur évalue', '42501');
  perform pg_temp.must_fail(format('insert into public.hotel_revenue_meetings(organization_id, hotel_id, cadence, meeting_date, title) values (%L, %L, ''daily'', ''2027-01-04'', ''x'')', current_setting('t.o'), h), 'lecteur crée', '42501');
  update public.hotel_alerts set title = 'x'; get diagnostics n = row_count; if n <> 0 then raise exception 'lecteur modifie une alerte'; end if;
  update public.hotel_meeting_actions set status = 'todo'; get diagnostics n = row_count; if n <> 0 then raise exception 'lecteur modifie une action'; end if;
  -- Autre organisation.
  perform set_config('request.jwt.claim.sub', current_setting('t.rb'), true);
  foreach t in array array['hotel_alerts','hotel_alert_events','hotel_alert_runs','hotel_alert_settings','hotel_revenue_meetings','hotel_meeting_snapshots','hotel_meeting_decisions','hotel_meeting_actions','hotel_meeting_addenda','hotel_meeting_events'] loop
    execute format('select count(*) from public.%I', t) into n; if n <> 0 then raise exception 'fuite inter-organisations : %', t; end if;
  end loop;
end $$;
reset role;
set local role anon;
select pg_temp.must_fail('select * from public.hotel_alerts', 'anon lit', '42501');
select pg_temp.must_fail('select public.list_hotel_team(gen_random_uuid())', 'anon équipe', '42501');
reset role;
-- La suppression d'un hôtel emporte bien tout son historique, réunions clôturées comprises.
delete from public.hotels where id = current_setting('t.h')::uuid;
select 'ALERTS_MEETINGS_OK';
rollback;
