-- 2026-12 arms: biceps / triceps exercises + vetted swaps between them.
-- Run in the Supabase SQL editor AFTER 2026-12-pain-detail.sql. Safe to re-run.
-- seed-substitutions.sql starts with "delete from public.substitutions":
-- if you ever re-run it, re-run this file afterwards.
--
-- The library had no arm exercises, so the AI (which only picks library
-- names) never programmed arm work and coaches had nothing to pick.
-- movement_pattern 'biceps' / 'triceps' are accessory work in
-- generate-program/sessionRules.ts. high_elbow_strain is the elbow pain tag.

-- ── 1. Exercises ───────────────────────────────────────────────────────────
-- An existing row with the same name is only updated when it's a shared
-- exercise (owner_id null) that was never classified (an AI-created 'other').
insert into public.exercises (
  name, movement_pattern, muscle_group, modality, typically_interval,
  equipment_required, contraindication_tags
) values
  -- Biceps
  ('Dumbbell Curl',             'biceps',  'biceps',  'strength', false, 'dumbbell',   '{}'),
  ('Hammer Curl',               'biceps',  'biceps',  'strength', false, 'dumbbell',   '{}'),
  ('Incline Dumbbell Curl',     'biceps',  'biceps',  'strength', false, 'dumbbell',   array['high_shoulder_strain']),
  ('Barbell Curl',              'biceps',  'biceps',  'strength', false, 'barbell',    array['high_wrist_strain','high_elbow_strain']),
  ('EZ-Bar Curl',               'biceps',  'biceps',  'strength', false, 'barbell',    array['high_elbow_strain']),
  ('Preacher Curl',             'biceps',  'biceps',  'strength', false, 'machine',    array['high_elbow_strain']),
  ('Cable Curl',                'biceps',  'biceps',  'strength', false, 'cable',      '{}'),
  ('Band Curl',                 'biceps',  'biceps',  'strength', false, 'bands',      '{}'),
  ('Kettlebell Curl',           'biceps',  'biceps',  'strength', false, 'kettlebell', '{}'),
  -- Triceps
  ('Triceps Pushdown',          'triceps', 'triceps', 'strength', false, 'cable',      '{}'),
  ('Overhead Cable Triceps Extension', 'triceps', 'triceps', 'strength', false, 'cable', array['high_shoulder_strain','high_elbow_strain']),
  ('Dumbbell Overhead Triceps Extension', 'triceps', 'triceps', 'strength', false, 'dumbbell', array['high_shoulder_strain','high_elbow_strain']),
  ('Skull Crusher',             'triceps', 'triceps', 'strength', false, 'barbell',    array['high_elbow_strain']),
  ('Dumbbell Skull Crusher',    'triceps', 'triceps', 'strength', false, 'dumbbell',   array['high_elbow_strain']),
  ('Close-Grip Bench Press',    'triceps', 'triceps', 'strength', false, 'barbell',    array['high_wrist_strain','high_shoulder_strain']),
  ('Bench Dip',                 'triceps', 'triceps', 'strength', false, 'bodyweight', array['high_shoulder_strain','high_wrist_strain']),
  ('Diamond Push-Up',           'triceps', 'triceps', 'strength', false, 'bodyweight', array['high_wrist_strain','high_elbow_strain']),
  ('Dumbbell Kickback',         'triceps', 'triceps', 'strength', false, 'dumbbell',   '{}'),
  ('Band Triceps Pushdown',     'triceps', 'triceps', 'strength', false, 'bands',      '{}')
on conflict (name) do update set
  movement_pattern      = excluded.movement_pattern,
  muscle_group          = excluded.muscle_group,
  modality              = excluded.modality,
  typically_interval    = excluded.typically_interval,
  equipment_required    = excluded.equipment_required,
  contraindication_tags = excluded.contraindication_tags
where public.exercises.owner_id is null
  and public.exercises.movement_pattern in ('other', 'biceps', 'triceps');

-- ── 2. Vetted swaps (used when an arm exercise is flagged painful or the
--       equipment isn't there). Rank 1 = first choice.
insert into public.substitutions (primary_exercise_id, substitute_exercise_id, reason_tag, priority_rank)
select p.id, s.id, v.reason_tag, v.priority_rank
from (
  values
    ('Barbell Curl', 'EZ-Bar Curl', 'lower_joint_strain', 1),
    ('Barbell Curl', 'Dumbbell Curl', 'equipment_alt', 2),
    ('Barbell Curl', 'Cable Curl', 'similar_pattern', 3),
    ('EZ-Bar Curl', 'Hammer Curl', 'lower_joint_strain', 1),
    ('EZ-Bar Curl', 'Dumbbell Curl', 'equipment_alt', 2),
    ('Dumbbell Curl', 'Hammer Curl', 'lower_joint_strain', 1),
    ('Dumbbell Curl', 'Cable Curl', 'similar_pattern', 2),
    ('Dumbbell Curl', 'Band Curl', 'equipment_alt', 3),
    ('Hammer Curl', 'Cable Curl', 'similar_pattern', 1),
    ('Hammer Curl', 'Band Curl', 'equipment_alt', 2),
    ('Incline Dumbbell Curl', 'Dumbbell Curl', 'lower_joint_strain', 1),
    ('Incline Dumbbell Curl', 'Hammer Curl', 'similar_pattern', 2),
    ('Preacher Curl', 'Hammer Curl', 'lower_joint_strain', 1),
    ('Preacher Curl', 'Cable Curl', 'similar_pattern', 2),
    ('Cable Curl', 'Dumbbell Curl', 'equipment_alt', 1),
    ('Cable Curl', 'Band Curl', 'equipment_alt', 2),
    ('Kettlebell Curl', 'Dumbbell Curl', 'equipment_alt', 1),
    ('Band Curl', 'Dumbbell Curl', 'similar_pattern', 1),
    ('Skull Crusher', 'Triceps Pushdown', 'lower_joint_strain', 1),
    ('Skull Crusher', 'Dumbbell Skull Crusher', 'equipment_alt', 2),
    ('Dumbbell Skull Crusher', 'Triceps Pushdown', 'lower_joint_strain', 1),
    ('Dumbbell Skull Crusher', 'Dumbbell Kickback', 'equipment_alt', 2),
    ('Overhead Cable Triceps Extension', 'Triceps Pushdown', 'lower_joint_strain', 1),
    ('Dumbbell Overhead Triceps Extension', 'Dumbbell Kickback', 'lower_joint_strain', 1),
    ('Dumbbell Overhead Triceps Extension', 'Triceps Pushdown', 'equipment_alt', 2),
    ('Close-Grip Bench Press', 'Triceps Pushdown', 'lower_joint_strain', 1),
    ('Close-Grip Bench Press', 'Diamond Push-Up', 'equipment_alt', 2),
    ('Bench Dip', 'Triceps Pushdown', 'lower_joint_strain', 1),
    ('Bench Dip', 'Dumbbell Kickback', 'equipment_alt', 2),
    ('Diamond Push-Up', 'Bench Dip', 'similar_pattern', 1),
    ('Diamond Push-Up', 'Band Triceps Pushdown', 'lower_joint_strain', 2),
    ('Triceps Pushdown', 'Band Triceps Pushdown', 'equipment_alt', 1),
    ('Triceps Pushdown', 'Dumbbell Kickback', 'equipment_alt', 2),
    ('Dumbbell Kickback', 'Band Triceps Pushdown', 'similar_pattern', 1),
    ('Band Triceps Pushdown', 'Dumbbell Kickback', 'similar_pattern', 1)
) as v(primary_name, substitute_name, reason_tag, priority_rank)
join public.exercises p on p.name = v.primary_name and p.owner_id is null
join public.exercises s on s.name = v.substitute_name and s.owner_id is null
on conflict (primary_exercise_id, substitute_exercise_id) do update set
  reason_tag = excluded.reason_tag,
  priority_rank = excluded.priority_rank;

notify pgrst, 'reload schema';
