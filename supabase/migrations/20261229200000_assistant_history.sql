-- Assistant RMS (2026-12-29) : historique privé des questions et avis « utile / non utile ». Additive.
-- NON appliquée à la base réelle. Chaque personne ne lit et n'efface que ses propres échanges, y compris
-- un administrateur. Aucun texte d'une donnée client : les e-mails et téléphones sont masqués avant l'écriture.
-- Retour arrière : supprimer assistant_messages puis assistant_conversations.
begin;

create table public.assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  created_at timestamptz not null default now(),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  constraint assistant_conversations_scope_unique unique (id, hotel_id, organization_id, user_id)
);
create index assistant_conversations_scope_idx on public.assistant_conversations (hotel_id, organization_id);
create index assistant_conversations_user_idx on public.assistant_conversations (user_id, hotel_id, created_at desc);

-- Une ligne = une question et sa réponse, telle qu'elle a été affichée (chiffres et sources du moment).
create table public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  hotel_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  conversation_id uuid not null,
  question text not null check (char_length(btrim(question)) between 1 and 700),
  kind text not null check (kind in ('answer','clarification','refused','unknown','help','error')),
  intent text check (intent ~ '^[a-z_]{1,40}$'),
  answer jsonb not null check (jsonb_typeof(answer) = 'object' and pg_column_size(answer) <= 200000),
  feedback text check (feedback in ('useful','not_useful')),
  feedback_note text check (char_length(feedback_note) <= 500),
  feedback_at timestamptz,
  created_at timestamptz not null default now(),
  constraint assistant_messages_feedback_state_check check ((feedback is null) = (feedback_at is null) and (feedback is not null or feedback_note is null)),
  foreign key (hotel_id, organization_id) references public.hotels(id, organization_id) on delete cascade,
  -- La conversation appartient au même hôtel, à la même organisation et à la même personne.
  foreign key (conversation_id, hotel_id, organization_id, user_id) references public.assistant_conversations(id, hotel_id, organization_id, user_id) on delete cascade
);
create index assistant_messages_scope_idx on public.assistant_messages (hotel_id, organization_id);
create index assistant_messages_user_idx on public.assistant_messages (user_id);
create index assistant_messages_conversation_idx on public.assistant_messages (conversation_id, hotel_id, organization_id, user_id);
create index assistant_messages_recent_idx on public.assistant_messages (conversation_id, created_at desc);

alter table public.assistant_conversations enable row level security;
alter table public.assistant_messages enable row level security;

-- Un lecteur peut poser des questions : son historique n'est pas une donnée de l'hôtel.
create policy assistant_conversations_select on public.assistant_conversations for select to authenticated
  using (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_conversations_insert on public.assistant_conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_conversations_delete on public.assistant_conversations for delete to authenticated
  using (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_messages_select on public.assistant_messages for select to authenticated
  using (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_messages_insert on public.assistant_messages for insert to authenticated
  with check (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_messages_update on public.assistant_messages for update to authenticated
  using (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id))
  with check (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));
create policy assistant_messages_delete on public.assistant_messages for delete to authenticated
  using (user_id = (select auth.uid()) and flowtym_private.can_access_hotel(hotel_id, organization_id));

revoke all on public.assistant_conversations, public.assistant_messages from anon, authenticated;
grant select, insert, delete on public.assistant_conversations, public.assistant_messages to authenticated;
-- Une réponse enregistrée ne se réécrit pas : seul l'avis est modifiable.
grant update (feedback, feedback_note, feedback_at) on public.assistant_messages to authenticated;
grant all on public.assistant_conversations, public.assistant_messages to service_role;

commit;
