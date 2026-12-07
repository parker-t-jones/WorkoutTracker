-- Tests for 2026-12-demo-mode.sql + 2026-12-demo-seed.sql. Run by
-- scripts/test-sql.sh after every other migration and test (so real users,
-- workouts, logs and coach links from the earlier fixtures already exist).
-- Applies the migration and the seed itself (twice each, for idempotency).
-- Every check raises on failure.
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
-- Runs p_sql in a subtransaction; returns 'ok' or '<sqlstate> <hint>'.
create or replace function pg_temp.try(p_sql text) returns text
language plpgsql as $$
declare
  v_state text;
  v_hint text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_hint = pg_exception_hint;
  return v_state || ' ' || coalesce(v_hint, '');
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────
-- Real accounts: R1 (AI athlete with data), R2, coach C; demo auth user D.
insert into auth.users (id, email, email_confirmed_at, encrypted_password) values
  ('00000000-0000-0000-0000-0000000000e1', 'real1@example.com', now(), 'hash-r1'),
  ('00000000-0000-0000-0000-0000000000e2', 'real2@example.com', now(), 'hash-r2'),
  ('00000000-0000-0000-0000-0000000000e3', 'realcoach@example.com', now(), 'hash-c'),
  ('00000000-0000-0000-0000-0000000000d1', 'Demo@CuebookApp.com', now(), 'hash-demo');
insert into public.users (id, name, training_mode) values
  ('00000000-0000-0000-0000-0000000000e1', 'Real One', 'ai'),
  ('00000000-0000-0000-0000-0000000000e2', 'Real Two', 'ai'),
  ('00000000-0000-0000-0000-0000000000e3', 'Real Coach', null);
update public.users set is_coach = true where id = '00000000-0000-0000-0000-0000000000e3';
do $$
declare w uuid; we uuid;
begin
  insert into public.workouts (user_id, week_number, day_number, focus)
    values ('00000000-0000-0000-0000-0000000000e1', 1, 1, 'Real day') returning id into w;
  insert into public.scheduled_workouts (workout_id, user_id, date) values (w, '00000000-0000-0000-0000-0000000000e1', current_date);
  insert into public.workout_exercises (workout_id, exercise_id, sets, reps, weight_guidance)
    select w, id, 3, '5', 'heavy' from public.exercises where name = 'Back Squat' returning id into we;
  insert into public.logs (workout_exercise_id, user_id, set_number, actual_reps, actual_weight)
    values (we, '00000000-0000-0000-0000-0000000000e1', 1, 5, 225);
end $$;
insert into public.leaderboard_groups (id, name, join_code) values
  ('00000000-0000-0000-0000-00000000f001', 'Real Family', 'REAL01');
insert into public.leaderboard_group_members (group_id, user_id) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000e2');
-- A second bucket with an open insert policy: the demo block must hold in
-- every bucket, not just exercise-media.
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false) on conflict do nothing;
drop policy if exists test_avatars_insert on storage.objects;
create policy test_avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars');
drop policy if exists test_avatars_select on storage.objects;
create policy test_avatars_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars');

-- Snapshot of everything that isn't demo data.
create temp table real_before as
  select 'workouts' t, count(*) n from public.workouts
  union all select 'scheduled', count(*) from public.scheduled_workouts
  union all select 'workout_exercises', count(*) from public.workout_exercises
  union all select 'logs', count(*) from public.logs
  union all select 'users', count(*) from public.users
  union all select 'groups', count(*) from public.leaderboard_groups
  union all select 'members', count(*) from public.leaderboard_group_members
  union all select 'coach_links', count(*) from public.coach_athletes
  union all select 'exercises', count(*) from public.exercises;

set client_min_messages = warning;
\ir ../2026-12-demo-mode.sql
\ir ../2026-12-demo-mode.sql
-- The seed file itself (dated from current_date) runs cleanly, twice.
\ir ../2026-12-demo-seed.sql
\ir ../2026-12-demo-seed.sql
set client_min_messages = notice;

-- ── Migration shape ─────────────────────────────────────────────────────
select pg_temp.check(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
     and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'aa_demo_read_only')),
  'every public table has the aa_demo_read_only trigger');
select pg_temp.check(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
     and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'aa_demo_read_only_truncate')),
  'every public table has the truncate block');
select pg_temp.check(
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'demo_read_only_%' and permissive = 'RESTRICTIVE') = 3,
  'three RESTRICTIVE storage policies');
select pg_temp.check(
  not has_function_privilege('authenticated', 'public.is_demo_user(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.current_user_is_demo()', 'execute'),
  'is_demo_user is internal; current_user_is_demo not for anon');

-- Every function the API can call has been reviewed for demo mode. A new
-- RPC that writes is still blocked by the table triggers, but add it here
-- (and to the demo tests) on purpose.
select pg_temp.check(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and has_function_privilege('authenticated', p.oid, 'execute')
      and p.proname not in (
        'choose_training_mode', 'claim_ai_generation', 'create_leaderboard_group',
        'current_user_is_demo', 'end_coach_relationship', 'ensure_shared_exercise',
        'exercise_used_in_visible_workout', 'family_leaderboard', 'has_active_coach',
        'has_active_coach_folder', 'invite_athlete_by_email', 'is_active_coach_of',
        'is_coach_user', 'is_leaderboard_group_member', 'join_leaderboard_group',
        'leave_leaderboard_group', 'list_my_coach_links', 'my_leaderboard_groups',
        'respond_to_coach_invite', 'workout_exercise_owner')) = '',
  'no unreviewed RPCs are callable by authenticated');

-- ── Seed ────────────────────────────────────────────────────────────────
select pg_temp.check(
  pg_temp.try($$select demo_admin.reset_demo_data('real1@example.com')$$) like 'P0001%',
  'seed refuses an account that already has real data');
select pg_temp.check(
  pg_temp.try($$select demo_admin.reset_demo_data('nobody@example.com')$$) like 'P0001%',
  'seed refuses an email with no auth user');

-- Fixed "today" (a Saturday) so the shape checks are deterministic.
select demo_admin.reset_demo_data('demo@cuebookapp.com', date '2026-12-05') \gset
create temp table demo_counts_1 as
  select (select count(*) from public.workouts where user_id = '00000000-0000-0000-0000-0000000000d1') w,
         (select count(*) from public.logs where user_id = '00000000-0000-0000-0000-0000000000d1') l,
         (select count(*) from public.log_splits s join public.logs l on l.id = s.log_id
            where l.user_id = '00000000-0000-0000-0000-0000000000d1') s;
select demo_admin.reset_demo_data('demo@cuebookapp.com', date '2026-12-05') \gset
select pg_temp.check(
  (select (w, l, s) from demo_counts_1) =
  (select ((select count(*) from public.workouts where user_id = '00000000-0000-0000-0000-0000000000d1'),
           (select count(*) from public.logs where user_id = '00000000-0000-0000-0000-0000000000d1'),
           (select count(*) from public.log_splits s join public.logs l on l.id = s.log_id
              where l.user_id = '00000000-0000-0000-0000-0000000000d1'))),
  'seed is re-runnable: same data on a second run');

create temp table d as select '00000000-0000-0000-0000-0000000000d1'::uuid as id;

select pg_temp.check(
  (select bool_and(is_demo) from public.users
    where id in ('00000000-0000-0000-0000-0000000000d1',
                 'd3e00000-0000-4000-8000-00000000000a', 'd3e00000-0000-4000-8000-00000000000b')),
  'demo + both teammates are is_demo');
select pg_temp.check(
  (select count(*) from public.users where is_demo) = 3, 'exactly three demo profiles');
select pg_temp.check(
  (select training_mode from public.users where id = (select id from d)) = 'ai',
  'demo is an AI-trainer athlete');
select pg_temp.check(
  (select count(distinct week_number) from public.workouts where user_id = (select id from d)) = 6
  and (select count(*) from public.workouts where user_id = (select id from d)) = 24,
  'six weeks × four days');
select pg_temp.check(
  (select count(*) from public.scheduled_workouts where user_id = (select id from d)
      and date < date '2026-12-05' and status = 'pending') = 1,
  'exactly one missed workout in the past');
select pg_temp.check(
  (select count(*) from public.scheduled_workouts where user_id = (select id from d)
      and date >= date '2026-12-05' and status = 'completed') = 0,
  'nothing from today on is completed');
select pg_temp.check(
  (select count(*) from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
     join public.scheduled_workouts sw on sw.workout_id = we.workout_id
    where l.user_id = (select id from d) and sw.date >= date '2026-12-05') = 0,
  'no logs on today or later');
select pg_temp.check(
  (select count(*) from public.logs where user_id = (select id from d) and rpe is not null) > 150,
  'sets logged with RPE');
select pg_temp.check(
  (select count(*) from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
     join public.workouts w on w.id = we.workout_id join public.exercises e on e.id = we.exercise_id
    where l.user_id = (select id from d) and l.pain_flag and w.week_number = 3 and e.name = 'Back Squat') = 2,
  'week 3 Back Squat: pain flag on sets 3–4');
select pg_temp.check(
  exists (select 1 from public.exercise_notes n where n.user_id = (select id from d) and n.is_pain
             and n.pain_severity = 2 and n.pain_areas = array['knee']),
  'a pain note with severity and area');
select pg_temp.check(
  (select count(*) from public.exercise_notes n where n.user_id = (select id from d) and not n.is_pain) >= 3,
  'ordinary athlete notes');
select pg_temp.check(
  exists (select 1 from public.workout_exercises we join public.workouts w on w.id = we.workout_id
            join public.exercises e on e.id = we.exercise_id
           where w.user_id = (select id from d) and w.week_number = 4 and e.name = 'Goblet Squat'
             and we.notes like 'Swapped in for Back Squat%')
  and not exists (select 1 from public.workout_exercises we join public.workouts w on w.id = we.workout_id
            join public.exercises e on e.id = we.exercise_id
           where w.user_id = (select id from d) and w.week_number = 4 and e.name = 'Back Squat'),
  'week 4 adapted: Back Squat swapped for Goblet Squat with the reason');
select pg_temp.check(
  (select max(l.actual_weight) from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
     join public.exercises e on e.id = we.exercise_id
    where l.user_id = (select id from d) and e.name = 'Barbell Bench Press')
  > (select min(l.actual_weight) from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
     join public.exercises e on e.id = we.exercise_id
    where l.user_id = (select id from d) and e.name = 'Barbell Bench Press'),
  'loads progress over time');
select pg_temp.check(
  (select count(*) from public.log_splits s join public.logs l on l.id = s.log_id
    where l.user_id = (select id from d)) = 6 * 6
  and (select bool_and(s.split_number % 2 = 1 and s.pace ~ '^\d+:\d\d$') from public.log_splits s
         join public.logs l on l.id = s.log_id where l.user_id = (select id from d)),
  'interval row: 6 work splits per session with pace');
select pg_temp.check(
  exists (select 1 from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
            join public.exercises e on e.id = we.exercise_id
           where l.user_id = (select id from d) and e.name = 'Easy Run'
             and l.actual_distance > 0 and l.actual_duration_seconds > 0),
  'steady cardio logged with time + distance');
select pg_temp.check(
  (select count(*) from public.logs l join public.workout_exercises we on we.id = l.workout_exercise_id
     join public.exercises e on e.id = we.exercise_id
    where l.user_id = (select id from d) and e.movement_pattern in ('warmup_mobility', 'cardio_warmup')) > 50,
  'warm-ups logged');
select pg_temp.check(
  (select count(*) from public.leaderboard_group_members m join public.leaderboard_groups g on g.id = m.group_id
    where g.name = 'Demo Crew') = 3,
  'Demo Crew group with the demo + two teammates');
select pg_temp.check(
  (select count(*) from public.leaderboard_groups where name = 'Demo Crew') = 1,
  'only one Demo Crew after several runs');
select pg_temp.check(
  (select bool_and(coalesce(encrypted_password, '') = '') from auth.users
    where id in ('d3e00000-0000-4000-8000-00000000000a', 'd3e00000-0000-4000-8000-00000000000b')),
  'teammates have no password');
select pg_temp.check(
  (select string_agg(t || '=' || n, ',' order by t) from real_before) =
  (select string_agg(t || '=' || n, ',' order by t) from (
     select 'workouts' t, count(*) n from public.workouts where user_id not in (select id from public.users where is_demo)
     union all select 'scheduled', count(*) from public.scheduled_workouts where user_id not in (select id from public.users where is_demo)
     union all select 'workout_exercises', count(*) from public.workout_exercises we join public.workouts w on w.id = we.workout_id
                where w.user_id not in (select id from public.users where is_demo)
     union all select 'logs', count(*) from public.logs where user_id not in (select id from public.users where is_demo)
     union all select 'users', count(*) from public.users where not is_demo
     union all select 'groups', count(*) from public.leaderboard_groups where name <> 'Demo Crew'
     union all select 'members', count(*) from public.leaderboard_group_members where user_id not in (select id from public.users where is_demo)
     union all select 'coach_links', count(*) from public.coach_athletes
     union all select 'exercises', count(*) from public.exercises) x),
  'seed leaves every real row alone');

-- ── As the demo user: reads ─────────────────────────────────────────────
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.check((select count(*) from public.workouts) = 24, 'demo reads its own workouts');
select pg_temp.check(
  (select count(*) from public.users) = 1
  and (select count(*) from public.logs where user_id <> '00000000-0000-0000-0000-0000000000d1') = 0
  and (select count(*) from public.workouts where user_id <> '00000000-0000-0000-0000-0000000000d1') = 0,
  'demo sees no other account''s rows');
select pg_temp.check(public.current_user_is_demo(), 'current_user_is_demo() is true for the demo');
select pg_temp.check(
  (select count(*) from public.family_leaderboard(date '2026-12-05')) = 3
  and (select bool_and(user_id in ('00000000-0000-0000-0000-0000000000d1',
         'd3e00000-0000-4000-8000-00000000000a', 'd3e00000-0000-4000-8000-00000000000b'))
         from public.family_leaderboard(date '2026-12-05'))
  and (select bool_and(weekly_score > 0 and streak > 0) from public.family_leaderboard(date '2026-12-05')),
  'demo leaderboard: exactly the demo crew, with scores and streaks');
select pg_temp.check(
  (select count(*) from public.my_leaderboard_groups()) = 1, 'demo is only in Demo Crew');
select pg_temp.check((select count(*) from public.list_my_coach_links()) = 0, 'demo has no coach links');
rollback;

-- ── As the demo user: every write is refused ────────────────────────────
create temp table demo_writes (sql text);
insert into demo_writes values
  ($$update public.users set name = 'Hacked' where id = '00000000-0000-0000-0000-0000000000d1'$$),
  ($$insert into public.users (id, name) values ('00000000-0000-0000-0000-0000000000d1', 'x') on conflict (id) do update set name = 'x'$$),
  ($$insert into public.workouts (user_id, week_number, day_number, focus) values ('00000000-0000-0000-0000-0000000000d1', 7, 1, 'x')$$),
  ($$update public.workouts set focus = 'x' where user_id = '00000000-0000-0000-0000-0000000000d1'$$),
  ($$delete from public.workouts where user_id = '00000000-0000-0000-0000-0000000000d1'$$),
  ($$update public.scheduled_workouts set status = 'completed' where user_id = '00000000-0000-0000-0000-0000000000d1'$$),
  ($$delete from public.scheduled_workouts where user_id = '00000000-0000-0000-0000-0000000000d1'$$),
  ($$update public.workout_exercises set sets = sets + 1$$),
  ($$delete from public.workout_exercises$$),
  ($$insert into public.workout_exercises (workout_id, exercise_id, sets, reps, weight_guidance)
     select w.id, e.id, 3, '5', 'x' from public.workouts w, public.exercises e where e.owner_id is null limit 1$$),
  ($$insert into public.logs (workout_exercise_id, user_id, set_number, actual_reps)
     select id, '00000000-0000-0000-0000-0000000000d1', 9, 5 from public.workout_exercises limit 1$$),
  ($$update public.logs set rpe = 5$$),
  ($$delete from public.logs$$),
  ($$update public.log_splits set pace = '0:01'$$),
  ($$delete from public.log_splits$$),
  ($$insert into public.exercise_notes (workout_exercise_id, user_id, note)
     select we.id, '00000000-0000-0000-0000-0000000000d1', 'x' from public.workout_exercises we
      where not exists (select 1 from public.exercise_notes n where n.workout_exercise_id = we.id) limit 1$$),
  ($$update public.exercise_notes set note = 'x'$$),
  ($$delete from public.exercise_notes$$),
  ($$insert into public.exercises (name, movement_pattern, muscle_group, owner_id)
     values ('Demo Custom Lift', 'other', 'general', '00000000-0000-0000-0000-0000000000d1')$$),
  ($$insert into public.proposed_substitutions (primary_exercise_id, proposed_new_exercise_name, reason_tag, reasoning)
     select id, 'Demo Proposal', 'x', 'x' from public.exercises where owner_id is null limit 1$$),
  ($$truncate public.logs cascade$$),
  ($$select public.create_leaderboard_group('Demo Group 2')$$),
  ($$select public.join_leaderboard_group('REAL01')$$),
  ($$select public.leave_leaderboard_group(g.id) from public.leaderboard_groups g where g.name = 'Demo Crew'$$),
  ($$select public.choose_training_mode('coached')$$),
  ($$select public.claim_ai_generation('program')$$),
  ($$select public.claim_ai_generation('proposal')$$),
  ($$select public.ensure_shared_exercise('Brand New Demo Lift')$$),
  ($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-0000-0000-0000000000d1/x.png')$$),
  ($$insert into storage.objects (bucket_id, name) values ('exercise-media', '00000000-0000-0000-0000-0000000000d1/x.png')$$);

do $$
declare
  r record;
  v text;
begin
  for r in select sql from demo_writes loop
    perform set_config('role', 'authenticated', true);
    perform pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
    v := pg_temp.try(r.sql);
    perform set_config('role', 'postgres', true);
    if v = 'ok' then
      raise exception 'FAIL: demo write succeeded: %', r.sql;
    end if;
    -- Tables and RPCs: the demo trigger. Storage: the RESTRICTIVE policy
    -- (a plain row-level security error, no hint).
    if (r.sql like '%storage.objects%' and v not like '42501%')
       or (r.sql not like '%storage.objects%' and v <> '42501 demo_read_only') then
      raise exception 'FAIL: demo write refused with an unexpected error (%): %', v, r.sql;
    end if;
  end loop;
  raise notice 'ok - % demo writes refused (tables, RPCs, storage, truncate)', (select count(*) from demo_writes);
end $$;

select pg_temp.check(
  (select count(*) from public.workouts where user_id = '00000000-0000-0000-0000-0000000000d1') = 24
  and (select l from demo_counts_1) = (select count(*) from public.logs where user_id = '00000000-0000-0000-0000-0000000000d1')
  and (select name from public.users where id = '00000000-0000-0000-0000-0000000000d1') = 'Alex (demo)'
  and not exists (select 1 from public.exercises where name in ('Brand New Demo Lift', 'Demo Custom Lift'))
  and not exists (select 1 from public.leaderboard_group_members
                   where user_id = '00000000-0000-0000-0000-0000000000d1'
                     and group_id = '00000000-0000-0000-0000-00000000f001')
  and not exists (select 1 from public.ai_generation_log where user_id = '00000000-0000-0000-0000-0000000000d1')
  and not exists (select 1 from storage.objects where name like '00000000-0000-0000-0000-0000000000d1/%'),
  'after all attempts the demo data is unchanged');

-- ── Real users are unaffected ───────────────────────────────────────────
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.check(not public.current_user_is_demo(), 'current_user_is_demo() is false for a real user');
select pg_temp.check(
  pg_temp.try($$update public.users set name = 'Real One!' where id = '00000000-0000-0000-0000-0000000000e1'$$) = 'ok'
  and pg_temp.try($$insert into public.workouts (user_id, week_number, day_number, focus)
                    values ('00000000-0000-0000-0000-0000000000e1', 2, 1, 'Real day 2')$$) = 'ok'
  and pg_temp.try($$insert into public.logs (workout_exercise_id, user_id, set_number, actual_reps)
                    select we.id, '00000000-0000-0000-0000-0000000000e1', 2, 5 from public.workout_exercises we
                      join public.workouts w on w.id = we.workout_id where w.focus = 'Real day'$$) = 'ok'
  and pg_temp.try($$select public.create_leaderboard_group('Real Group 2')$$) = 'ok'
  and pg_temp.try($$insert into storage.objects (bucket_id, name) values ('avatars', 'e1/x.png')$$) = 'ok',
  'a real user can still write (tables, RPCs, storage)');
update public.users set is_demo = true where id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.check(
  (select not is_demo from public.users where id = '00000000-0000-0000-0000-0000000000e1'),
  'a real user can''t set is_demo on themselves');
select pg_temp.check(
  (select count(*) from public.family_leaderboard(date '2026-12-05')) = 2
  and not exists (select 1 from public.family_leaderboard(date '2026-12-05') f
                   join public.users u on u.id = f.user_id where u.is_demo),
  'real leaderboard shows the real group and no demo account');
rollback;

-- The demo group's code is public (it's in the demo UI): a real user still can't join.
create temp table demo_code as select join_code from public.leaderboard_groups where name = 'Demo Crew';
grant select on demo_code to authenticated;
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.check(
  pg_temp.try(format('select public.join_leaderboard_group(%L)', (select join_code from demo_code))) = '42501 demo_isolation',
  'a real user can''t join the demo group with its code');
rollback;

-- A real coach can't invite the demo account.
begin;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.check(
  pg_temp.try($$select public.invite_athlete_by_email('demo@cuebookapp.com')$$) = '42501 demo_isolation',
  'a real coach can''t invite the demo email');
rollback;

-- Isolation also holds for privileged writers (SQL editor / service role).
select pg_temp.check(
  pg_temp.try($$insert into public.leaderboard_group_members (group_id, user_id)
               values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000d1')$$) = '42501 demo_isolation',
  'SQL editor can''t put the demo in a real group');
select pg_temp.check(
  pg_temp.try($$insert into public.coach_athletes (coach_id, athlete_id, status)
               values ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000d1', 'pending')$$) = '42501 demo_isolation',
  'SQL editor can''t link the demo to a real coach');
select pg_temp.check(
  pg_temp.try($$update public.users set is_demo = true where id = '00000000-0000-0000-0000-0000000000e1'$$) like '42501%',
  'a real account in a real group can''t be flipped to demo');

-- The seed's SQL-editor writes aren't blocked by the demo triggers.
select pg_temp.check(
  pg_temp.try($$update public.users set name = 'Alex (demo)' where id = '00000000-0000-0000-0000-0000000000d1'$$) = 'ok',
  'SQL editor can still edit the demo');

-- ── auth.users: the Auth API can't take over the demo account ───────────
set session authorization supabase_auth_admin;
update auth.users
   set encrypted_password = 'attacker-hash', email = 'attacker@example.com',
       raw_user_meta_data = '{"name":"pwned"}', phone = '+15550000000',
       email_change = 'attacker@example.com', email_change_token_new = 'tok',
       last_sign_in_at = now()
 where id = '00000000-0000-0000-0000-0000000000d1';
update auth.users set encrypted_password = 'new-r2-hash' where id = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.try($$delete from auth.users where id = '00000000-0000-0000-0000-0000000000d1'$$) as auth_delete \gset
reset session authorization;
select pg_temp.check(
  (select encrypted_password = 'hash-demo' and email = 'Demo@CuebookApp.com' and phone is null
          and raw_user_meta_data = '{}'::jsonb and email_change is null and email_change_token_new is null
     from auth.users where id = '00000000-0000-0000-0000-0000000000d1'),
  'Auth API: demo password / email / phone / metadata changes are undone');
select pg_temp.check(
  (select last_sign_in_at is not null from auth.users where id = '00000000-0000-0000-0000-0000000000d1'),
  'Auth API: sign-in bookkeeping still updates');
select pg_temp.check(
  (select encrypted_password from auth.users where id = '00000000-0000-0000-0000-0000000000e2') = 'new-r2-hash',
  'Auth API: real users can still change their password');
select pg_temp.check(:'auth_delete' like '42501%'
  and exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000d1'),
  'Auth API: can''t delete the demo account');
update auth.users set encrypted_password = 'rotated' where id = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.check(
  (select encrypted_password from auth.users where id = '00000000-0000-0000-0000-0000000000d1') = 'rotated',
  'SQL editor can still rotate the demo password');
