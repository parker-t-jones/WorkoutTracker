-- Tests for 2026-12-coach-invites.sql. Run by scripts/test-sql.sh after the
-- fixtures and the migration. Every check raises on failure (ON_ERROR_STOP).
\set ON_ERROR_STOP 1
\set QUIET 1

create or replace function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;
create or replace function pg_temp.check(ok boolean, msg text) returns void
language plpgsql as $$ begin
  if ok is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
create or replace function pg_temp.mode(p uuid) returns text language sql as $$
  select training_mode from public.users where id = p $$;

-- ── Backfill ────────────────────────────────────────────────────────────
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b1') = 'ai', 'backfill: own workouts → ai');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b2') = 'coached', 'backfill: active coach wins over own workouts → coached');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b3') = 'coached', 'backfill: pending invite, no workouts → coached');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b4') = 'ai', 'backfill: pending invite + own workouts → ai (keeps working)');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b5') is null, 'backfill: nothing → null');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b6') is null, 'backfill: only coach-built workouts → null');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000a1') is null, 'backfill: coach with no own workouts → null');

-- ── training_mode guard ────────────────────────────────────────────────
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
update public.users set training_mode = 'ai' where id = '00000000-0000-0000-0000-0000000000b5';
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b5') is null, 'guard: direct UPDATE of training_mode is ignored');
select public.choose_training_mode('ai');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b5') = 'ai', 'guard: choose_training_mode(ai) works without a coach');
update public.users set training_mode = 'coached', name = 'Renamed' where id = '00000000-0000-0000-0000-0000000000b5';
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b5') = 'ai'
  and (select name from public.users where id = '00000000-0000-0000-0000-0000000000b5') = 'Renamed',
  'guard: other columns still update, training_mode kept');
rollback;

begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  perform public.choose_training_mode('ai');
  raise exception 'FAIL: athlete with an active coach could choose ai';
exception when insufficient_privilege then
  raise notice 'ok - guard: active coach → choose_training_mode(ai) refused';
end $$;
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b2') = 'coached', 'guard: still coached');
do $$ begin
  perform public.choose_training_mode('robot');
  raise exception 'FAIL: invalid mode accepted';
exception when invalid_parameter_value then
  raise notice 'ok - guard: invalid mode refused';
end $$;
rollback;

-- A new API insert can't pre-set a mode.
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c9', 'new@example.com');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
insert into public.users (id, name, training_mode) values ('00000000-0000-0000-0000-0000000000c9', 'New', 'ai');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000c9') is null, 'guard: API INSERT cannot set training_mode');
rollback;

-- Accepting an invite → coached; ending it keeps coached; then opt into ai.
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select public.respond_to_coach_invite(
  (select id from public.coach_athletes where athlete_id = '00000000-0000-0000-0000-0000000000b4'), true);
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b4') = 'coached', 'accepting an invite sets coached');
select public.end_coach_relationship(
  (select id from public.coach_athletes where athlete_id = '00000000-0000-0000-0000-0000000000b4'));
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b4') = 'coached', 'ending the link keeps coached');
select public.choose_training_mode('ai');
select pg_temp.check(pg_temp.mode('00000000-0000-0000-0000-0000000000b4') = 'ai', 'after the link ends the athlete can opt into ai');
rollback;

-- ── AI generation claims ───────────────────────────────────────────────
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(public.claim_ai_generation('program') = 9, 'claim: ai user gets a slot (9 left)');
do $$ begin
  for i in 1..9 loop perform public.claim_ai_generation('program'); end loop;
  begin
    perform public.claim_ai_generation('program');
    raise exception 'FAIL: 11th generation allowed';
  exception when program_limit_exceeded then
    raise notice 'ok - claim: 11th program generation in 24h refused';
  end;
end $$;
select pg_temp.check(public.claim_ai_generation('proposal') = 29, 'claim: proposals have their own cap');
do $$ begin
  perform public.claim_ai_generation('anything');
  raise exception 'FAIL: unknown kind accepted';
exception when invalid_parameter_value then
  raise notice 'ok - claim: unknown kind refused';
end $$;
do $$ begin
  perform count(*) from public.ai_generation_log;
  raise exception 'FAIL: authenticated can read ai_generation_log';
exception when insufficient_privilege then
  raise notice 'ok - claim: log table not readable through the API';
end $$;
rollback;

begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  perform public.claim_ai_generation('program');
  raise exception 'FAIL: coached athlete got an AI slot';
exception when insufficient_privilege then
  raise notice 'ok - claim: coached athlete refused';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
do $$ begin
  perform public.claim_ai_generation('program');
  raise exception 'FAIL: user without a mode got an AI slot';
exception when insufficient_privilege then
  raise notice 'ok - claim: no training mode refused';
end $$;
rollback;

-- An 'ai' user whose coach link is active (e.g. set by the SQL editor) is refused too.
begin;
update public.users set training_mode = 'ai' where id = '00000000-0000-0000-0000-0000000000b2';
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  perform public.claim_ai_generation('program');
  raise exception 'FAIL: ai + active coach got a slot';
exception when insufficient_privilege then
  raise notice 'ok - claim: ai mode + active coach refused';
end $$;
rollback;

-- ── Invite path for a brand-new user (what invite-athlete does) ─────────
begin;
-- Service-only helpers are not callable from the API.
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform public.coach_invite_lookup('ai@example.com');
  raise exception 'FAIL: authenticated can call coach_invite_lookup';
exception when insufficient_privilege then
  raise notice 'ok - invite: lookup is service-role only';
end $$;
do $$ begin
  perform public.coach_invite_ensure_profile('00000000-0000-0000-0000-0000000000a1');
  raise exception 'FAIL: authenticated can call coach_invite_ensure_profile';
exception when insufficient_privilege then
  raise notice 'ok - invite: ensure_profile is service-role only';
end $$;
reset role;

-- 1. service role: rate-limit claim + lookup (no account yet)
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select pg_temp.check(public.coach_invite_claim('00000000-0000-0000-0000-0000000000a1', ' New.Athlete@Example.com ') = 24, 'invite: claim logs the invite (24 left)');
select pg_temp.check(not exists (select 1 from public.coach_invite_lookup('new.athlete@example.com')), 'invite: lookup finds no account');
reset role;
-- 2. auth.admin.inviteUserByEmail creates the auth user (stand-in)
insert into auth.users (id, email, invited_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'new.athlete@example.com', now(),
   '{"training_mode":"coached","signup_role":"athlete"}');
-- 3. service role: minimal profile
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.coach_invite_ensure_profile('00000000-0000-0000-0000-0000000000d1', null, 'coached');
select public.coach_invite_ensure_profile('00000000-0000-0000-0000-0000000000d1', 'Other', 'ai'); -- no-op
select pg_temp.check((select name from public.users where id = '00000000-0000-0000-0000-0000000000d1') = 'new.athlete'
  and pg_temp.mode('00000000-0000-0000-0000-0000000000d1') = 'coached', 'invite: minimal users row (name from email, coached), second call no-op');
select pg_temp.check((select confirmed from public.coach_invite_lookup('NEW.athlete@example.com')) = false, 'invite: lookup sees unconfirmed invited user');
reset role;
-- 4. caller JWT: the existing RPC creates the pending link
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(public.invite_athlete_by_email('new.athlete@example.com') is not null, 'invite: invite_athlete_by_email links the new user');
select pg_temp.check((select status from public.coach_athletes where athlete_id = '00000000-0000-0000-0000-0000000000d1') = 'pending', 'invite: link is pending');
-- 5. the invited athlete sees it and accepts
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.check((select other_name from public.list_my_coach_links() where role = 'athlete') = 'Coach Casey', 'invite: athlete sees the coach name');
select public.respond_to_coach_invite((select id from public.list_my_coach_links() where role = 'athlete'), true);
select pg_temp.check((select status from public.coach_athletes where athlete_id = '00000000-0000-0000-0000-0000000000d1') = 'active', 'invite: accept activates the link');
rollback;

-- ── Invite rate limit ──────────────────────────────────────────────────
begin;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $$ begin
  for i in 1..25 loop
    perform public.coach_invite_claim('00000000-0000-0000-0000-0000000000a1', 'x' || i || '@example.com');
  end loop;
  begin
    perform public.coach_invite_claim('00000000-0000-0000-0000-0000000000a1', 'x26@example.com');
    raise exception 'FAIL: 26th invite allowed';
  exception when program_limit_exceeded then
    raise notice 'ok - rate limit: 26th invite in 24h refused';
  end;
end $$;
reset role;
-- Older rows fall out of the window.
update public.coach_invite_log set created_at = now() - interval '25 hours';
set local role service_role;
select pg_temp.check(public.coach_invite_claim('00000000-0000-0000-0000-0000000000a1', 'later@example.com') = 24, 'rate limit: rolling 24h window');
do $$ begin
  perform public.coach_invite_claim('00000000-0000-0000-0000-0000000000b1', 'y@example.com');
  raise exception 'FAIL: non-coach could claim an invite';
exception when insufficient_privilege then
  raise notice 'ok - rate limit: non-coach refused';
end $$;
rollback;

-- ── Account deletion cascades the new tables ───────────────────────────
begin;
insert into public.ai_generation_log (user_id, kind) values ('00000000-0000-0000-0000-0000000000b1', 'program');
insert into public.coach_invite_log (coach_id, email) values ('00000000-0000-0000-0000-0000000000a1', 'z@example.com');
delete from auth.users where id in ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(not exists (select 1 from public.ai_generation_log), 'deletion: ai_generation_log rows cascade');
select pg_temp.check(not exists (select 1 from public.coach_invite_log), 'deletion: coach_invite_log rows cascade');
select pg_temp.check(not exists (select 1 from public.coach_athletes where coach_id = '00000000-0000-0000-0000-0000000000a1'), 'deletion: coach links cascade');
rollback;

select pg_temp.check(true, 'ALL COACH-INVITE SQL TESTS PASSED');
