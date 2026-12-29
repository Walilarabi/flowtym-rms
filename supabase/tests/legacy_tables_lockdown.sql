-- Rejoue la migration sur des tables copiées du prototype Google AI Studio. À lancer APRÈS les
-- migrations sur une base jetable : crée les tables, réapplique la migration, puis nettoie.
create table public.rate_calendar_cells(id uuid primary key default gen_random_uuid(), hotel_id uuid, external_hotel_id varchar not null);
alter table public.rate_calendar_cells enable row level security;
create policy rls_rate_calendar_cells_auth on public.rate_calendar_cells for all to authenticated using (true) with check (true);
insert into public.rate_calendar_cells(hotel_id, external_hotel_id) values (gen_random_uuid(), 'x'), (null, 'y');
\ir ../migrations/20261229100000_security_foundation_modules.sql
do $$
declare n int;
begin
  if (select count(*) from public.rate_calendar_cells) <> 2 then raise exception 'données perdues'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid())::text, true);
  set local role authenticated;
  select count(*) into n from public.rate_calendar_cells;
  if n <> 0 then raise exception 'ligne étrangère visible'; end if;
  begin insert into public.rate_calendar_cells(external_hotel_id) values ('z'); raise exception 'écriture acceptée';
  exception when insufficient_privilege then null; end;
  reset role;
end $$;
drop table public.rate_calendar_cells;
select 'LEGACY_LOCKDOWN_OK';
