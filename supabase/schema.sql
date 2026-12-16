-- ============================================================================
--  Kata Sulit Inggris - Indonesia  |  Supabase schema
--
--  Run this once: Supabase dashboard -> SQL Editor -> New query -> paste -> Run.
--  It is safe to run again (everything is created idempotently).
--
--  What it creates
--    table  public.history          one row per word per user (no duplicate noise)
--    RLS                             each user only ever sees / changes their own rows
--    function public.record_lookup  upsert one lookup: bumps `times` and `last_seen`
--
--  The page ships only the project URL and the public publishable (anon) key.
--  Row-level security is what keeps accounts apart; never put the service_role
--  or secret key in a web page.
-- ============================================================================

-- ---------------------------------------------------------------- table ----
create table if not exists public.history (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  word        text not null check (char_length(word) between 1 and 200),   -- normalised lookup key
  head        text not null default '',                                   -- display spelling
  category    text not null default '',                                   -- part of speech
  translation text not null default '',                                   -- Indonesian translation
  example     text not null default '',                                   -- example sentence
  definition  text not null default '',
  phonetic    text not null default '',
  translator  text not null default '',                                   -- which translator answered
  times       integer not null default 1 check (times > 0),
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (user_id, word)
);

create index if not exists history_user_recent on public.history (user_id, last_seen desc);

-- ------------------------------------------------------------------ RLS ----
alter table public.history enable row level security;

drop policy if exists "history_select_own" on public.history;
create policy "history_select_own" on public.history
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "history_insert_own" on public.history;
create policy "history_insert_own" on public.history
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "history_update_own" on public.history;
create policy "history_update_own" on public.history
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "history_delete_own" on public.history;
create policy "history_delete_own" on public.history
  for delete to authenticated
  using (auth.uid() = user_id);

-- signed-out visitors (the anon role) get nothing
revoke all on public.history from anon;
grant select, insert, update, delete on public.history to authenticated;

-- ------------------------------------------------------- record_lookup() ----
-- One call per successful lookup. The first lookup inserts the word; every
-- later lookup of the same word updates its content and adds to `times`.
create or replace function public.record_lookup(
  p_word        text,
  p_head        text    default '',
  p_category    text    default '',
  p_translation text    default '',
  p_example     text    default '',
  p_definition  text    default '',
  p_phonetic    text    default '',
  p_translator  text    default '',
  p_times       integer default 1
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  w   text := lower(btrim(coalesce(p_word, '')));
  n   integer := greatest(coalesce(p_times, 1), 1);
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if w = '' then
    raise exception 'word is required';
  end if;

  insert into public.history as h
    (user_id, word, head, category, translation, example, definition, phonetic, translator, times)
  values
    (uid, left(w, 200), left(coalesce(p_head, ''), 200), left(coalesce(p_category, ''), 80),
     left(coalesce(p_translation, ''), 1000), left(coalesce(p_example, ''), 2000),
     left(coalesce(p_definition, ''), 2000), left(coalesce(p_phonetic, ''), 200),
     left(coalesce(p_translator, ''), 80), n)
  on conflict (user_id, word) do update set
    head        = excluded.head,
    category    = excluded.category,
    translation = excluded.translation,
    example     = excluded.example,
    definition  = excluded.definition,
    phonetic    = excluded.phonetic,
    translator  = excluded.translator,
    times       = h.times + n,
    last_seen   = now();
end;
$$;

revoke all on function public.record_lookup(text, text, text, text, text, text, text, text, integer) from public, anon;
grant execute on function public.record_lookup(text, text, text, text, text, text, text, text, integer) to authenticated;

-- ------------------------------------------------------------ self-check ----
-- After running, sign in on the site and look a word up; this should show one
-- row for your own user id only:
--   select word, category, translation, times, last_seen from public.history;
