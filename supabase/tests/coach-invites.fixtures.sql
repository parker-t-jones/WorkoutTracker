-- Data that exists BEFORE 2026-12-coach-invites.sql runs (backfill test).
-- Applied as postgres by scripts/test-sql.sh.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'coach@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'ai@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'active@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b3', 'pending@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b4', 'ai-pending@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b5', 'nothing@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b6', 'ex-athlete@example.com', now());

insert into public.users (id, name) values
  ('00000000-0000-0000-0000-0000000000a1', 'Coach Casey'),
  ('00000000-0000-0000-0000-0000000000b1', 'AI'),
  ('00000000-0000-0000-0000-0000000000b2', 'Active'),
  ('00000000-0000-0000-0000-0000000000b3', 'Pending'),
  ('00000000-0000-0000-0000-0000000000b4', 'AiPending'),
  ('00000000-0000-0000-0000-0000000000b5', 'Nothing'),
  ('00000000-0000-0000-0000-0000000000b6', 'ExAthlete');
update public.users set is_coach = true where id = '00000000-0000-0000-0000-0000000000a1';

-- Self-built workouts (created_by defaults to user_id for the SQL editor).
insert into public.workouts (user_id, week_number, day_number, focus) values
  ('00000000-0000-0000-0000-0000000000b1', 1, 1, 'Full body'),
  ('00000000-0000-0000-0000-0000000000b2', 1, 1, 'Full body'),
  ('00000000-0000-0000-0000-0000000000b4', 1, 1, 'Full body');
-- Coach-built workout only (link since revoked).
insert into public.workouts (user_id, created_by, week_number, day_number, focus) values
  ('00000000-0000-0000-0000-0000000000b6', '00000000-0000-0000-0000-0000000000a1', 1, 1, 'Coach day');

insert into public.coach_athletes (coach_id, athlete_id, status) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2', 'active'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b3', 'pending'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b4', 'pending'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b6', 'revoked');
