-- 2026-12 pain detail: how bad and where, on an athlete's pain note.
-- Run in the Supabase SQL editor AFTER 2026-12-warmups.sql. Safe to re-run.
--
-- exercise_notes.pain_severity  1 mild · 2 moderate · 3 sharp (null = not
--                               given; adaptation treats it as moderate)
-- exercise_notes.pain_areas     joint / muscle keys from the "Where?" picker.
--                               Keep the list in step with src/lib/painAreas.js
--                               and Area in generate-program/sessionRules.ts.
--
-- Existing row-level security on exercise_notes already covers the new
-- columns (owner writes; the athlete's active coach reads).

alter table public.exercise_notes
  add column if not exists pain_severity smallint,
  add column if not exists pain_areas text[] not null default '{}'::text[];

alter table public.exercise_notes drop constraint if exists exercise_notes_pain_severity_range;
alter table public.exercise_notes
  add constraint exercise_notes_pain_severity_range
  check (pain_severity is null or pain_severity between 1 and 3);

alter table public.exercise_notes drop constraint if exists exercise_notes_pain_areas_known;
alter table public.exercise_notes
  add constraint exercise_notes_pain_areas_known
  check (
    pain_areas <@ array[
      'knee','ankle','hip','back','shoulder','elbow','wrist','neck',
      'chest','lats','hamstring','quad','calf','glute','groin','biceps','triceps','abs'
    ]::text[]
    and cardinality(pain_areas) <= 6
  );

notify pgrst, 'reload schema';
