-- Administration : une attaque = un contrôle. Migrations 20261229170000 et 20261229171000.
-- Base ISOLÉE uniquement ; tout est annulé. Numéros repris dans docs/SECURITY.md.
begin;
alter table auth.users add column if not exists email_confirmed_at timestamptz;

-- Outils de test : endosser un compte, exiger un échec précis, exiger une valeur.
create function public.t_as(p_who text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claim.sub', case p_who when 'nobody' then '' else current_setting('t.' || p_who) end, true),
         set_config('request.jwt.claims', jsonb_build_object('aal', p_aal)::text, true) $$;
create function public.t_fail(p_label text, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm !~ p_pattern and sqlstate !~ p_pattern then raise exception '[%] mauvais refus : % (%)', p_label, sqlerrm, sqlstate; end if;
    return;
  end;
  raise exception '[%] ATTAQUE RÉUSSIE : %', p_label, p_sql;
end $$;
create function public.t_eq(p_label text, p_sql text, p_expected text) returns void language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  if v is distinct from p_expected then raise exception '[%] attendu %, obtenu %', p_label, p_expected, v; end if;
end $$;

do $$
declare w text; id uuid; o_a uuid; o_b uuid; a1 uuid; a2 uuid; b1 uuid;
begin
  foreach w in array array['admin_a','admin_a2','rm_a','gm_a','rm_a1','viewer_a1','integ_a1','admin_b','super','new_user','outsider'] loop
    id := gen_random_uuid(); perform set_config('t.' || w, id::text, true);
    insert into auth.users (id, email, email_confirmed_at) values (id, w || '@test.invalid', now());
  end loop;
  insert into public.organizations (name, slug) values ('Org A', 'adm-a') returning organizations.id into o_a;
  insert into public.organizations (name, slug) values ('Org B', 'adm-b') returning organizations.id into o_b;
  insert into public.hotels (organization_id, name, city, country, updated_at) values (o_a, 'A1', 'Paris', 'FR', '2026-01-01') returning hotels.id into a1;
  insert into public.hotels (organization_id, name, city, country) values (o_a, 'A2', 'Paris', 'FR') returning hotels.id into a2;
  insert into public.hotels (organization_id, name, city, country) values (o_b, 'B1', 'Lyon', 'FR') returning hotels.id into b1;
  insert into public.users (id, organization_id, email, role)
  select current_setting('t.' || x.w)::uuid, x.o, x.w || '@test.invalid', x.r from (values
    ('admin_a', o_a, 'admin'), ('admin_a2', o_a, 'admin'), ('rm_a', o_a, 'revenue_manager'), ('gm_a', o_a, 'gm'), ('rm_a1', o_a, 'analyst'),
    ('viewer_a1', o_a, 'analyst'), ('integ_a1', o_a, 'integration'), ('admin_b', o_b, 'admin'), ('super', null, 'super_admin'),
    ('new_user', null, 'analyst'), ('outsider', null, 'analyst')) as x(w, o, r);
  insert into public.hotel_memberships (organization_id, hotel_id, user_id, membership_role) values
    (o_a, a1, current_setting('t.gm_a')::uuid, 'hotel_gm'), (o_a, a1, current_setting('t.rm_a1')::uuid, 'revenue_manager'),
    (o_a, a1, current_setting('t.viewer_a1')::uuid, 'viewer'),
    -- Compte technique avec un rattachement « revenue_manager » posé à tort : il ne doit rien y gagner.
    (o_a, a1, current_setting('t.integ_a1')::uuid, 'revenue_manager');
  perform set_config('t.o_a', o_a::text, true), set_config('t.o_b', o_b::text, true), set_config('t.a1', a1::text, true),
          set_config('t.a2', a2::text, true), set_config('t.b1', b1::text, true);
end $$;

-- ===========================================================================
-- A. Droits par hôtel
-- ===========================================================================
set local role authenticated;
do $$
declare o_a uuid := current_setting('t.o_a')::uuid; a1 uuid := current_setting('t.a1')::uuid; a2 uuid := current_setting('t.a2')::uuid;
        b1 uuid := current_setting('t.b1')::uuid; w text; ins text := 'insert into public.competitor_hotels(organization_id, hotel_id, competitor_name) values (%L, %L, %L)';
begin
  perform public.t_as('rm_a1');
  execute format(ins, o_a, a1, 'C-ok');                                                            -- son hôtel : oui
  perform public.t_eq('A1', format('select flowtym_private.can_manage_hotel(%L,%L)', a1, o_a), 'true');
  perform public.t_fail('A2 RM d''un hôtel écrit sur un autre', format(ins, o_a, a2, 'x'), '42501');
  perform public.t_fail('A3 RM d''un hôtel écrit hors organisation', format(ins, current_setting('t.o_b'), b1, 'x'), '42501');
  perform public.t_fail('A4 organisation falsifiée (FK composite)', format(ins, current_setting('t.o_b'), a1, 'x'), '42501|23503');
  perform public.t_eq('A5 ne voit pas A2', format('select count(*) from public.hotels where id = %L', a2), '0');
  update public.competitor_hotels set hotel_id = a1 where hotel_id = a1;                            -- déplacement neutre permis
  perform public.t_fail('A6 déplacer une ligne vers un hôtel non géré', format('update public.competitor_hotels set hotel_id = %L where hotel_id = %L', a2, a1), '42501');
  foreach w in array array['gm_a','viewer_a1','integ_a1'] loop
    perform public.t_as(w);
    perform public.t_fail('A7 lecture seule : ' || w, format(ins, o_a, a1, 'x'), '42501');
    perform public.t_eq('A7 ' || w, format('select flowtym_private.can_manage_hotel(%L,%L)', a1, o_a), 'false');
  end loop;
  perform public.t_as('rm_a');
  execute format(ins, o_a, a2, 'C-org');                                                           -- RM d'organisation inchangé
  perform public.t_as('rm_a1');
  perform public.t_eq('A8 my_hotel_access', format('select public.my_hotel_access(%L)->>''canManage''', a1), 'true');
  perform public.t_eq('A8 hôtel invisible', format('select public.my_hotel_access(%L)', a2), null);
end $$;

-- ===========================================================================
-- B. Élévation de privilèges
-- ===========================================================================
do $$
declare o_a text := current_setting('t.o_a'); o_b text := current_setting('t.o_b'); a1 text := current_setting('t.a1'); b1 text := current_setting('t.b1'); w text;
begin
  -- Écritures directes par l'API de données (affectation de masse comprise).
  foreach w in array array['viewer_a1','rm_a','admin_a','super'] loop
    perform public.t_as(w, 'aal2');
    perform public.t_fail('B1 ' || w, 'update public.users set role = ''super_admin'' where id = auth.uid()', '42501');
    perform public.t_fail('B1 ' || w, 'insert into public.users(id, email, role) values (gen_random_uuid(), ''x@x.fr'', ''admin'')', '42501');
    perform public.t_fail('B2 ' || w, format('insert into public.hotel_memberships(organization_id, hotel_id, user_id, membership_role) values (%L,%L,auth.uid(),''revenue_manager'')', o_a, a1), '42501');
    perform public.t_fail('B2 ' || w, 'update public.hotel_memberships set membership_role = ''revenue_manager'' where user_id = auth.uid()', '42501');
    perform public.t_fail('B2 ' || w, 'delete from public.hotel_memberships', '42501');
    perform public.t_fail('B3 ' || w, format('insert into public.hotels(organization_id, name, city, country) values (%L,''X'',''X'',''FR'')', o_a), '42501');
    perform public.t_fail('B3 ' || w, format('update public.hotels set organization_id = %L', o_a), '42501');
    perform public.t_fail('B3 ' || w, 'insert into public.organizations(name, slug) values (''X'',''x'')', '42501');
  end loop;

  -- RPC par un non-administrateur.
  foreach w in array array['viewer_a1','gm_a','rm_a1','rm_a','integ_a1','new_user'] loop
    perform public.t_as(w, 'aal2');
    perform public.t_fail('B4 ' || w, format('select public.admin_list_members(%L)', o_a), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.admin_set_member_role(%L, auth.uid(), ''admin'', ''analyst'')', o_a), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.admin_set_hotel_access(%L, auth.uid(), %L, ''revenue_manager'')', o_a, a1), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.admin_create_invitation(%L, ''x@test.invalid'', ''admin'')', o_a), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.admin_create_hotel(%L, ''{}'')', o_a), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.create_privacy_request(%L, ''export'')', o_a), 'ORG_SCOPE_FORBIDDEN');
    perform public.t_fail('B4 ' || w, format('select public.admin_organization_usage(%L)', o_a), 'ORG_SCOPE_FORBIDDEN');
  end loop;

  -- Administrateur, contre lui-même, le rôle plateforme et sans MFA.
  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('B5 se promouvoir', format('select public.admin_set_member_role(%L, auth.uid(), ''revenue_manager'', ''admin'')', o_a), 'SELF_CHANGE_FORBIDDEN');
  perform public.t_fail('B5 se rattacher', format('select public.admin_set_hotel_access(%L, auth.uid(), %L, ''revenue_manager'')', o_a, a1), 'SELF_CHANGE_FORBIDDEN');
  perform public.t_fail('B5 se désactiver', format('select public.admin_set_member_active(%L, auth.uid(), false)', o_a), 'SELF_CHANGE_FORBIDDEN');
  perform public.t_fail('B6 créer un super_admin', format('select public.admin_set_member_role(%L, %L, ''super_admin'', ''analyst'')', o_a, current_setting('t.viewer_a1')), 'ROLE_NOT_ASSIGNABLE');
  perform public.t_fail('B6 inviter un super_admin', format('select public.admin_create_invitation(%L, ''x@test.invalid'', ''super_admin'')', o_a), 'ROLE_NOT_ASSIGNABLE');
  perform public.t_fail('B7 créer une organisation', 'select public.admin_create_organization(''Pirate'')', 'ORG_SCOPE_FORBIDDEN');
  perform public.t_fail('B7 changer son offre', format('select public.admin_set_subscription(%L, ''groupe'', ''active'', null, null, 0)', o_a), 'ORG_SCOPE_FORBIDDEN');
  perform public.t_as('admin_a', 'aal1');
  perform public.t_fail('B8 sans MFA', format('select public.admin_set_member_role(%L, %L, ''gm'', ''analyst'')', o_a, current_setting('t.viewer_a1')), 'MFA_REQUIRED');
  perform public.t_fail('B8 sans MFA', format('select public.admin_set_member_active(%L, %L, false)', o_a, current_setting('t.viewer_a1')), 'MFA_REQUIRED');
  perform public.t_fail('B8 sans MFA', format('select public.admin_set_hotel_access(%L, %L, %L, null)', o_a, current_setting('t.viewer_a1'), a1), 'MFA_REQUIRED');
  perform public.t_fail('B8 sans MFA', format('select public.admin_create_invitation(%L, ''x@test.invalid'', ''admin'')', o_a), 'MFA_REQUIRED');
  perform public.t_fail('B8 sans MFA', format('select public.create_privacy_request(%L, ''deletion'', ''Org A'', ''motif valable'')', o_a), 'MFA_REQUIRED');
  perform public.t_fail('B8 sans MFA', format('select public.admin_set_hotel_active(%L, %L, false)', o_a, a1), 'MFA_REQUIRED');
  perform public.t_as('super', 'aal1');
  perform public.t_fail('B8 super sans MFA', 'select public.admin_create_organization(''Nouvelle'')', 'MFA_REQUIRED');

  -- Briques internes inaccessibles.
  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('B9', format('select flowtym_private.log_access_change(%L, ''member_role_changed'')', o_a), '42501');
  perform public.t_fail('B9', format('select flowtym_private.lock_member_for_admin(%L, %L)', o_a, current_setting('t.viewer_a1')), '42501');
  perform public.t_fail('B9', format('select flowtym_private.assert_quota(%L, ''users'', 1)', o_b), '42501');
end $$;

-- ===========================================================================
-- C. Accès à une autre organisation (IDOR) et énumération
-- ===========================================================================
do $$
declare o_a text := current_setting('t.o_a'); o_b text := current_setting('t.o_b'); a1 text := current_setting('t.a1'); b1 text := current_setting('t.b1');
        victim text := current_setting('t.viewer_a1'); ghost text := gen_random_uuid()::text; e1 text; e2 text; org text;
begin
  perform public.t_as('admin_b', 'aal2');
  perform public.t_fail('C1', format('select public.admin_list_members(%L)', o_a), 'ORG_SCOPE_FORBIDDEN');
  perform public.t_fail('C1', format('select public.admin_set_member_role(%L, %L, ''admin'', ''analyst'')', o_a, victim), 'ORG_SCOPE_FORBIDDEN');
  perform public.t_fail('C2 sa propre organisation, membre d''autrui', format('select public.admin_set_member_role(%L, %L, ''admin'', ''analyst'')', o_b, victim), 'MEMBER_NOT_FOUND');
  perform public.t_fail('C2', format('select public.admin_set_member_active(%L, %L, false)', o_b, victim), 'MEMBER_NOT_FOUND');
  perform public.t_fail('C3 créer un hôtel chez autrui', format('select public.admin_create_hotel(%L, ''{"name":"X1","city":"Paris","country":"FR","timezone":"Europe/Paris","currency":"EUR"}'')', o_a), 'ORG_SCOPE_FORBIDDEN');
  perform public.t_fail('C3 modifier la fiche d''autrui', format('select public.update_hotel_profile(%L, ''{"name":"X1"}'', null)', a1), 'HOTEL_SCOPE_FORBIDDEN');
  perform public.t_fail('C3 archiver l''hôtel d''autrui', format('select public.admin_set_hotel_active(%L, %L, false)', o_b, a1), 'HOTEL_NOT_FOUND');
  perform public.t_fail('C3 démarrage d''autrui', format('select public.save_hotel_onboarding(%L, ''identity'', null, null, 0)', a1), 'HOTEL_NOT_FOUND');
  perform public.t_fail('C3 référentiel d''autrui', format('select public.save_hotel_referential(%L, ''room_types'', ''[{"code":"X","name":"XX"}]'')', a1), 'HOTEL_NOT_FOUND');
  perform public.t_eq('C3 faits d''autrui', format('select public.hotel_onboarding_facts(%L)', a1), null);
  perform public.t_fail('C4 inviter vers l''hôtel d''autrui', format('select public.admin_create_invitation(%L, ''c4@test.invalid'', ''gm'', %L)', o_b, jsonb_build_array(jsonb_build_object('hotelId', a1, 'role', 'viewer'))), 'HOTEL_NOT_FOUND');
  perform public.t_eq('C5 offre d''autrui', format('select public.organization_has_feature(%L, ''compset'')', o_a), 'false');
  perform public.t_eq('C5 exportables', format('select count(*) from public.organization_access_audit_logs where organization_id = %L', o_a), '0');
  -- Même message pour « n'existe pas » et « appartient à un autre » : organisation, membre, hôtel.
  foreach org in array array[o_a, ghost] loop
    begin perform public.admin_list_members(org::uuid); exception when others then if org = o_a then e1 := sqlerrm; else e2 := sqlerrm; end if; end;
  end loop;
  if e1 is distinct from e2 then raise exception '[C6] énumération d''organisations : % / %', e1, e2; end if;
  perform public.t_fail('C6 membre inexistant', format('select public.admin_set_member_active(%L, %L, false)', o_b, ghost), 'MEMBER_NOT_FOUND');
  perform public.t_fail('C6 hôtel inexistant', format('select public.update_hotel_profile(%L, ''{"name":"X1"}'', null)', ghost), 'HOTEL_SCOPE_FORBIDDEN');
  -- Une adresse déjà inscrite ailleurs n'est pas révélée à l'invitant.
  perform public.t_eq('C7', format('select (public.admin_create_invitation(%L, ''viewer_a1@test.invalid'', ''revenue_manager''))->>''id'' is not null', o_b), 'true');
end $$;

-- ===========================================================================
-- D. Membres : parcours normal, dernier administrateur, effet immédiat
-- ===========================================================================
do $$
declare o_a uuid := current_setting('t.o_a')::uuid; a1 uuid := current_setting('t.a1')::uuid; a2 uuid := current_setting('t.a2')::uuid; v uuid := current_setting('t.viewer_a1')::uuid;
        ad2 uuid := current_setting('t.admin_a2')::uuid; r jsonb;
begin
  perform public.t_as('admin_a', 'aal2');
  if jsonb_array_length(public.admin_list_members(o_a)) <> 7 then raise exception 'D1 liste des membres : %', public.admin_list_members(o_a); end if;
  r := public.admin_set_hotel_access(o_a, v, a2, 'revenue_manager', 'renfort');
  perform public.t_fail('D2 rôle technique sur un humain', format('select public.admin_set_hotel_access(%L,%L,%L,''integration'')', o_a, v, a1), 'HOTEL_ROLE_NOT_ASSIGNABLE');
  perform public.t_fail('D2 rôle humain sur un compte technique', format('select public.admin_set_hotel_access(%L,%L,%L,''revenue_manager'')', o_a, current_setting('t.integ_a1'), a2), 'HOTEL_ROLE_NOT_ASSIGNABLE');
  perform public.t_as('viewer_a1');
  perform public.t_eq('D3 gère A2', format('select flowtym_private.can_manage_hotel(%L,%L)', a2, o_a), 'true');
  perform public.t_eq('D3 pas A1', format('select flowtym_private.can_manage_hotel(%L,%L)', a1, o_a), 'false');
  perform public.t_as('admin_a', 'aal2');
  perform public.admin_set_hotel_access(o_a, v, a2, null, 'fin de mission');
  perform public.t_as('viewer_a1');
  perform public.t_eq('D4 retrait immédiat', format('select count(*) from public.hotels where id = %L', a2), '0');

  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('D5 rôle lu périmé', format('select public.admin_set_member_role(%L,%L,''gm'',''admin'')', o_a, v), 'VERSION_CONFLICT');
  perform public.admin_set_member_role(o_a, v, 'gm', 'analyst', 'promotion');
  -- Désactivation : le jeton en cours ne sert plus à rien, y compris dans les fonctions definer.
  perform public.admin_set_member_active(o_a, current_setting('t.rm_a')::uuid, false, 'départ');
  perform public.t_as('rm_a', 'aal2');
  perform public.t_eq('D6 profil', 'select count(*) from public.users', '0');
  perform public.t_eq('D6 hôtels', 'select count(*) from public.hotels', '0');
  perform public.t_eq('D6 organisations', 'select count(*) from public.organizations', '0');
  perform public.t_eq('D6 données', 'select count(*) from public.competitor_hotels', '0');
  perform public.t_eq('D6 can_ingest', format('select flowtym_private.can_ingest_hotel(%L,%L)', a1, o_a), 'false');
  perform public.t_fail('D6 écriture', format('insert into public.competitor_hotels(organization_id, hotel_id, competitor_name) values (%L,%L,''z'')', o_a, a1), '42501');
  perform public.t_fail('D6 fonction definer', format('select public.update_hotel_coordinates(%L, 48.8, 2.3)', a1), '.');
  perform public.t_fail('D6 fiche', format('select public.update_hotel_profile(%L, ''{"name":"X1"}'', null)', a1), 'HOTEL_SCOPE_FORBIDDEN');
  perform public.t_as('admin_a', 'aal2');
  perform public.admin_set_member_active(o_a, current_setting('t.rm_a')::uuid, true, 'retour');
  perform public.t_as('rm_a');
  perform public.t_eq('D6 réactivé', 'select count(*) from public.hotels', '2');

  -- Dernier administrateur. admin_a2 crée une invitation, puis est rétrogradé : elle tombe.
  perform public.t_as('admin_a2', 'aal2');
  r := public.admin_create_invitation(o_a, 'outsider@test.invalid', 'admin');
  perform set_config('t.stale_token', r->>'token', true);
  perform public.t_as('admin_a', 'aal2');
  perform public.admin_set_member_role(o_a, ad2, 'analyst', 'admin', 'réorganisation');
  perform public.t_as('outsider');
  perform public.t_fail('D7 invitation d''un administrateur déchu', format('select public.accept_invitation(%L)', current_setting('t.stale_token')), 'INVITATION_REVOKED');
  perform public.t_as('super', 'aal2');
  perform public.t_fail('D8 dernier administrateur rétrogradé', format('select public.admin_set_member_role(%L,%L,''gm'',''admin'')', o_a, current_setting('t.admin_a')), 'LAST_ADMIN');
  perform public.t_fail('D8 dernier administrateur désactivé', format('select public.admin_set_member_active(%L,%L,false)', o_a, current_setting('t.admin_a')), 'LAST_ADMIN');
  -- Passage en compte technique : perd toute lecture générale et garde des rattachements techniques.
  perform public.t_as('admin_a', 'aal2');
  perform public.admin_set_member_role(o_a, current_setting('t.gm_a')::uuid, 'integration', 'gm', null);
  perform public.t_eq('D9', format('select membership_role from public.hotel_memberships where user_id = %L', current_setting('t.gm_a')), 'integration');
end $$;

-- ===========================================================================
-- E. Invitations
-- ===========================================================================
do $$
declare o_a uuid := current_setting('t.o_a')::uuid; a1 uuid := current_setting('t.a1')::uuid; r jsonb; tok text; i1 uuid;
begin
  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('E1 membre existant', format('select public.admin_create_invitation(%L, ''RM_A@test.invalid'', ''admin'')', o_a), 'ALREADY_MEMBER');
  perform public.t_fail('E1 lecteur sans hôtel', format('select public.admin_create_invitation(%L, ''e1@test.invalid'', ''gm'')', o_a), 'HOTEL_REQUIRED');
  perform public.t_fail('E1 durée', format('select public.admin_create_invitation(%L, ''e1@test.invalid'', ''admin'', ''[]'', 90)', o_a), 'EXPIRY_INVALID');
  r := public.admin_create_invitation(o_a, ' New_User@test.invalid ', 'gm', jsonb_build_array(jsonb_build_object('hotelId', a1, 'role', 'revenue_manager')));
  tok := r->>'token'; i1 := (r->>'id')::uuid;
  if length(tok) <> 64 then raise exception 'E2 jeton trop court'; end if;
  perform public.t_fail('E2 doublon', format('select public.admin_create_invitation(%L, ''new_user@test.invalid'', ''admin'')', o_a), 'INVITATION_ALREADY_PENDING');
  perform public.t_fail('E3 empreinte illisible', 'select token_hash from public.organization_invitations', '42501');
  perform public.t_eq('E3 jeton absent du journal', format('select count(*) from public.organization_access_audit_logs where after_state::text like ''%%%s%%''', tok), '0');
  perform public.t_fail('E3 écriture directe', 'update public.organization_invitations set org_role = ''admin''', '42501');
  perform public.t_fail('E3 écriture directe', format('insert into public.organization_invitation_hotels values (%L,%L,%L,''viewer'')', i1, o_a, a1), '42501');
  -- Vol de lien : un autre compte ne peut rien en faire et n'apprend rien.
  perform public.t_as('outsider');
  perform public.t_fail('E4 lien volé', format('select public.accept_invitation(%L)', tok), '^INVITATION_INVALID$');
  perform public.t_fail('E4 jeton inventé', 'select public.accept_invitation(repeat(''a'',64))', '^INVITATION_INVALID$');
  perform public.t_fail('E4 jeton nul', 'select public.accept_invitation(null)', '^INVITATION_INVALID$');
  perform public.t_as('viewer_a1');
  perform public.t_eq('E4 invitations invisibles', 'select count(id) from public.organization_invitations', '0');
  -- Adresse usurpée : inscrit avec l'adresse de l'invité, sans l'avoir confirmée.
  reset role;
  update auth.users set email_confirmed_at = null where email = 'new_user@test.invalid';
  set local role authenticated;
  perform public.t_as('new_user');
  perform public.t_fail('E5 adresse non confirmée', format('select public.accept_invitation(%L)', tok), 'EMAIL_NOT_CONFIRMED');
  reset role;
  update auth.users set email_confirmed_at = now() where email = 'new_user@test.invalid';
  update public.organization_invitations set expires_at = now() - interval '1 minute' where id = i1;
  set local role authenticated;
  perform public.t_fail('E6 expirée', format('select public.accept_invitation(%L)', tok), 'INVITATION_EXPIRED');
  reset role; update public.organization_invitations set expires_at = now() + interval '1 day' where id = i1; set local role authenticated;
  r := public.accept_invitation(tok);
  perform public.t_eq('E7 rôle', 'select role from public.users', 'gm');
  perform public.t_eq('E7 gère A1', format('select flowtym_private.can_manage_hotel(%L,%L)', a1, o_a), 'true');
  perform public.t_fail('E7 rejeu', format('select public.accept_invitation(%L)', tok), 'INVITATION_ACCEPTED');
  -- Changer d'organisation par invitation : refusé (viewer_a1 invité par B en C7).
  perform public.t_as('admin_b', 'aal2');
  perform public.admin_revoke_invitation(current_setting('t.o_b')::uuid, (select id from public.organization_invitations where email = 'viewer_a1@test.invalid'));
  r := public.admin_create_invitation(current_setting('t.o_b')::uuid, 'viewer_a1@test.invalid', 'admin');
  perform public.t_fail('E8 révoquer celle d''autrui', format('select public.admin_revoke_invitation(%L, %L)', current_setting('t.o_b'), i1), 'INVITATION_NOT_FOUND');
  perform public.t_as('viewer_a1');
  perform public.t_fail('E9 déjà dans une organisation', format('select public.accept_invitation(%L)', r->>'token'), 'ALREADY_IN_ORGANIZATION');
end $$;

-- ===========================================================================
-- F. Hôtels, champs non autorisés, bornes, quotas, offres
-- ===========================================================================
do $$
declare o_a uuid := current_setting('t.o_a')::uuid; o_b text := current_setting('t.o_b'); a1 uuid := current_setting('t.a1')::uuid; r jsonb; h uuid; ts timestamptz;
  ok jsonb := '{"name":"A3","city":"Nice","country":"FR","timezone":"Europe/Paris","currency":"EUR","room_count":40}';
begin
  -- Affectation de masse : champ hors liste, à la création comme à la modification.
  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('F1', format('select public.admin_create_hotel(%L, %L)', o_a, ok || jsonb_build_object('organization_id', o_b)), 'FIELD_NOT_ALLOWED');
  perform public.t_as('rm_a1');
  select updated_at into ts from public.hotels where id = a1;
  perform public.t_fail('F1', format('select public.update_hotel_profile(%L, %L, %L)', a1, jsonb_build_object('organization_id', o_b), ts), 'FIELD_NOT_ALLOWED');
  perform public.t_fail('F1', format('select public.update_hotel_profile(%L, ''{"is_active":"false"}'', %L)', a1, ts), 'FIELD_NOT_ALLOWED');
  perform public.t_fail('F2 fuseau', format('select public.update_hotel_profile(%L, ''{"timezone":"Mars/Base"}'', %L)', a1, ts), 'TIMEZONE_UNKNOWN');
  perform public.t_fail('F2 bornes', format('select public.update_hotel_profile(%L, ''{"rate_floor":300,"rate_ceiling":100}'', %L)', a1, ts), 'RATE_BOUNDS_INVALID');
  perform public.t_fail('F2 NaN', format('select public.update_hotel_profile(%L, ''{"rate_floor":"NaN","rate_ceiling":100}'', %L)', a1, ts), 'FIELD_INVALID');
  perform public.t_fail('F2 version', format('select public.update_hotel_profile(%L, ''{"name":"Z1"}'', ''2020-01-01'')', a1), 'VERSION_CONFLICT');
  perform public.update_hotel_profile(a1, '{"rate_floor":80,"rate_ceiling":300,"max_rate_change_pct":15,"room_count":30}', ts);
  perform public.t_eq('F3 bornes synchronisées', format('select floor_rate::int || ''/'' || ceiling_rate::int from public.hotel_parameters_profiles where hotel_id = %L', a1), '80/300');
  perform public.t_eq('F3 journal', format('select count(*) from public.hotel_settings_audit_logs where hotel_id = %L and action_type = ''hotel_profile_updated'' and actor_user_id = auth.uid()', a1), '1');
  perform public.save_hotel_referential(a1, 'room_types', '[{"code":"dbl","name":"Double","roomsCount":30}]');
  perform public.save_hotel_referential(a1, 'room_types', '[{"code":"DBL","name":"Double sup","roomsCount":30}]');
  perform public.save_hotel_onboarding(a1, 'compset', '{"compset":"Aucun hôtel comparable"}', '[]', 0);
  perform public.t_fail('F4 étape obligatoire écartée', format('select public.save_hotel_onboarding(%L, ''compset'', ''{"room_types":"non merci"}'', ''[]'', 1)', a1), 'NOT_APPLICABLE_INVALID');
  perform public.t_eq('F4 faits', format('select jsonb_array_length(f->''roomTypes'') || ''/'' || (f->''progress''->>''version'') from public.hotel_onboarding_facts(%L) f', a1), '1/1');
  perform public.t_as('viewer_a1');
  perform public.t_fail('F5 lecteur', format('select public.save_hotel_referential(%L, ''room_types'', ''[{"code":"X","name":"XX"}]'')', a1), 'HOTEL_SCOPE_FORBIDDEN');

  -- Offre par défaut : tout ouvert, y compris une fonction inconnue du catalogue.
  perform public.t_eq('F6 défaut', format('select public.organization_has_feature(%L, ''module_futur'')', o_a), 'true');
  perform public.t_as('super', 'aal2');
  perform public.admin_set_subscription(o_a, 'essentiel', 'trialing', '2027-01-01', '2027-01-31', 0, 'essai');
  perform public.t_fail('F7 version', format('select public.admin_set_subscription(%L, ''avance'', ''active'', null, null, 0)', o_a), 'VERSION_CONFLICT');
  perform public.t_as('admin_a', 'aal2');
  perform public.t_eq('F7', format('select public.organization_has_feature(%L, ''automation'')', o_a), 'false');
  perform public.t_eq('F7', format('select public.organization_has_feature(%L, ''forecasting'')', o_a), 'true');
  perform public.t_fail('F8 quota hôtels', format('select public.admin_create_hotel(%L, %L)', o_a, ok), 'QUOTA_EXCEEDED');
  perform public.t_fail('F8 quota utilisateurs', format('select public.admin_create_invitation(%L, ''q@test.invalid'', ''admin'')', o_a), 'QUOTA_EXCEEDED');
  perform public.t_fail('F9 abonnement non modifiable', 'update public.organization_subscriptions set plan_code = ''groupe''', '42501');
  perform public.t_fail('F9 catalogue non modifiable', 'update public.saas_plans set max_hotels = null', '42501');
  perform public.t_as('super', 'aal2');
  perform public.admin_set_subscription(o_a, 'groupe', 'suspended', null, null, 1, 'suspension');
  perform public.t_as('admin_a', 'aal2');
  perform public.t_eq('F10 suspendu', format('select public.organization_has_feature(%L, ''forecasting'')', o_a), 'false');
  perform public.t_eq('F10 les données restent lisibles', 'select count(*) from public.hotels', '2');
  perform public.t_fail('F10', format('select public.admin_create_hotel(%L, %L)', o_a, ok), 'SUBSCRIPTION_INACTIVE');
  perform public.t_as('super', 'aal2');
  perform public.admin_set_subscription(o_a, 'groupe', 'active', null, null, 2, 'reprise');
  perform public.t_as('admin_a', 'aal2');
  h := (public.admin_create_hotel(o_a, ok)->>'id')::uuid;
  perform public.t_fail('F11 doublon', format('select public.admin_create_hotel(%L, %L)', o_a, ok), '23505');
  perform public.admin_set_hotel_active(o_a, h, false, 'test');
  perform public.t_eq('F12 compteur', format('select public.admin_organization_usage(%L)->>''hotels''', o_a), '2');
end $$;

-- ===========================================================================
-- G. Confidentialité et journal
-- ===========================================================================
do $$
declare o_a uuid := current_setting('t.o_a')::uuid; d uuid; n text;
begin
  perform public.t_as('admin_a', 'aal2');
  perform public.t_fail('G1 confirmation', format('select public.create_privacy_request(%L, ''deletion'', ''org a'', ''fin de contrat'')', o_a), 'CONFIRMATION_MISMATCH');
  d := (public.create_privacy_request(o_a, 'deletion', 'Org A', 'fin de contrat')->>'id')::uuid;
  perform public.t_fail('G1 doublon', format('select public.create_privacy_request(%L, ''deletion'', ''Org A'', ''fin de contrat'')', o_a), 'DELETION_ALREADY_REQUESTED');
  perform public.t_fail('G2 clôture par le client', format('select public.close_privacy_request(%L, ''closed'', ''supprimé par nos soins'')', d), 'ORG_SCOPE_FORBIDDEN');
  perform public.t_as('admin_b', 'aal2');
  perform public.t_fail('G3 annulation par un tiers', format('select public.close_privacy_request(%L, ''cancelled'', null)', d), 'REQUEST_NOT_FOUND');
  perform public.t_as('super', 'aal2');
  perform public.t_fail('G4 avant le délai', format('select public.close_privacy_request(%L, ''closed'', ''supprimé à la main'')', d), 'WAITING_PERIOD');
  reset role; update public.privacy_requests set not_before = now() - interval '1 minute' where id = d; set local role authenticated;
  perform public.close_privacy_request(d, 'closed', 'supprimé à la main, ticket 12');
  perform public.t_eq('G5 rien n''est supprimé', format('select count(*) from public.organizations where id = %L', o_a), '1');
  perform public.t_eq('G5 hôtels', format('select count(*) from public.hotels where organization_id = %L', o_a), '3');
  perform public.t_as('admin_a', 'aal2');
  perform public.t_eq('G6 jetons hors export', 'select count(*) from public.exportable_tables() where table_name in (''organization_invitations'',''users'')', '0');
  for i in 1 .. 10 loop perform public.create_privacy_request(o_a, 'export'); end loop;
  perform public.t_fail('G6 exports en rafale', format('select public.create_privacy_request(%L, ''export'')', o_a), 'RATE_LIMITED');

  -- Journal : complet, en ajout seul, réservé aux administrateurs.
  perform public.t_fail('G7', 'delete from public.organization_access_audit_logs', '42501');
  perform public.t_fail('G7', 'update public.organization_access_audit_logs set reason_text = ''x''', '42501');
  perform public.t_fail('G7', format('insert into public.organization_access_audit_logs(organization_id, action) values (%L, ''member_role_changed'')', o_a), '42501');
  perform public.t_fail('G7 journal des réglages', 'delete from public.hotel_settings_audit_logs', '42501');
  foreach n in array array['member_role_changed','member_deactivated','member_reactivated','hotel_access_granted','hotel_access_revoked','invitation_created','invitation_revoked',
      'invitation_accepted','hotel_created','hotel_archived','subscription_changed','privacy_export','privacy_deletion_requested','privacy_deletion_closed'] loop
    perform public.t_eq('G8 journalisé : ' || n, format('select count(*) > 0 from public.organization_access_audit_logs where organization_id = %L and action = %L and actor_user_id is not null', o_a, n), 'true');
  end loop;
  perform public.t_as('rm_a');
  perform public.t_eq('G9 réservé aux administrateurs', 'select count(*) from public.organization_access_audit_logs', '0');
end $$;

-- service_role lui-même ne réécrit pas le journal des accès.
reset role; set local role service_role;
select public.t_fail('G10', 'delete from public.organization_access_audit_logs', '42501');

-- ===========================================================================
-- H. anon et invariants de catalogue (valables pour les modules à venir)
-- ===========================================================================
reset role; set local role anon;
select public.t_as('nobody');
select public.t_fail('H1 ' || f, f, '42501') from unnest(array[
  'select public.admin_list_members(gen_random_uuid())', 'select public.accept_invitation(''x'')', 'select public.admin_create_organization(''x'')',
  'select public.my_hotel_access(gen_random_uuid())', 'select public.exportable_tables()', 'select * from public.saas_plans',
  'select id from public.organization_invitations', 'select * from public.privacy_requests', 'select * from public.organization_access_audit_logs']) f;
reset role;
do $$
declare bad text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'flowtym_private'::regnamespace) and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
     and p.prorettype <> 'trigger'::regtype;
  if bad is not null then raise exception '[H2] SECURITY DEFINER exécutable par anon : %', bad; end if;

  select string_agg(c.relname, ', ') into bad from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
     and (has_table_privilege('authenticated', c.oid, 'truncate') or has_table_privilege('anon', c.oid, 'truncate'));
  if bad is not null then raise exception '[H3] TRUNCATE accordé (ignore la RLS) : %', bad; end if;

  select string_agg(c.relname, ', ') into bad from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and c.relname like '%audit\_logs'
     and (has_table_privilege('authenticated', c.oid, 'update') or has_table_privilege('authenticated', c.oid, 'delete'));
  if bad is not null then raise exception '[H4] Journal modifiable : %', bad; end if;

  -- Référence entre deux tables d'hôtel sans l'hôtel dans la clé : une ligne pourrait viser l'hôtel d'autrui.
  select string_agg(c.conrelid::regclass || '.' || c.conname, ', ') into bad from pg_constraint c
   where c.contype = 'f' and c.connamespace = 'public'::regnamespace
     and exists (select 1 from pg_attribute a where a.attrelid = c.conrelid and a.attname = 'hotel_id' and not a.attisdropped)
     and exists (select 1 from pg_attribute a where a.attrelid = c.confrelid and a.attname = 'hotel_id' and not a.attisdropped)
     and not exists (select 1 from pg_constraint d where d.contype = 'f' and d.conrelid = c.conrelid and d.confrelid = c.confrelid and c.conkey <@ d.conkey
       and exists (select 1 from pg_attribute a where a.attrelid = d.conrelid and a.attnum = any (d.conkey) and a.attname = 'hotel_id'))
     and c.conrelid::regclass::text not in ('event_impact_decision_audit_logs'); -- écrite seulement par une fonction definer
  if bad is not null then raise exception '[H5] Référence inter-hôtels possible : %', bad; end if;
end $$;

-- H6 : une seule relation vers la table parente, sinon les jointures PostgREST de l'API échouent (GET /forecasts).
do $$
declare bad text;
begin
  select string_agg(conrelid::regclass::text, ', ') into bad from (
    select conrelid, confrelid from pg_constraint where contype = 'f'
      and confrelid in ('public.revenue_forecast_runs'::regclass, 'public.daily_rate_intelligence'::regclass)
    group by 1, 2 having count(*) > 1) q;
  if bad is not null then raise exception '[H6] Jointure ambiguë : %', bad; end if;
end $$;

select 'ADMIN_SECURITY_OK';
rollback;
