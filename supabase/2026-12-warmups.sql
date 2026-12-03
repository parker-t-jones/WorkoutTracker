-- 2026-12 warm-ups: a warm-up library for the AI trainer + leaderboard fix.
-- Run in the Supabase SQL editor AFTER 2026-12-coach-invites.sql.
-- Safe to re-run. If you re-run leaderboard.sql, re-run this file afterwards
-- (section 2 replaces week_score_for).
--
-- Sections:
--   1. Shared warm-up exercises
--        movement_pattern 'warmup_mobility' → dynamic stretches / drills
--        movement_pattern 'cardio_warmup'   → light machine cardio
--      generate-program puts one light cardio + 2–4 drills at the start of
--      every AI-written workout (supabase/functions/generate-program/
--      sessionRules.ts expandWarmups). The names must match WARMUP_DRILLS /
--      WARMUP_CARDIO in that file.
--   2. week_score_for: warm-up rows no longer count toward the leaderboard's
--      "exercises logged" share, so skipping leg swings doesn't cost points.

-- ═════════════════════════════════════════════════════════════════════════
-- 1. Warm-up library
-- ═════════════════════════════════════════════════════════════════════════
-- An existing row with the same name is only reclassified when it is a
-- shared exercise (owner_id null) that was never given a real pattern
-- (e.g. an AI-picked name created by ensure_shared_exercise as 'other').
-- A coach's private exercise or a real strength exercise is left alone.
insert into public.exercises (
  name, movement_pattern, muscle_group, modality, typically_interval,
  equipment_required, contraindication_tags
) values
  -- Dynamic drills: lower body / hips
  ('Leg Swings',                  'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Walking Knee Hugs',           'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Hip Openers',                 'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Ankle Rocks',                 'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('90/90 Hip Switches',          'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Walking Lunge with Rotation', 'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', array['high_knee_strain']),
  ('Squat to Stand',              'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', array['high_knee_strain']),
  -- Dynamic drills: upper body / shoulders / T-spine
  ('Arm Circles',                 'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Cross-Body Arm Swings',       'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Band Pass-Throughs',          'warmup_mobility', 'warm-up', 'strength', false, 'bands',      array['high_shoulder_strain']),
  ('Open Book Rotation',          'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  ('Scapular Push-Up',            'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', array['high_wrist_strain']),
  ('Wall Slides',                 'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  -- Dynamic drills: full body
  ('World''s Greatest Stretch',   'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', array['high_knee_strain']),
  ('Inchworm',                    'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', array['high_wrist_strain','high_shoulder_strain']),
  ('Cat-Cow',                     'warmup_mobility', 'warm-up', 'strength', false, 'bodyweight', '{}'),
  -- Light cardio (same pattern as the existing 'Cardio Warm-up' jog)
  ('Air Bike Warm-up',            'cardio_warmup',   'cardio',  'cardio',   false, 'bike',       '{}'),
  ('Bike Warm-up',                'cardio_warmup',   'cardio',  'cardio',   false, 'bike',       '{}'),
  ('Rower Warm-up',               'cardio_warmup',   'cardio',  'cardio',   false, 'rower',      '{}'),
  ('Treadmill Warm-up',           'cardio_warmup',   'cardio',  'cardio',   false, 'machine',    '{}'),
  ('Elliptical Warm-up',          'cardio_warmup',   'cardio',  'cardio',   false, 'machine',    '{}')
on conflict (name) do update set
  movement_pattern      = excluded.movement_pattern,
  muscle_group          = excluded.muscle_group,
  modality              = excluded.modality,
  typically_interval    = excluded.typically_interval,
  equipment_required    = excluded.equipment_required,
  contraindication_tags = excluded.contraindication_tags
where public.exercises.owner_id is null
  and public.exercises.movement_pattern in
      ('other', 'cardio_other', 'warmup_mobility', 'cardio_warmup');

-- ═════════════════════════════════════════════════════════════════════════
-- 2. Leaderboard: ignore warm-up rows
-- ═════════════════════════════════════════════════════════════════════════
-- Same scoring as leaderboard.sql (60% workouts completed, 40% exercises with
-- at least one log); the only change is the `we` CTE skips warm-ups. Keep the
-- warm-up test in step with isWarmupExercise() in src/lib/warmup.js.
create or replace function public.week_score_for(
  p_user_id uuid,
  p_week_start date,
  p_week_end date
)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  with sw as (
    select id, workout_id, status
    from scheduled_workouts
    where user_id = p_user_id
      and date >= p_week_start
      and date <= p_week_end
  ),
  workout_stats as (
    select
      count(*)::numeric as total,
      count(*) filter (where status = 'completed')::numeric as completed
    from sw
  ),
  we as (
    select we.id
    from workout_exercises we
    join exercises e on e.id = we.exercise_id
    where we.workout_id in (select workout_id from sw)
      and e.movement_pattern not in ('warmup_mobility', 'cardio_warmup')
      and e.name !~* 'warm-?up'
  ),
  exercise_stats as (
    select
      count(*)::numeric as total,
      count(*) filter (
        where exists (
          select 1
          from logs l
          where l.workout_exercise_id = we.id
            and l.user_id = p_user_id
        )
      )::numeric as completed
    from we
  )
  select
    case
      -- No scheduled work this week → NULL (omit from monthly average / breaks streak).
      when (select total from workout_stats) = 0 then null
      else
        (
          ((select completed from workout_stats) / (select total from workout_stats)) * 0.6
        )
        + (
          case
            when (select total from exercise_stats) = 0 then 0::numeric
            else
              ((select completed from exercise_stats) / (select total from exercise_stats)) * 0.4
          end
        )
    end;
$$;

revoke all on function public.week_score_for(uuid, date, date) from public;
revoke all on function public.week_score_for(uuid, date, date) from anon, authenticated;
-- Not granted to clients — only used inside family_leaderboard.

notify pgrst, 'reload schema';
