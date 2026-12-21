-- Tests for 2026-12-arms.sql (applied twice for idempotency).
\set ON_ERROR_STOP 1
\set QUIET 1

create or replace function pg_temp.check(ok boolean, msg text) returns void
language plpgsql as $$ begin
  if ok is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Pre-existing rows: an AI-created 'other' and a coach's private exercise.
insert into public.exercises (name, movement_pattern, muscle_group, modality, owner_id) values
  ('Hammer Curl', 'other', 'general', 'strength', null)
on conflict (name) do nothing;
insert into public.exercises (name, movement_pattern, muscle_group, modality, owner_id) values
  ('Cable Curl', 'other', 'general', 'strength', '00000000-0000-0000-0000-0000000000a1')
on conflict (name) do nothing;

\ir ../2026-12-arms.sql
\ir ../2026-12-arms.sql

select pg_temp.check(
  (select count(*) from public.exercises where movement_pattern = 'biceps' and owner_id is null) = 8,
  'biceps exercises (9 minus the private Cable Curl)');
select pg_temp.check(
  (select count(*) from public.exercises where movement_pattern = 'triceps') = 10,
  'triceps exercises');
select pg_temp.check(
  (select movement_pattern = 'biceps' and muscle_group = 'biceps' from public.exercises where name = 'Hammer Curl'),
  'unclassified shared row reclassified');
select pg_temp.check(
  (select movement_pattern = 'other' and owner_id is not null from public.exercises where name = 'Cable Curl'),
  'coach private exercise untouched');
select pg_temp.check(
  (select count(*) from public.substitutions su
     join public.exercises p on p.id = su.primary_exercise_id
    where p.movement_pattern in ('biceps', 'triceps')) = 29,
  'arm swaps inserted once (35 minus 6 involving the private Cable Curl)');
select pg_temp.check(
  (select s.name from public.substitutions su
     join public.exercises p on p.id = su.primary_exercise_id
     join public.exercises s on s.id = su.substitute_exercise_id
    where p.name = 'Skull Crusher' and su.priority_rank = 1) = 'Triceps Pushdown',
  'skull crusher swaps to pushdown first');
