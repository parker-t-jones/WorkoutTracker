-- Tests for 2026-12-pain-detail.sql (applied twice for idempotency).
\set ON_ERROR_STOP 1
\set QUIET 1

create or replace function pg_temp.check(ok boolean, msg text) returns void
language plpgsql as $$ begin
  if ok is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

\ir ../2026-12-pain-detail.sql
\ir ../2026-12-pain-detail.sql

do $$
declare
  u uuid := '00000000-0000-0000-0000-0000000000b2';
  w uuid;
  we uuid;
  ok boolean;
begin
  insert into public.workouts (user_id, week_number, day_number, focus)
    values (u, 1, 1, 'Pain test') returning id into w;
  insert into public.exercises (name, movement_pattern, muscle_group)
    values ('Pain Test Lift', 'hinge', 'hamstrings') on conflict (name) do nothing;
  insert into public.workout_exercises (workout_id, exercise_id, sets, reps, weight_guidance)
    select w, id, 3, '8', 'RPE 7' from public.exercises where name = 'Pain Test Lift'
    returning id into we;

  -- Old-style row (no detail) still works and defaults to no areas.
  insert into public.exercise_notes (workout_exercise_id, user_id, note, is_pain)
    values (we, u, 'tweaked it', true);
  perform pg_temp.check(
    (select pain_severity is null and pain_areas = '{}' from public.exercise_notes where workout_exercise_id = we),
    'defaults: severity null, no areas');

  update public.exercise_notes set pain_severity = 3, pain_areas = array['hamstring','glute']
    where workout_exercise_id = we;
  perform pg_temp.check(
    (select pain_severity = 3 and pain_areas = array['hamstring','glute'] from public.exercise_notes where workout_exercise_id = we),
    'severity + areas saved');

  begin
    update public.exercise_notes set pain_severity = 4 where workout_exercise_id = we;
    ok := false;
  exception when check_violation then ok := true;
  end;
  perform pg_temp.check(ok, 'severity outside 1–3 rejected');

  begin
    update public.exercise_notes set pain_areas = array['elbow','spleen'] where workout_exercise_id = we;
    ok := false;
  exception when check_violation then ok := true;
  end;
  perform pg_temp.check(ok, 'unknown area rejected');

  begin
    update public.exercise_notes
      set pain_areas = array['knee','ankle','hip','back','shoulder','elbow','wrist'] where workout_exercise_id = we;
    ok := false;
  exception when check_violation then ok := true;
  end;
  perform pg_temp.check(ok, 'more than 6 areas rejected');
end $$;
