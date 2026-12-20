-- JIMOSEN Question Review Lab: cloud persistence (phase 1)
-- Run once in Supabase Dashboard > SQL Editor (or `supabase db push`).
-- Safe to read top-to-bottom; every table has RLS enabled.
--
-- Design notes
-- * question_reviews keeps one row per (user, question). Re-importing the same JSON never duplicates.
-- * updated_at is the client-side edit time and is the last-write-wins key used by sync_reviews().
-- * Deletions are soft (deleted_at) so that "undo" and "delete" propagate to other devices.
-- * question_snapshot freezes the question text that was evaluated, so editing a question later
--   does not change the meaning of past reviews.
-- * The browser only ever uses the publishable (anon) key. No service_role key is needed.

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 60),
  role text not null default 'tutor' check (role in ('admin', 'tutor')),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, split_part(coalesce(new.email, ''), '@', 1))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles: update own display name" on public.profiles;
create policy "profiles: update own display name" on public.profiles
  for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Users may change only their display name, never their role.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- question_reviews
-- ---------------------------------------------------------------------------
create table if not exists public.question_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id text not null check (char_length(question_id) between 1 and 100),
  judgement text not null check (judgement in ('適切', '不適切', '修正', '保留')),
  reason text not null default '' check (char_length(reason) <= 100),
  note text not null default '' check (char_length(note) <= 4000),
  revised_question text not null default '' check (char_length(revised_question) <= 2000),
  reviewed_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  question_snapshot jsonb,
  source text not null default 'app' check (source in ('app', 'json_import', 'local_migration')),
  source_device_id text check (source_device_id is null or char_length(source_device_id) <= 64),
  created_at timestamptz not null default now(),
  synced_at timestamptz not null default now(),
  unique (user_id, question_id)
);
create index if not exists question_reviews_user_updated_idx
  on public.question_reviews (user_id, updated_at desc);
alter table public.question_reviews enable row level security;

drop policy if exists "reviews: read own or admin" on public.question_reviews;
create policy "reviews: read own or admin" on public.question_reviews
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "reviews: insert own" on public.question_reviews;
create policy "reviews: insert own" on public.question_reviews
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "reviews: update own" on public.question_reviews;
create policy "reviews: update own" on public.question_reviews
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- No delete policy: rows are soft-deleted through deleted_at.
revoke all on public.question_reviews from anon;
grant select, insert, update on public.question_reviews to authenticated;

-- ---------------------------------------------------------------------------
-- review_imports: raw backup of every JSON / local migration
-- ---------------------------------------------------------------------------
create table if not exists public.review_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('json_import', 'local_migration')),
  file_name text check (file_name is null or char_length(file_name) <= 255),
  raw jsonb not null,
  preview jsonb not null default '{}'::jsonb,
  result jsonb,
  source_device_id text,
  created_at timestamptz not null default now()
);
alter table public.review_imports enable row level security;

drop policy if exists "imports: read own or admin" on public.review_imports;
create policy "imports: read own or admin" on public.review_imports
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "imports: insert own" on public.review_imports;
create policy "imports: insert own" on public.review_imports
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "imports: record own result" on public.review_imports;
create policy "imports: record own result" on public.review_imports
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.review_imports from anon;
grant select, insert on public.review_imports to authenticated;
grant update (result) on public.review_imports to authenticated;

-- ---------------------------------------------------------------------------
-- questions / ai_question_candidates (prepared for phase 2; not written by the app yet)
-- ---------------------------------------------------------------------------
create table if not exists public.questions (
  id text primary key check (char_length(id) between 1 and 100),
  subject text not null,
  grade text,
  topic text,
  difficulty text,
  problem text,
  student text,
  question text not null,
  goal text,
  origin text not null default 'seed' check (origin in ('seed', 'ai', 'manual')),
  status text not null default 'approved' check (status in ('approved', 'retired')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.questions enable row level security;
drop policy if exists "questions: read signed in" on public.questions;
create policy "questions: read signed in" on public.questions
  for select to authenticated using (true);
drop policy if exists "questions: admin write" on public.questions;
create policy "questions: admin write" on public.questions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.questions from anon;
grant select, insert, update, delete on public.questions to authenticated;

create table if not exists public.ai_question_candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject text not null,
  grade text,
  topic text,
  difficulty text,
  understanding text,
  objective text,
  question text not null,
  rationale text,
  target_thinking text,
  evidence text,
  model text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_question_id text references public.questions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ai_question_candidates enable row level security;
drop policy if exists "candidates: own or admin" on public.ai_question_candidates;
create policy "candidates: own or admin" on public.ai_question_candidates
  for all to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
revoke all on public.ai_question_candidates from anon;
grant select, insert, update on public.ai_question_candidates to authenticated;

-- ---------------------------------------------------------------------------
-- sync_reviews: idempotent last-write-wins upsert for the signed-in user
-- ---------------------------------------------------------------------------
-- items: [{question_id, judgement, reason, note, revised_question, reviewed_at,
--          updated_at, deleted (bool), question_snapshot}]
-- Returns {counts:{inserted,updated,unchanged,kept_cloud}, results:[{question_id,status}]}
create or replace function public.sync_reviews(
  items jsonb,
  p_source text default 'app',
  p_device_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  item jsonb;
  cur public.question_reviews%rowtype;
  v_qid text;
  v_judgement text;
  v_reason text;
  v_note text;
  v_revised text;
  v_reviewed timestamptz;
  v_updated timestamptz;
  v_deleted timestamptz;
  v_same boolean;
  v_status text;
  results jsonb := '[]'::jsonb;
  n_ins int := 0; n_upd int := 0; n_same int := 0; n_kept int := 0;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(items) <> 'array' then
    raise exception 'items must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(items) > 500 then
    raise exception 'too many items (max 500)' using errcode = '22023';
  end if;
  if p_source not in ('app', 'json_import', 'local_migration') then
    raise exception 'invalid source' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(items) loop
    v_qid := item->>'question_id';
    v_judgement := item->>'judgement';
    v_reason := coalesce(item->>'reason', '');
    v_note := coalesce(item->>'note', '');
    v_revised := coalesce(item->>'revised_question', '');
    v_updated := (item->>'updated_at')::timestamptz;
    v_reviewed := coalesce((item->>'reviewed_at')::timestamptz, v_updated);
    v_deleted := case when coalesce((item->>'deleted')::boolean, false) then v_updated else null end;

    select * into cur from public.question_reviews r
      where r.user_id = uid and r.question_id = v_qid
      for update;

    if not found then
      insert into public.question_reviews (
        user_id, question_id, judgement, reason, note, revised_question,
        reviewed_at, updated_at, deleted_at, question_snapshot, source, source_device_id
      ) values (
        uid, v_qid, v_judgement, v_reason, v_note, v_revised,
        v_reviewed, v_updated, v_deleted, item->'question_snapshot', p_source, p_device_id
      );
      v_status := 'inserted'; n_ins := n_ins + 1;
    else
      v_same := cur.judgement = v_judgement
        and cur.reason = v_reason
        and cur.note = v_note
        and cur.revised_question = v_revised
        and (cur.deleted_at is null) = (v_deleted is null);
      if v_same then
        v_status := 'unchanged'; n_same := n_same + 1;
      elsif cur.updated_at >= v_updated then
        v_status := 'kept_cloud'; n_kept := n_kept + 1;
      else
        update public.question_reviews set
          judgement = v_judgement,
          reason = v_reason,
          note = v_note,
          revised_question = v_revised,
          reviewed_at = v_reviewed,
          updated_at = v_updated,
          deleted_at = v_deleted,
          question_snapshot = coalesce(item->'question_snapshot', cur.question_snapshot),
          source = p_source,
          source_device_id = p_device_id,
          synced_at = now()
        where id = cur.id;
        v_status := 'updated'; n_upd := n_upd + 1;
      end if;
    end if;
    results := results || jsonb_build_object('question_id', v_qid, 'status', v_status);
  end loop;

  return jsonb_build_object(
    'counts', jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unchanged', n_same, 'kept_cloud', n_kept),
    'results', results
  );
end;
$$;
revoke all on function public.sync_reviews(jsonb, text, text) from public, anon;
grant execute on function public.sync_reviews(jsonb, text, text) to authenticated;
