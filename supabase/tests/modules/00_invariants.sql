-- Invariants valables pour TOUTE table publique, y compris celles des modules à venir.
begin;
do $$
declare bad text;
begin
  select string_agg(c.relname, ', ') into bad from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and not c.relrowsecurity;
  if bad is not null then raise exception 'RLS désactivée : %', bad; end if;

  select string_agg(c.relname, ', ') into bad from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
     and (has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'));
  if bad is not null then raise exception 'anon peut écrire : %', bad; end if;

  select string_agg(tablename || '.' || policyname, ', ') into bad from pg_policies
   where schemaname = 'public' and cmd <> 'SELECT' and (btrim(coalesce(qual, '')) = 'true' or btrim(coalesce(with_check, '')) = 'true');
  if bad is not null then raise exception 'Écriture sans périmètre : %', bad; end if;

  -- Une table qui porte hotel_id n'est jamais lisible sans contrôle de périmètre.
  select string_agg(p.tablename || '.' || p.policyname, ', ') into bad from pg_policies p
    join information_schema.columns c on c.table_schema = 'public' and c.table_name = p.tablename and c.column_name = 'hotel_id'
   where p.schemaname = 'public' and btrim(coalesce(p.qual, '')) = 'true';
  if bad is not null then raise exception 'Lecture inter-hôtels : %', bad; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace) and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x like 'search_path=%');
  if bad is not null then raise exception 'SECURITY DEFINER sans search_path : %', bad; end if;

  select string_agg(c.relname, ', ') into bad from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
     and not coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false);
  if bad is not null then raise exception 'Vue sans security_invoker : %', bad; end if;
end $$;

-- MFA : aal1 refusé, aal2 accepté.
do $$
begin
  perform set_config('request.jwt.claims', '{"aal":"aal1"}', true);
  begin perform flowtym_private.require_aal2(); raise exception 'aal1 accepté';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', '{"aal":"aal2"}', true);
  perform flowtym_private.require_aal2();
end $$;
select 'INVARIANTS_OK';
rollback;
