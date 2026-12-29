-- Fondation de sécurité des modules RMS (2026-12-29). NON appliquée à la base réelle.
--  1. MFA : fonctions utilisées par les actions sensibles (autopilot, rôles, publication).
--  2. Tables du prototype Google AI Studio, si elles existent : politiques remplacées par un
--     périmètre par hôtel. Aucune donnée n'est supprimée ni déplacée.
-- Retour arrière : docs/ROLLBACK_PLAN.md.
begin;

create or replace function flowtym_private.has_aal2() returns boolean
language sql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;
create or replace function flowtym_private.require_aal2() returns void
language plpgsql stable security invoker set search_path = pg_catalog, public, flowtym_private as $$
begin
  if not flowtym_private.has_aal2() then
    raise exception 'MFA_REQUIRED' using errcode = '42501',
      hint = 'Action sensible : une session avec second facteur est exigée.';
  end if;
end $$;
revoke all on function flowtym_private.has_aal2(), flowtym_private.require_aal2() from public, anon;
grant execute on function flowtym_private.has_aal2(), flowtym_private.require_aal2() to authenticated;

-- Les lignes sans hotel_id (le prototype l'autorisait) deviennent invisibles aux comptes
-- applicatifs : on ne sait pas à qui elles appartiennent. Elles restent en base.
do $$
declare t text; p record;
begin
  foreach t in array array['rate_calendar_cells','rate_recommendations_ledger','rate_sync_operations','rate_sync_conflicts',
                           'rate_cell_audit_history','daily_inventory_states','daily_inventory_history'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format($f$create policy legacy_hotel_read on public.%I for select to authenticated using (
      exists (select 1 from public.hotels h where h.id = hotel_id and flowtym_private.can_access_hotel(h.id, h.organization_id)))$f$, t);
    -- Plus aucun écran ne les alimente : lecture seule.
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    execute format('revoke select on public.%I from anon', t);
  end loop;
end $$;

commit;
