-- 2026-12 demo mode: a read-only, public demo account for the portfolio link.
-- Run in the Supabase SQL editor AFTER 2026-12-pain-detail.sql. Safe to re-run.
-- Re-run it after adding a new table to public (section 3 attaches the
-- write block to every table that exists when it runs; the SQL tests fail if
-- a table is missing it). If you re-run 2026-11-hardening.sql, re-run this
-- file afterwards (section 6 replaces family_leaderboard).
--
-- The demo's email + password are shipped in the web bundle on purpose, so
-- anyone can sign in as it. Everything below makes that safe: the demo can
-- read its own (fake) data and nothing else, and every write it attempts is
-- refused by the database — whatever API it goes through.
--
-- Sections:
--   1. users.is_demo (+ a trigger so the app can never set or clear it)
--   2. helpers: is_demo_user(uuid) (internal), current_user_is_demo() (API)
--   3. demo_block_writes: BEFORE INSERT/UPDATE/DELETE (and TRUNCATE) trigger
--      on every public table. Triggers run inside SECURITY DEFINER RPCs too,
--      so create/join/leave_leaderboard_group, choose_training_mode,
--      claim_ai_generation, ensure_shared_exercise, … are all covered.
--   4. storage.objects: RESTRICTIVE policies — no uploads, overwrites or
--      deletes by a demo user in ANY bucket.
--   5. isolation: a leaderboard group or coach link can't mix demo and real
--      accounts (enforced for every writer, the SQL editor included).
--   6. family_leaderboard: real users never see demo users and vice versa.
--   7. auth.users: password / email / phone / metadata changes to a demo
--      account made through the Auth API are silently undone, and the Auth
--      API can't delete it (the SQL editor still can).
--
-- Real users are unaffected: the only extra cost on their writes is one
-- primary-key lookup on users per row.

-- ═════════════════════════════════════════════════════════════════════════
-- 1. users.is_demo
-- ═════════════════════════════════════════════════════════════════════════

alter table public.users
  add column if not exists is_demo boolean not null default false;

-- ═════════════════════════════════════════════════════════════════════════
-- 2. Helpers
-- ═════════════════════════════════════════════════════════════════════════

-- Internal: not callable from the API (it would tell anyone which uuids are
-- demo accounts).
create or replace function public.is_demo_user(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $is_demo_user$
  select coalesce((select u.is_demo from public.users u where u.id = p_user), false);
$is_demo_user$;

revoke all on function public.is_demo_user(uuid) from public, anon, authenticated;

-- The caller is a demo account. Granted to authenticated because storage
-- policies (section 4) are evaluated as the caller.
create or replace function public.current_user_is_demo()
returns boolean
language sql
stable
security definer
set search_path = public
as $current_user_is_demo$
  select auth.uid() is not null and public.is_demo_user(auth.uid());
$current_user_is_demo$;

revoke all on function public.current_user_is_demo() from public, anon;
grant execute on function public.current_user_is_demo() to authenticated;

-- is_demo is set only from the SQL editor / seed (like is_coach). From the
-- API it is forced to false on insert and kept unchanged on update.
-- For every writer: an account can't switch sides while it shares a
-- leaderboard group or a coach link with an account of the other kind.
create or replace function public.users_guard_is_demo()
returns trigger
language plpgsql
security definer
set search_path = public
as $users_guard_is_demo$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.is_demo := false;
    else
      new.is_demo := old.is_demo;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.is_demo is distinct from old.is_demo then
    if exists (
      select 1
        from public.leaderboard_group_members mine
        join public.leaderboard_group_members other
          on other.group_id = mine.group_id and other.user_id <> mine.user_id
        join public.users ou on ou.id = other.user_id
       where mine.user_id = new.id
         and ou.is_demo is distinct from new.is_demo
    ) or exists (
      select 1
        from public.coach_athletes ca
        join public.users ou
          on ou.id = case when ca.coach_id = new.id then ca.athlete_id else ca.coach_id end
       where (ca.coach_id = new.id or ca.athlete_id = new.id)
         and ou.is_demo is distinct from new.is_demo
    ) then
      raise exception 'Can''t change is_demo for % while it shares a leaderboard group or coach link with the other kind of account', new.id
        using errcode = '42501';
    end if;
  end if;
  return new;
end
$users_guard_is_demo$;

revoke all on function public.users_guard_is_demo() from public, anon, authenticated;

drop trigger if exists users_guard_is_demo on public.users;
create trigger users_guard_is_demo
  before insert or update on public.users
  for each row execute function public.users_guard_is_demo();

-- ═════════════════════════════════════════════════════════════════════════
-- 3. Write block on every public table
-- ═════════════════════════════════════════════════════════════════════════
-- Applies to API requests (auth.role() 'authenticated') from a demo account,
-- including writes made inside SECURITY DEFINER functions they call.
-- The SQL editor, the seed and the service role are not affected — the
-- Edge Functions that use the service role check is_demo themselves.
-- Named aa_… so it fires before the other BEFORE triggers (alphabetical).

create or replace function public.demo_block_writes()
returns trigger
language plpgsql
set search_path = public
as $demo_block_writes$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and public.current_user_is_demo() then
    raise exception 'Demo account — changes aren''t saved. Create a free account to keep your own data.'
      using errcode = '42501', hint = 'demo_read_only';
  end if;
  if tg_level = 'STATEMENT' then
    return null;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$demo_block_writes$;

revoke all on function public.demo_block_writes() from public, anon, authenticated;

do $attach_demo_block_writes$
declare
  t record;
begin
  for t in
    select c.oid::regclass as tbl
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and not c.relispartition
  loop
    execute format('drop trigger if exists aa_demo_read_only on %s', t.tbl);
    execute format(
      'create trigger aa_demo_read_only before insert or update or delete on %s '
      'for each row execute function public.demo_block_writes()', t.tbl);
    execute format('drop trigger if exists aa_demo_read_only_truncate on %s', t.tbl);
    execute format(
      'create trigger aa_demo_read_only_truncate before truncate on %s '
      'for each statement execute function public.demo_block_writes()', t.tbl);
  end loop;
end
$attach_demo_block_writes$;

-- ═════════════════════════════════════════════════════════════════════════
-- 4. Storage: no writes by a demo account in any bucket
-- ═════════════════════════════════════════════════════════════════════════
-- RESTRICTIVE policies are ANDed with every permissive policy, so this also
-- covers buckets added later. (Triggers aren't allowed on storage.objects.)

drop policy if exists demo_read_only_insert on storage.objects;
drop policy if exists demo_read_only_update on storage.objects;
drop policy if exists demo_read_only_delete on storage.objects;

create policy demo_read_only_insert on storage.objects
  as restrictive
  for insert to authenticated
  with check (not (select public.current_user_is_demo()));

create policy demo_read_only_update on storage.objects
  as restrictive
  for update to authenticated
  using (not (select public.current_user_is_demo()))
  with check (not (select public.current_user_is_demo()));

create policy demo_read_only_delete on storage.objects
  as restrictive
  for delete to authenticated
  using (not (select public.current_user_is_demo()));

-- ═════════════════════════════════════════════════════════════════════════
-- 5. Demo and real accounts never share a group or a coach link
-- ═════════════════════════════════════════════════════════════════════════
-- Enforced for every writer (SQL editor and service role included): a real
-- user who learns the demo group's join code still can't join it, a real
-- coach can't invite the demo email, and a seed mistake can't mix them.

create or replace function public.leaderboard_group_members_demo_isolation()
returns trigger
language plpgsql
security definer
set search_path = public
as $leaderboard_group_members_demo_isolation$
declare
  v_demo boolean := public.is_demo_user(new.user_id);
begin
  if exists (
    select 1
      from public.leaderboard_group_members m
      join public.users u on u.id = m.user_id
     where m.group_id = new.group_id
       and m.user_id <> new.user_id
       and u.is_demo is distinct from v_demo
  ) then
    raise exception 'Demo accounts and real accounts can''t share a leaderboard group'
      using errcode = '42501', hint = 'demo_isolation';
  end if;
  return new;
end
$leaderboard_group_members_demo_isolation$;

revoke all on function public.leaderboard_group_members_demo_isolation() from public, anon, authenticated;

drop trigger if exists leaderboard_group_members_demo_isolation on public.leaderboard_group_members;
create trigger leaderboard_group_members_demo_isolation
  before insert or update on public.leaderboard_group_members
  for each row execute function public.leaderboard_group_members_demo_isolation();

create or replace function public.coach_athletes_demo_isolation()
returns trigger
language plpgsql
security definer
set search_path = public
as $coach_athletes_demo_isolation$
begin
  if public.is_demo_user(new.coach_id) is distinct from public.is_demo_user(new.athlete_id) then
    raise exception 'This account can''t be linked to a coach'
      using errcode = '42501', hint = 'demo_isolation';
  end if;
  return new;
end
$coach_athletes_demo_isolation$;

revoke all on function public.coach_athletes_demo_isolation() from public, anon, authenticated;

drop trigger if exists coach_athletes_demo_isolation on public.coach_athletes;
create trigger coach_athletes_demo_isolation
  before insert or update on public.coach_athletes
  for each row execute function public.coach_athletes_demo_isolation();

-- ═════════════════════════════════════════════════════════════════════════
-- 6. family_leaderboard: demo and real accounts are invisible to each other
-- ═════════════════════════════════════════════════════════════════════════
-- Identical to 2026-11-hardening.sql section 7 except the is_demo filter.
-- Groups can't mix (section 5); the filter also covers the caller's own row
-- and anything created before this migration.

create or replace function public.family_leaderboard(as_of date default current_date)
returns table (
  user_id uuid,
  name text,
  weekly_score numeric,
  monthly_score numeric,
  streak integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_demo boolean;
  v_week_start date;
  v_week_end date;
  v_month_start date;
  v_month_end date;
  r record;
  w_start date;
  w_end date;
  score numeric;
  sum_scores numeric;
  week_count integer;
  s integer;
begin
  if v_uid is null then
    return;
  end if;
  v_demo := public.is_demo_user(v_uid);

  -- Monday–Sunday week containing as_of (dow: 0=Sun … 6=Sat).
  v_week_start := as_of - ((extract(dow from as_of)::integer + 6) % 7);
  v_week_end := v_week_start + 6;

  v_month_start := date_trunc('month', as_of::timestamp)::date;
  v_month_end := (date_trunc('month', as_of::timestamp) + interval '1 month - 1 day')::date;

  for r in
    select u.id, u.name
    from users u
    where u.is_demo = v_demo
      and (
        u.id = v_uid
        or exists (
          select 1
          from leaderboard_group_members mine
          join leaderboard_group_members theirs
            on theirs.group_id = mine.group_id
          where mine.user_id = v_uid
            and theirs.user_id = u.id
        )
      )
    order by u.name
  loop
    user_id := r.id;
    name := r.name;
    weekly_score := public.week_score_for(r.id, v_week_start, v_week_end);

    -- Average weekly scores for Mon–Sun weeks that overlap this calendar month.
    -- Weeks with no scheduled workouts (NULL score) are omitted so idle weeks
    -- don't dilute someone who only trained part of the month.
    sum_scores := 0;
    week_count := 0;
    w_start := v_month_start - ((extract(dow from v_month_start)::integer + 6) % 7);
    while w_start <= v_month_end loop
      w_end := w_start + 6;
      if w_end >= v_month_start and w_start <= v_month_end then
        score := public.week_score_for(r.id, w_start, w_end);
        if score is not null then
          sum_scores := sum_scores + score;
          week_count := week_count + 1;
        end if;
      end if;
      w_start := w_start + 7;
    end loop;

    monthly_score := case
      when week_count = 0 then 0::numeric
      else sum_scores / week_count
    end;

    -- Consecutive weeks with score > 0, walking back from the current week.
    -- The current week is still in progress: with no credit yet it neither
    -- counts nor breaks the streak (counting starts at last week instead).
    s := 0;
    w_start := v_week_start;
    score := public.week_score_for(r.id, v_week_start, v_week_end);
    if score is null or score <= 0 then
      w_start := v_week_start - 7;
    end if;
    loop
      score := public.week_score_for(r.id, w_start, w_start + 6);
      exit when score is null or score <= 0;
      s := s + 1;
      w_start := w_start - 7;
      exit when s >= 104;
    end loop;
    streak := s;

    -- Display current week as 0% when nothing is scheduled.
    if weekly_score is null then
      weekly_score := 0;
    end if;

    return next;
  end loop;
end;
$$;

revoke all on function public.family_leaderboard(date) from public;
revoke all on function public.family_leaderboard(date) from anon;
grant execute on function public.family_leaderboard(date) to authenticated;

-- ═════════════════════════════════════════════════════════════════════════
-- 7. auth.users: the Auth API can't change or delete a demo account
-- ═════════════════════════════════════════════════════════════════════════
-- The password is public, so without this anyone could call
-- supabase.auth.updateUser({ password }) and lock every other visitor out.
-- Requests through the Auth API (and the dashboard's user editor, which uses
-- it) run as supabase_auth_admin: for a demo account, changes to the
-- password, email, phone, pending email/phone changes and user_metadata are
-- put back to their old values (the request "succeeds" but changes nothing),
-- and deletes are refused. Sign-in bookkeeping (last_sign_in_at, …) is left
-- alone. Run from the SQL editor (session user postgres / supabase_admin)
-- nothing is blocked — that's how to change the demo password:
--   update auth.users set encrypted_password = crypt('<new>', gen_salt('bf'))
--    where email = '<demo email>';
-- SECURITY DEFINER because supabase_auth_admin can't read public.users; it
-- only reads, never writes, and is a no-op for every non-demo account.

create or replace function public.auth_users_demo_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $auth_users_demo_guard$
declare
  v_keep jsonb;
begin
  if session_user::text in ('postgres', 'supabase_admin')
     or not public.is_demo_user(old.id) then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    raise exception 'The demo account can only be deleted from the SQL editor'
      using errcode = '42501', hint = 'demo_read_only';
  end if;

  -- Only columns that exist in this auth schema version are copied back.
  select jsonb_object_agg(k, to_jsonb(old) -> k)
    into v_keep
    from unnest(array[
      'encrypted_password', 'email', 'phone', 'raw_user_meta_data',
      'email_change', 'email_change_token_new', 'email_change_token_current',
      'email_change_confirm_status', 'email_change_sent_at',
      'phone_change', 'phone_change_token', 'phone_change_sent_at'
    ]) as k
   where to_jsonb(old) ? k;

  if v_keep is not null then
    new := jsonb_populate_record(new, v_keep);
  end if;
  return new;
end
$auth_users_demo_guard$;

revoke all on function public.auth_users_demo_guard() from public, anon, authenticated;

drop trigger if exists auth_users_demo_guard on auth.users;
create trigger auth_users_demo_guard
  before update or delete on auth.users
  for each row execute function public.auth_users_demo_guard();

notify pgrst, 'reload schema';
