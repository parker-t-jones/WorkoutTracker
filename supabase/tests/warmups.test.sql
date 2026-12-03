-- Tests for 2026-12-warmups.sql. Run by scripts/test-sql.sh after every
-- other migration; this file applies the warm-up migration itself (twice,
-- for idempotency) around pre-existing catalog rows. Raises on failure.
\set ON_ERROR_STOP 1
\set QUIET 1

create or replace function pg_temp.check(ok boolean, msg text) returns void
language plpgsql as $$ begin
  if ok is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Catalog rows that exist before the migration.
insert into public.exercises (name, movement_pattern, muscle_group, modality, owner_id) values
  ('Leg Swings', 'other', 'general', 'strength', null),            -- AI-created via ensure_shared_exercise
  ('Wall Slides', 'vertical_push', 'shoulders', 'strength', null)  -- a real strength classification
on conflict (name) do nothing;
insert into public.exercises (name, movement_pattern, muscle_group, modality, owner_id) values
  ('Inchworm', 'other', 'general', 'strength', '00000000-0000-0000-0000-0000000000a1') -- a coach's private exercise
on conflict (name) do nothing;

\ir ../2026-12-warmups.sql
\ir ../2026-12-warmups.sql

select pg_temp.check(
  (select count(*) from public.exercises where movement_pattern = 'warmup_mobility') = 14,
  'drills seeded (16 minus Wall Slides / private Inchworm left alone)');
select pg_temp.check(
  (select count(*) from public.exercises where movement_pattern = 'cardio_warmup') = 6,
  'cardio warm-ups: Cardio Warm-up + 5 machines');
select pg_temp.check(
  (select movement_pattern || '/' || muscle_group from public.exercises where name = 'Leg Swings') = 'warmup_mobility/warm-up',
  'unclassified shared row is reclassified');
select pg_temp.check(
  (select movement_pattern from public.exercises where name = 'Wall Slides') = 'vertical_push',
  'real strength exercise is not reclassified');
select pg_temp.check(
  (select owner_id is not null and movement_pattern = 'other' from public.exercises where name = 'Inchworm'),
  'coach private exercise is untouched');
select pg_temp.check(
  (select contraindication_tags from public.exercises where name = 'World''s Greatest Stretch') = array['high_knee_strain'],
  'contraindication tags seeded');
select pg_temp.check(
  (select equipment_required from public.exercises where name = 'Rower Warm-up') = 'rower',
  'machine warm-up equipment');

-- ── Leaderboard ignores warm-ups ────────────────────────────────────────
do $$
declare
  u uuid := '00000000-0000-0000-0000-0000000000b1';
  w uuid;
  sq uuid;
begin
  insert into public.workouts (user_id, week_number, day_number, focus)
    values (u, 9, 1, 'Lower') returning id into w;
  insert into public.scheduled_workouts (workout_id, user_id, date, status)
    values (w, u, date '2030-01-07', 'completed');
  insert into public.workout_exercises (workout_id, exercise_id, sets, reps, weight_guidance)
    select w, id, 1, '10', 'bodyweight' from public.exercises
     where name in ('Rower Warm-up', 'Leg Swings', 'Hip Openers');
  insert into public.exercises (name, movement_pattern, muscle_group)
    values ('Back Squat', 'squat', 'quads') on conflict (name) do nothing;
  insert into public.workout_exercises (workout_id, exercise_id, sets, reps, weight_guidance)
    select w, id, 3, '5', 'RPE 7' from public.exercises where name = 'Back Squat'
    returning id into sq;
  insert into public.logs (workout_exercise_id, user_id, set_number, actual_reps, actual_weight)
    values (sq, u, 1, 5, 100);
end $$;

select pg_temp.check(
  public.week_score_for('00000000-0000-0000-0000-0000000000b1', date '2030-01-06', date '2030-01-12') = 1,
  'week_score_for: unlogged warm-ups do not lower the score (1.0)');
