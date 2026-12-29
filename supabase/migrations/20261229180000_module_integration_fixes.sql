-- PostgREST rejoue sans fin une transaction qui échoue en 40001 (serialization_failure) : la requête
-- ne répond jamais au lieu d'annoncer le conflit. VERSION_CONFLICT passe en P0001 (réponse immédiate).
-- Le corps des fonctions est inchangé par ailleurs. NON appliquée à la base réelle.
begin;
do $$
declare f record; n int := 0;
begin
  for f in select p.oid, pg_get_functiondef(p.oid) as def from pg_proc p
           where p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace) and p.prokind = 'f'
             and p.prosrc like '%''40001''%' loop
    execute replace(f.def, '''40001''', '''P0001''');
    n := n + 1;
  end loop;
  raise notice 'fonctions corrigées : %', n;
end $$;

-- Périmètre de veille : l'écran Paramètres mettait à jour public.hotels directement, ce que la RLS
-- refuse (aucune ligne modifiée, succès affiché à tort). Écriture contrôlée et journalisée.
create or replace function flowtym_private.set_hotel_event_radii_internal(p_hotel_id uuid, p_main numeric, p_extended numeric) returns void
language plpgsql security definer set search_path = pg_catalog, public, flowtym_private as $$
declare b public.hotels;
begin
  if (select auth.uid()) is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into b from public.hotels where id = p_hotel_id for update;
  if not found or not flowtym_private.can_manage_hotel(b.id, b.organization_id) then raise exception 'HOTEL_SCOPE_FORBIDDEN' using errcode = '42501'; end if;
  if p_main is null or p_extended is null or p_main <= 0 or p_main > 100 or p_extended < p_main or p_extended > 200 then
    raise exception 'RADIUS_INVALID' using errcode = '22023';
  end if;
  update public.hotels set main_radius_km = p_main, extended_radius_km = p_extended, updated_at = clock_timestamp() where id = p_hotel_id;
  insert into public.hotel_settings_audit_logs(organization_id, hotel_id, actor_user_id, action_type, entity_type, entity_id, before_state, after_state)
  values (b.organization_id, b.id, (select auth.uid()), 'event_radii_updated', 'hotel', b.id,
    jsonb_build_object('main_radius_km', b.main_radius_km, 'extended_radius_km', b.extended_radius_km),
    jsonb_build_object('main_radius_km', p_main, 'extended_radius_km', p_extended));
end $$;
create or replace function public.set_hotel_event_radii(p_hotel_id uuid, p_main numeric, p_extended numeric) returns void
language sql security invoker set search_path = '' as $$ select flowtym_private.set_hotel_event_radii_internal(p_hotel_id, p_main, p_extended) $$;
revoke all on function flowtym_private.set_hotel_event_radii_internal(uuid, numeric, numeric), public.set_hotel_event_radii(uuid, numeric, numeric) from public, anon;
grant execute on function flowtym_private.set_hotel_event_radii_internal(uuid, numeric, numeric), public.set_hotel_event_radii(uuid, numeric, numeric) to authenticated;
commit;
