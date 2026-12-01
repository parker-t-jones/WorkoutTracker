-- 2026-12 coach email invites + training mode + AI credit protection.
-- Run in the Supabase SQL editor AFTER 2026-11-account-deletion.sql.
-- Safe to re-run. If you re-run an older file, re-run 2026-11-hardening.sql,
-- 2026-11-notes-and-editing.sql, 2026-11-account-deletion.sql and then this.
--
-- Sections:
--   1. users.training_mode ('ai' | 'coached' | NULL = not chosen yet)
--   2. Backfill training_mode for existing users
--   3. Guard: the API can only change training_mode through
--      choose_training_mode(); accepting a coach invite sets 'coached'
--   4. choose_training_mode(p_mode) RPC
--   5. AI generation log + claim_ai_generation() (generate-program calls it
--      before every Anthropic request: mode check + daily cap)
--   6. Coach invite log + service-role-only helpers for the invite-athlete
--      Edge Function (account lookup, minimal profile, daily invite cap)
--
-- Every new user-owned table references public.users ON DELETE CASCADE, so
-- account deletion (2026-11-account-deletion.sql) removes these rows too.

-- ═════════════════════════════════════════════════════════════════════════
-- 1. users.training_mode
-- ═════════════════════════════════════════════════════════════════════════
alter table public.users
  add column if not exists training_mode text;

do $users_training_mode_check$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'users_training_mode_check'
       and conrelid = 'public.users'::regclass
  ) then
    alter table public.users
      add constraint users_training_mode_check
      check (training_mode is null or training_mode in ('ai', 'coached'));
  end if;
end
$users_training_mode_check$;

-- ═════════════════════════════════════════════════════════════════════════
-- 2. Backfill (only rows still NULL, so re-running never overrides a choice)
-- ═════════════════════════════════════════════════════════════════════════
--   a. An ACTIVE coach link → 'coached'.
--   b. A PENDING coach link and no workouts of their own → 'coached'
--      (invited athletes who never onboarded).
--   c. Any workout they built themselves (workouts.created_by = user_id;
--      2026-11-notes-and-editing.sql back-filled created_by = user_id for
--      older rows) → 'ai'. This keeps existing AI-trainer users working,
--      including ones with a pending invite they haven't answered yet.
--   d. Everyone else stays NULL and picks on next sign-in.
update public.users u
   set training_mode = 'coached'
 where u.training_mode is null
   and exists (select 1 from public.coach_athletes ca
                where ca.athlete_id = u.id and ca.status = 'active');

update public.users u
   set training_mode = 'coached'
 where u.training_mode is null
   and exists (select 1 from public.coach_athletes ca
                where ca.athlete_id = u.id and ca.status = 'pending')
   and not exists (select 1 from public.workouts w
                    where w.user_id = u.id and w.created_by = u.id);

update public.users u
   set training_mode = 'ai'
 where u.training_mode is null
   and exists (select 1 from public.workouts w
                where w.user_id = u.id and w.created_by = u.id);

-- ═════════════════════════════════════════════════════════════════════════
-- 3. Guards
-- ═════════════════════════════════════════════════════════════════════════
-- Like users_guard_is_coach: requests with the anon/authenticated role may
-- not write training_mode directly (it is silently kept / nulled). Only
-- choose_training_mode() and the coach-link trigger below, which set
-- app.training_mode_write = 'on' for their own transaction, may change it.
-- The SQL editor (postgres) and the service role are not restricted.
create or replace function public.users_guard_training_mode()
returns trigger
language plpgsql
set search_path = public
as $users_guard_training_mode$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and coalesce(current_setting('app.training_mode_write', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      new.training_mode := null;
    elsif new.training_mode is distinct from old.training_mode then
      new.training_mode := old.training_mode;
    end if;
  end if;
  return new;
end
$users_guard_training_mode$;

revoke all on function public.users_guard_training_mode() from public, anon, authenticated;

drop trigger if exists users_guard_training_mode on public.users;
create trigger users_guard_training_mode
  before insert or update on public.users
  for each row execute function public.users_guard_training_mode();

-- An athlete who accepts a coach becomes 'coached' (and stays so after the
-- link ends, until they explicitly opt into the AI trainer).
create or replace function public.coach_athletes_set_coached()
returns trigger
language plpgsql
security definer
set search_path = public
as $coach_athletes_set_coached$
begin
  if new.status = 'active'
     and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    perform set_config('app.training_mode_write', 'on', true);
    update public.users
       set training_mode = 'coached'
     where id = new.athlete_id
       and training_mode is distinct from 'coached';
    perform set_config('app.training_mode_write', 'off', true);
  end if;
  return new;
end
$coach_athletes_set_coached$;

revoke all on function public.coach_athletes_set_coached() from public, anon, authenticated;

drop trigger if exists coach_athletes_set_coached on public.coach_athletes;
create trigger coach_athletes_set_coached
  after insert or update of status on public.coach_athletes
  for each row execute function public.coach_athletes_set_coached();

-- ═════════════════════════════════════════════════════════════════════════
-- 4. choose_training_mode
-- ═════════════════════════════════════════════════════════════════════════
-- 'ai'      → the AI trainer (onboarding + generate). Refused while the
--             caller has an ACTIVE coach.
-- 'coached' → waiting for / training with a coach.
create or replace function public.choose_training_mode(p_mode text)
returns text
language plpgsql
security definer
set search_path = public
as $choose_training_mode$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('ai', 'coached') then
    raise exception 'Training mode must be ai or coached' using errcode = '22023';
  end if;
  if not exists (select 1 from public.users u where u.id = v_uid) then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  if p_mode = 'ai' and exists (
    select 1 from public.coach_athletes ca
     where ca.athlete_id = v_uid and ca.status = 'active'
  ) then
    raise exception 'You have an active coach — end coaching before switching to the AI trainer'
      using errcode = '42501';
  end if;

  perform set_config('app.training_mode_write', 'on', true);
  update public.users set training_mode = p_mode where id = v_uid;
  perform set_config('app.training_mode_write', 'off', true);
  return p_mode;
end
$choose_training_mode$;

revoke all on function public.choose_training_mode(text) from public, anon;
grant execute on function public.choose_training_mode(text) to authenticated;

-- ═════════════════════════════════════════════════════════════════════════
-- 5. AI generation log + daily cap
-- ═════════════════════════════════════════════════════════════════════════
create table if not exists public.ai_generation_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('program', 'proposal')),
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_generation_log_user_time
  on public.ai_generation_log (user_id, created_at desc);

-- No policies: only claim_ai_generation() (security definer) and the
-- service role touch it.
alter table public.ai_generation_log enable row level security;
revoke all on public.ai_generation_log from anon, authenticated;

-- Called by generate-program with the CALLER's JWT before every Anthropic
-- request. Raises (so nothing is logged) unless the caller chose the AI
-- trainer, has no active coach and is under the rolling 24-hour cap:
--   program  (initial + adaptive weeks)   10 / 24 h
--   proposal (substitution suggestions)   30 / 24 h
-- Error codes for the Edge Function: 42501 → 403, 54000 → 429.
-- Calling it directly only uses up the caller's own allowance.
create or replace function public.claim_ai_generation(p_kind text default 'program')
returns integer
language plpgsql
security definer
set search_path = public
as $claim_ai_generation$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_limit integer;
  v_used integer;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  v_limit := case p_kind when 'program' then 10 when 'proposal' then 30 end;
  if v_limit is null then
    raise exception 'Unknown generation kind' using errcode = '22023';
  end if;

  select u.training_mode into v_mode from public.users u where u.id = v_uid;
  if v_mode is distinct from 'ai' then
    raise exception 'AI trainer is not enabled for this account'
      using errcode = '42501', hint = 'ai_not_enabled';
  end if;
  if exists (select 1 from public.coach_athletes ca
              where ca.athlete_id = v_uid and ca.status = 'active') then
    raise exception 'Your coach manages your training, so the AI trainer is off'
      using errcode = '42501', hint = 'coach_active';
  end if;

  -- Serialise concurrent claims by the same user.
  perform pg_advisory_xact_lock(hashtextextended('ai_generation:' || v_uid::text, 0));

  select count(*) into v_used
    from public.ai_generation_log l
   where l.user_id = v_uid and l.kind = p_kind
     and l.created_at > now() - interval '24 hours';
  if v_used >= v_limit then
    raise exception 'Daily AI limit reached (% per day) — try again tomorrow', v_limit
      using errcode = '54000', hint = 'daily_limit';
  end if;

  insert into public.ai_generation_log (user_id, kind) values (v_uid, p_kind);
  return v_limit - v_used - 1;
end
$claim_ai_generation$;

revoke all on function public.claim_ai_generation(text) from public, anon;
grant execute on function public.claim_ai_generation(text) to authenticated;

-- ═════════════════════════════════════════════════════════════════════════
-- 6. Coach invites (invite-athlete Edge Function)
-- ═════════════════════════════════════════════════════════════════════════
create table if not exists public.coach_invite_log (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_coach_invite_log_coach_time
  on public.coach_invite_log (coach_id, created_at desc);

alter table public.coach_invite_log enable row level security;
revoke all on public.coach_invite_log from anon, authenticated;

-- 6a. Rate limit: at most p_limit invites per coach per rolling 24 hours.
-- Logs the attempt and returns how many are left; raises 54000 when over.
create or replace function public.coach_invite_claim(
  p_coach uuid, p_email text, p_limit integer default 25
)
returns integer
language plpgsql
security definer
set search_path = public
as $coach_invite_claim$
declare
  v_used integer;
begin
  if not exists (select 1 from public.users u where u.id = p_coach and u.is_coach) then
    raise exception 'Only coaches can invite athletes' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('coach_invite:' || p_coach::text, 0));

  select count(*) into v_used
    from public.coach_invite_log l
   where l.coach_id = p_coach and l.created_at > now() - interval '24 hours';
  if v_used >= p_limit then
    raise exception 'Invite limit reached (% per day) — try again tomorrow', p_limit
      using errcode = '54000';
  end if;

  insert into public.coach_invite_log (coach_id, email)
  values (p_coach, lower(btrim(p_email)));
  return p_limit - v_used - 1;
end
$coach_invite_claim$;

-- 6b. Account lookup by email (auth.users isn't reachable through the API).
create or replace function public.coach_invite_lookup(p_email text)
returns table (user_id uuid, confirmed boolean, has_profile boolean)
language sql
stable
security definer
set search_path = public
as $coach_invite_lookup$
  select au.id,
         au.email_confirmed_at is not null,
         exists (select 1 from public.users u where u.id = au.id)
    from auth.users au
   where lower(au.email) = lower(btrim(p_email))
   order by au.created_at
   limit 1;
$coach_invite_lookup$;

-- 6c. Minimal public.users row for an invited account, so
-- coach_athletes.athlete_id (→ public.users) can point at it before they
-- ever open the app. ensureProfile() then finds this row on first sign-in.
-- p_training_mode is only applied when the row is created.
create or replace function public.coach_invite_ensure_profile(
  p_user uuid, p_name text default null, p_training_mode text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $coach_invite_ensure_profile$
declare
  v_name text;
begin
  if not exists (select 1 from auth.users au where au.id = p_user) then
    raise exception 'No auth user %', p_user using errcode = 'P0002';
  end if;
  if p_training_mode is not null and p_training_mode not in ('ai', 'coached') then
    raise exception 'Invalid training mode' using errcode = '22023';
  end if;

  select coalesce(nullif(btrim(p_name), ''),
                  nullif(split_part(au.email, '@', 1), ''),
                  'Athlete')
    into v_name
    from auth.users au where au.id = p_user;

  perform set_config('app.training_mode_write', 'on', true);
  insert into public.users (id, name, training_mode)
  values (p_user, left(v_name, 80), p_training_mode)
  on conflict (id) do nothing;
  perform set_config('app.training_mode_write', 'off', true);
end
$coach_invite_ensure_profile$;

-- Service role only: the Edge Function checks the caller is a coach first.
revoke all on function public.coach_invite_claim(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.coach_invite_lookup(text) from public, anon, authenticated;
revoke all on function public.coach_invite_ensure_profile(uuid, text, text) from public, anon, authenticated;
grant execute on function public.coach_invite_claim(uuid, text, integer) to service_role;
grant execute on function public.coach_invite_lookup(text) to service_role;
grant execute on function public.coach_invite_ensure_profile(uuid, text, text) to service_role;

notify pgrst, 'reload schema';
