-- Rate shopper : isolation entre hôtels et organisations, droits, journal inaltérable, contraintes.
begin;
do $$
declare o_a uuid; o_b uuid; h uuid; o uuid; n text; u uuid; r record;
begin
  insert into public.organizations(name, slug) values ('CS A', 'cs-a-' || gen_random_uuid()) returning id into o_a;
  insert into public.organizations(name, slug) values ('CS B', 'cs-b-' || gen_random_uuid()) returning id into o_b;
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
    insert into auth.users(id, email) values (u, r.k || '@cs.invalid');
    insert into public.users(id, organization_id, email, role) values (u, r.org, r.k || '@cs.invalid', r.role);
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
create function pg_temp.members(k text, w numeric default 1) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('competitorId', current_setting('t.c_' || k), 'weight', w)) $$;
grant execute on all functions in schema pg_temp to authenticated;

set local role authenticated;
select pg_temp.act('rm_a');
do $$
declare g jsonb; a1 uuid := current_setting('t.a1')::uuid; gid uuid;
begin
  g := public.save_compset_group(a1, null, 'Principal', 'primary', null, true, null, pg_temp.members('a1', 2));
  gid := (g->>'id')::uuid; perform set_config('t.g', gid::text, true);
  if (g->>'version')::int <> 1 then raise exception 'version initiale'; end if;
  g := public.save_compset_group(a1, gid, 'Principal', 'primary', 'note', true, 1, pg_temp.members('a1', 3));
  if (g->>'version')::int <> 2 or (select weight from public.hotel_compset_members where group_id = gid) <> 3 then raise exception 'mise à jour'; end if;
  perform pg_temp.refused(format('select public.save_compset_group(%L,%L,''P'',''primary'',null,true,1,pg_temp.members(''a1''))', a1, gid), 'P0001', 'version périmée');
  perform pg_temp.refused(format('select public.save_compset_group(%L,null,''Autre'',''primary'',null,true,null,pg_temp.members(''a1''))', a1), '23505', 'second principal');
  perform pg_temp.refused(format('select public.save_compset_group(%L,null,''Vide'',''custom'',null,true,null,''[]'')', a1), '22023', 'groupe vide');
  perform pg_temp.refused(format('select public.save_compset_group(%L,null,''Croisé'',''custom'',null,true,null,pg_temp.members(''a2''))', a1), '23503', 'concurrent d''un autre hôtel');
  perform pg_temp.refused(format('select public.save_compset_group(%L,null,''Poids'',''custom'',null,true,null,pg_temp.members(''a1'',0))', a1), '23514', 'poids nul');
  perform public.save_competitor_category_mappings(a1, current_setting('t.c_a1')::uuid, jsonb_build_array(jsonb_build_object('label','Classic','roomTypeId',current_setting('t.rt_a1'),'quality','comparable')), null);
  perform pg_temp.refused(format('select public.save_competitor_category_mappings(%L,%L,''[]'',null)', a1, current_setting('t.c_a1')), 'P0001', 'correspondances périmées');
  perform pg_temp.refused(format('select public.create_compset_competitor(%L,''  concurrent '',null,null,null)', a1), '23505', 'doublon de nom');
  insert into public.hotel_own_channel_rate_observations(organization_id, hotel_id, stay_date, channel, is_direct, observed_at, availability_status, rate_amount, currency, los_nights, guests_count, created_by)
    values (current_setting('t.o_a')::uuid, a1, '2027-02-01', 'Site', true, now(), 'available', 120, 'EUR', 1, 2, current_setting('t.rm_a')::uuid);
  perform pg_temp.refused(format('insert into public.hotel_own_channel_rate_observations(organization_id, hotel_id, stay_date, channel, is_direct, observed_at, availability_status, rate_amount, currency, los_nights, guests_count, created_by) values (%L,%L,''2027-02-01'',''X'',false,now(),''sold_out'',10,''EUR'',1,2,%L)', current_setting('t.o_a'), a1, current_setting('t.rm_a')), '23514', 'complet avec un prix');
  if (select count(*) from public.hotel_compset_audit_logs) <> 3 then raise exception 'journal incomplet'; end if;
  perform pg_temp.refused('update public.hotel_compset_audit_logs set action = ''group_created''', '42501', 'journal modifiable');
  perform pg_temp.refused('delete from public.hotel_compset_audit_logs', '42501', 'journal effaçable');
  perform pg_temp.refused('delete from public.hotel_own_channel_rate_observations', '42501', 'relevé effaçable');
end $$;

select pg_temp.act('viewer');
do $$ begin
  if (select count(*) from public.hotel_compset_groups) <> 1 then raise exception 'lecteur : lecture attendue'; end if;
  perform pg_temp.refused(format('select public.save_compset_group(%L,null,''X'',''custom'',null,true,null,pg_temp.members(''a1''))', current_setting('t.a1')), '42501', 'écriture lecteur');
  perform pg_temp.refused(format('insert into public.hotel_compset_groups(organization_id,hotel_id,name,kind) values (%L,%L,''Y'',''custom'')', current_setting('t.o_a'), current_setting('t.a1')), '42501', 'insertion directe lecteur');
  update public.hotel_compset_groups set name = 'piraté';
  if exists (select 1 from public.hotel_compset_groups where name = 'piraté') then raise exception 'lecteur a modifié'; end if;
end $$;

select pg_temp.act('rm_b');
do $$ begin
  if (select count(*) from public.hotel_compset_groups) + (select count(*) from public.hotel_compset_members) + (select count(*) from public.hotel_competitor_category_mappings)
   + (select count(*) from public.hotel_own_channel_rate_observations) + (select count(*) from public.hotel_compset_audit_logs) <> 0 then raise exception 'fuite entre organisations'; end if;
  perform pg_temp.refused(format('select public.save_compset_group(%L,%L,''X'',''custom'',null,true,2,pg_temp.members(''a1''))', current_setting('t.a1'), current_setting('t.g')), 'P0002', 'écriture inter-organisation');
  perform pg_temp.refused(format('select public.save_compset_group(%L,%L,''X'',''custom'',null,true,2,pg_temp.members(''b1''))', current_setting('t.b1'), current_setting('t.g')), '22023', 'groupe d''un autre hôtel');
end $$;
reset role;
set local role anon;
do $$ begin
  perform pg_temp.refused('select 1 from public.hotel_compset_groups', '42501', 'anon lit');
  perform pg_temp.refused('select public.create_compset_competitor(gen_random_uuid(),''x'',null,null,null)', '42501', 'anon exécute');
exception when others then raise; end $$;
reset role;
select 'COMPSET_OK';
rollback;
