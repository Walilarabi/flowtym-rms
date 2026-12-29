-- Assistant : historique strictement personnel, isolation entre personnes, hôtels et organisations, réponse non réécrivable.
begin;
do $$
declare o uuid; o2 uuid; h uuid; h2 uuid; hb uuid; rm uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); vw uuid := gen_random_uuid(); rb uuid := gen_random_uuid();
begin
  insert into auth.users(id, email) values (rm, 'as-rm@test.invalid'), (ad, 'as-ad@test.invalid'), (vw, 'as-vw@test.invalid'), (rb, 'as-rb@test.invalid');
  insert into public.organizations(name, slug) values ('AS A', 'as-a') returning id into o;
  insert into public.organizations(name, slug) values ('AS B', 'as-b') returning id into o2;
  insert into public.hotels(organization_id, name, city, country) values (o, 'AS H1', 'Paris', 'FR') returning id into h;
  insert into public.hotels(organization_id, name, city, country) values (o, 'AS H2', 'Paris', 'FR') returning id into h2;
  insert into public.hotels(organization_id, name, city, country) values (o2, 'AS HB', 'Lyon', 'FR') returning id into hb;
  insert into public.users(id, organization_id, email, full_name, role) values (rm, o, 'as-rm@test.invalid', 'RM', 'revenue_manager'), (ad, o, 'as-ad@test.invalid', 'Admin', 'admin'),
    (vw, o, 'as-vw@test.invalid', 'Lecteur', 'analyst'), (rb, o2, 'as-rb@test.invalid', 'RM B', 'revenue_manager');
  insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (o, h, vw, 'viewer');
  perform set_config('t.o', o::text, true), set_config('t.o2', o2::text, true), set_config('t.h', h::text, true), set_config('t.h2', h2::text, true), set_config('t.hb', hb::text, true),
          set_config('t.rm', rm::text, true), set_config('t.ad', ad::text, true), set_config('t.vw', vw::text, true), set_config('t.rb', rb::text, true);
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
create function pg_temp.conv(p_user text, p_hotel text, p_org text default 't.o') returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.assistant_conversations(organization_id, hotel_id, user_id, title) values (current_setting(p_org)::uuid, current_setting(p_hotel)::uuid, current_setting(p_user)::uuid, 'Question') returning id into v;
  return v;
end $$;
create function pg_temp.msg(p_conv uuid, p_user text, p_hotel text, p_org text default 't.o', p_kind text default 'answer') returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.assistant_messages(organization_id, hotel_id, user_id, conversation_id, question, kind, intent, answer)
  values (current_setting(p_org)::uuid, current_setting(p_hotel)::uuid, current_setting(p_user)::uuid, p_conv, 'Question', p_kind, 'position', '{"version":1}') returning id into v;
  return v;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;
set local role authenticated;

do $$
declare c uuid; m uuid; cv uuid; n integer; h text := current_setting('t.h');
begin
  -- Le responsable écrit chez lui.
  perform set_config('request.jwt.claim.sub', current_setting('t.rm'), true);
  c := pg_temp.conv('t.rm', 't.h'); m := pg_temp.msg(c, 't.rm', 't.h');
  perform pg_temp.must_fail($q$select pg_temp.conv('t.ad', 't.h')$q$, 'écrire au nom d''un autre', '42501');
  perform pg_temp.must_fail($q$select pg_temp.conv('t.rm', 't.hb', 't.o2')$q$, 'autre organisation', '42501');
  perform pg_temp.must_fail($q$select pg_temp.conv('t.rm', 't.hb')$q$, 'couple hôtel et organisation incohérent', '42501|23503');
  perform pg_temp.must_fail(format('select pg_temp.msg(%L, ''t.rm'', ''t.h2'')', c), 'message d''un autre hôtel', '23503');

  -- Avis : seule colonne modifiable, valeurs fermées, date obligatoire.
  update public.assistant_messages set feedback = 'useful', feedback_at = now() where id = m;
  get diagnostics n = row_count; if n <> 1 then raise exception 'avis non enregistré'; end if;
  perform pg_temp.must_fail(format('update public.assistant_messages set feedback = ''super'', feedback_at = now() where id = %L', m), 'avis inconnu', '23514');
  perform pg_temp.must_fail(format('update public.assistant_messages set feedback = null, feedback_at = now() where id = %L', m), 'date sans avis', '23514');
  perform pg_temp.must_fail(format('update public.assistant_messages set answer = ''{}'' where id = %L', m), 'réponse réécrite', '42501');
  perform pg_temp.must_fail(format('update public.assistant_messages set user_id = %L where id = %L', current_setting('t.ad'), m), 'changement de propriétaire', '42501');
  perform pg_temp.must_fail(format('update public.assistant_conversations set title = ''x'' where id = %L', c), 'titre réécrit', '42501');
  perform pg_temp.must_fail(format('select pg_temp.msg(%L, ''t.rm'', ''t.h'', ''t.o'', ''pirate'')', c), 'type inconnu', '23514');

  -- Même un administrateur de l'organisation ne lit, n'efface ni ne note l'historique d'un autre.
  perform set_config('request.jwt.claim.sub', current_setting('t.ad'), true);
  select count(*) into n from public.assistant_conversations; if n <> 0 then raise exception 'admin : conversation d''un autre visible'; end if;
  select count(*) into n from public.assistant_messages; if n <> 0 then raise exception 'admin : message d''un autre visible'; end if;
  delete from public.assistant_conversations where id = c; get diagnostics n = row_count; if n <> 0 then raise exception 'admin : suppression chez un autre'; end if;
  update public.assistant_messages set feedback = 'not_useful', feedback_at = now() where id = m; get diagnostics n = row_count; if n <> 0 then raise exception 'admin : avis chez un autre'; end if;
  perform pg_temp.must_fail(format('select pg_temp.msg(%L, ''t.ad'', ''t.h'')', c), 'message dans la conversation d''un autre', '23503');

  -- Un lecteur pose ses questions sur son hôtel seulement, et n'y voit que les siennes.
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  cv := pg_temp.conv('t.vw', 't.h'); perform pg_temp.msg(cv, 't.vw', 't.h');
  select count(*) into n from public.assistant_messages; if n <> 1 then raise exception 'lecteur : % message(s) visibles au lieu de 1', n; end if;
  perform pg_temp.must_fail($q$select pg_temp.conv('t.vw', 't.h2')$q$, 'lecteur hors de son hôtel', '42501');
  delete from public.assistant_conversations where id = cv; get diagnostics n = row_count; if n <> 1 then raise exception 'lecteur : effacement refusé'; end if;
  select count(*) into n from public.assistant_messages; if n <> 0 then raise exception 'effacement : message orphelin'; end if;

  -- Autre organisation.
  perform set_config('request.jwt.claim.sub', current_setting('t.rb'), true);
  select count(*) into n from public.assistant_messages; if n <> 0 then raise exception 'autre organisation : message visible'; end if;

  -- Accès retiré : l'historique n'est plus lisible, même par son auteur.
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  cv := pg_temp.conv('t.vw', 't.h');
end $$;
reset role;
delete from public.hotel_memberships where user_id = current_setting('t.vw')::uuid;
set local role authenticated;
do $$
declare n integer;
begin
  perform set_config('request.jwt.claim.sub', current_setting('t.vw'), true);
  select count(*) into n from public.assistant_conversations; if n <> 0 then raise exception 'accès retiré : historique encore lisible'; end if;
end $$;
set local role anon;
do $$
begin
  perform pg_temp.must_fail('select 1 from public.assistant_conversations', 'anonyme : lecture', '42501');
  perform pg_temp.must_fail('select 1 from public.assistant_messages', 'anonyme : lecture', '42501');
  perform pg_temp.must_fail('delete from public.assistant_messages', 'anonyme : effacement', '42501');
end $$;
rollback;
select 'ASSISTANT_OK' as resultat;
