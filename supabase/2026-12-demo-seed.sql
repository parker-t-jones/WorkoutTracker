-- 2026-12 demo seed: fills the public demo account with six weeks of
-- realistic training data, plus two demo-only teammates for the leaderboard.
-- Run in the Supabase SQL editor AFTER 2026-12-demo-mode.sql (which comes
-- after 2026-12-pain-detail.sql), once the demo
-- auth user exists (README → "Portfolio demo"). Safe to re-run: every run
-- deletes the demo accounts' data and rebuilds it with dates relative to
-- today, so re-run it (or schedule it, see the bottom) to keep the demo's
-- "this week" current. It only ever touches the demo account and the two
-- teammate accounts below, and refuses to run if the email you give it
-- belongs to an account that already has real data.
--
-- What the demo shows (week 6 = the current week, weeks 1–5 before it):
--   * an AI-trainer program, 4 days a week: Lower / Upper / Conditioning /
--     Full body, with warm-ups (machine cardio + drills) on every day
--   * every set logged with weight + RPE; loads progress week to week
--   * week 3: left-knee pain flagged on Back Squat sets 3–4 (+ a pain note);
--     week 4 swaps in Goblet Squat with the reason in the exercise notes;
--     week 5 brings Back Squat back lighter, week 6 builds up again
--   * athlete notes, steady cardio (Easy Run), interval cardio with splits
--     (Interval Row), one missed workout (week 2) so adherence is realistic
--   * a "Demo Crew" leaderboard group with two fake teammates
--
-- Change the email at the very bottom if your demo account uses another one
-- (it must match VITE_DEMO_EMAIL in Vercel).

-- Helpers live in their own schema, which the API can't see (PostgREST only
-- exposes public).
create schema if not exists demo_admin;
revoke all on schema demo_admin from public;
do $$ begin
  execute 'revoke all on schema demo_admin from anon, authenticated';
exception when undefined_object then null;
end $$;

-- Shared catalog exercise by name (seed.sql / cardio.sql / 2026-12-warmups.sql).
create or replace function demo_admin.ex_id(p_name text)
returns uuid
language plpgsql
stable
set search_path = public
as $$
declare
  v uuid;
begin
  select e.id into v from public.exercises e
   where e.owner_id is null and lower(e.name) = lower(p_name)
   limit 1;
  if v is null then
    raise exception 'Exercise "%" is missing — run seed.sql, cardio.sql and 2026-12-warmups.sql first', p_name;
  end if;
  return v;
end
$$;

create or replace function demo_admin.add_workout(
  p_user uuid, p_week integer, p_day integer, p_focus text, p_date date, p_status text
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_workout uuid;
begin
  insert into public.workouts (user_id, created_by, week_number, day_number, focus)
  values (p_user, p_user, p_week, p_day, p_focus)
  returning id into v_workout;
  insert into public.scheduled_workouts (workout_id, user_id, date, status)
  values (v_workout, p_user, p_date, p_status);
  return v_workout;
end
$$;

create or replace function demo_admin.add_strength(
  p_workout uuid, p_order integer, p_name text, p_sets integer, p_reps text,
  p_guidance text, p_notes text default ''
)
returns uuid
language sql
set search_path = public
as $$
  insert into public.workout_exercises
    (workout_id, exercise_id, sets, reps, weight_guidance, notes, sort_order)
  values
    (p_workout, demo_admin.ex_id(p_name), p_sets, p_reps, p_guidance, coalesce(p_notes, ''), p_order)
  returning id;
$$;

create or replace function demo_admin.add_cardio(
  p_workout uuid, p_order integer, p_name text, p_guidance text, p_notes text,
  p_duration integer, p_distance numeric, p_unit text,
  p_splits jsonb default null
)
returns uuid
language sql
set search_path = public
as $$
  insert into public.workout_exercises
    (workout_id, exercise_id, sets, reps, weight_guidance, notes, sort_order,
     target_duration_seconds, target_distance, distance_unit, is_interval, target_splits)
  values
    (p_workout, demo_admin.ex_id(p_name),
     case when p_splits is null then 1
          else (select count(*)::integer from jsonb_array_elements(p_splits) s
                 where coalesce(s ->> 'label', 'work') <> 'recovery') end,
     '—', p_guidance, coalesce(p_notes, ''), p_order,
     case when p_splits is null then p_duration end,
     case when p_splits is null then p_distance end,
     p_unit, p_splits is not null, p_splits)
  returning id;
$$;

-- Time of day for logs: 12:00 UTC (same calendar day from Hawaii to Japan).
create or replace function demo_admin.log_time(p_date date, p_minute integer)
returns timestamptz
language sql
immutable
as $$
  select (p_date::timestamp + time '12:00' + make_interval(mins => p_minute)) at time zone 'UTC';
$$;

-- One row per set. p_weight null = bodyweight. Sets >= p_pain_from_set get
-- the pain flag + note (what the app writes for "pain / discomfort").
create or replace function demo_admin.log_sets(
  p_user uuid, p_we uuid, p_date date, p_minute integer,
  p_reps integer[], p_weight numeric, p_basis text, p_rpe integer,
  p_pain_from_set integer default null, p_pain_note text default null
)
returns void
language sql
set search_path = public
as $$
  insert into public.logs
    (workout_exercise_id, user_id, set_number, actual_reps, actual_weight,
     weight_unit, load_basis, rpe, pain_flag, pain_note, completed_at)
  select p_we, p_user, i, p_reps[i], p_weight,
         case when p_weight is null then null else 'lb' end,
         p_basis, p_rpe,
         p_pain_from_set is not null and i >= p_pain_from_set,
         case when p_pain_from_set is not null and i >= p_pain_from_set then p_pain_note end,
         demo_admin.log_time(p_date, p_minute + (i - 1) * 3)
    from generate_subscripts(p_reps, 1) as i;
$$;

-- Same pace text the app stores: m:ss per distance unit.
create or replace function demo_admin.pace(p_seconds integer, p_distance numeric)
returns text
language sql
immutable
as $$
  select case when p_distance is null or p_distance <= 0 or p_seconds is null then null
              else (round(p_seconds / p_distance)::integer / 60)::text || ':' ||
                   lpad((round(p_seconds / p_distance)::integer % 60)::text, 2, '0') end;
$$;

create or replace function demo_admin.log_cardio(
  p_user uuid, p_we uuid, p_date date, p_minute integer,
  p_seconds integer, p_distance numeric, p_unit text, p_rpe integer
)
returns void
language sql
set search_path = public
as $$
  insert into public.logs
    (workout_exercise_id, user_id, set_number, actual_reps, actual_duration_seconds,
     actual_distance, distance_unit, rpe, completed_at)
  values
    (p_we, p_user, 1, 0, p_seconds, p_distance, p_unit, p_rpe,
     demo_admin.log_time(p_date, p_minute));
$$;

-- Interval session: one parent log + one log_splits row per work bout.
-- Work bouts are the odd split numbers (work / recovery alternate).
create or replace function demo_admin.log_intervals(
  p_user uuid, p_we uuid, p_date date, p_minute integer,
  p_distances numeric[], p_seconds integer, p_unit text, p_rpe integer
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_log uuid;
  i integer;
begin
  insert into public.logs
    (workout_exercise_id, user_id, set_number, actual_reps, distance_unit, rpe, completed_at)
  values (p_we, p_user, 1, 0, p_unit, p_rpe, demo_admin.log_time(p_date, p_minute))
  returning id into v_log;
  for i in 1 .. array_length(p_distances, 1) loop
    insert into public.log_splits
      (log_id, split_number, distance, distance_unit, duration_seconds, pace, created_at)
    values (v_log, 2 * i - 1, p_distances[i], p_unit, p_seconds,
            demo_admin.pace(p_seconds, p_distances[i]),
            demo_admin.log_time(p_date, p_minute + (i - 1) * 2));
  end loop;
end
$$;

create or replace function demo_admin.note(
  p_user uuid, p_we uuid, p_note text, p_is_pain boolean, p_at timestamptz
)
returns void
language sql
set search_path = public
as $$
  insert into public.exercise_notes (workout_exercise_id, user_id, note, is_pain, created_at, updated_at)
  values (p_we, p_user, p_note, p_is_pain, p_at, p_at);
$$;

-- Warm-up block: machine cardio + drills, logged when p_log.
create or replace function demo_admin.warmup(
  p_user uuid, p_workout uuid, p_date date, p_log boolean,
  p_cardio text, p_cardio_seconds integer, p_drills text[], p_drill_reps text[]
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_we uuid;
  i integer;
  v_order integer := 1;
begin
  v_we := demo_admin.add_cardio(p_workout, v_order, p_cardio, 'easy',
                                'Easy pace — just getting warm', p_cardio_seconds, null, null);
  if p_log then
    perform demo_admin.log_cardio(p_user, v_we, p_date, 0, p_cardio_seconds, null, null, null);
  end if;
  for i in 1 .. array_length(p_drills, 1) loop
    v_order := v_order + 1;
    v_we := demo_admin.add_strength(p_workout, v_order, p_drills[i], 1, p_drill_reps[i],
                                    case when p_drills[i] = 'Band Pass-Throughs' then 'light band' else 'bodyweight' end);
    if p_log then
      perform demo_admin.log_sets(p_user, v_we, p_date, 5 + i,
                                  array[substring(p_drill_reps[i] from '\d+')::integer], null, null, null);
    end if;
  end loop;
  return v_order;
end
$$;

-- The demo athlete's six weeks.
create or replace function demo_admin.seed_athlete(p_user uuid, p_today date)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_this_monday date := p_today - (extract(isodow from p_today)::integer - 1);
  w integer;
  mon date;
  d date;
  done boolean;
  wk uuid;
  we uuid;
  n integer;
  -- Loads per week (index = week 1..6), lb. Dumbbells are per hand.
  squat    numeric[] := array[185, 190, 195, null, 185, 200];
  squat_rpe integer[] := array[7, 7, 8, null, 6, 7];
  rdl      numeric[] := array[155, 165, 175, 175, 185, 185];
  bss      numeric[] := array[30, 35, 35, 30, 35, 40];
  bench    numeric[] := array[155, 160, 165, 165, 170, 175];
  bench_rpe integer[] := array[7, 8, 8, 7, 8, 8];
  dbrow    numeric[] := array[50, 55, 55, 60, 60, 65];
  ohp      numeric[] := array[95, 95, 100, 100, 105, 105];
  pulldown numeric[] := array[120, 125, 130, 130, 135, 140];
  thrust   numeric[] := array[185, 195, 205, 205, 215, 225];
  incline  numeric[] := array[40, 45, 45, 50, 50, 55];
  chin     integer[] := array[6, 6, 7, 7, 8, 8];
  pallof   numeric[] := array[20, 20, 25, 25, 25, 30];
  row_km   numeric[] := array[0.27, 0.275, 0.28, 0.28, 0.285, 0.29];
  run_sec  integer[] := array[1590, 1575, 1620, 1560, 1545, 1530];
  run_mi   numeric[] := array[2.5, 2.55, 2.5, 2.6, 2.6, 2.65];
  squat_notes text[] := array[
    'Start conservative — leave 2–3 reps in the tank on every set.',
    '+5 lb: all four sets were RPE 7 last week.',
    '+5 lb. Keep the same depth and tempo.',
    null,
    'Back Squat returns at 185 lb (5% under week 3) after a pain-free goblet week. Stop the set if the knee aches.',
    '+15 lb: pain-free at RPE 6 last week, so we''re building back up.'];
  bench_notes text[] := array[
    'Pause each rep briefly on the chest.',
    '+5 lb after an RPE 7 week.',
    '+5 lb.',
    'Held at 165 lb — last week hit RPE 8 on every set.',
    '+5 lb: you noted the last set moved fast.',
    '+5 lb — new top set.'];
begin
  for w in 1 .. 6 loop
    mon := v_this_monday - (6 - w) * 7;

    -- ── Day 1 (Mon): Lower ──────────────────────────────────────────────
    d := mon;
    done := d < p_today;
    wk := demo_admin.add_workout(p_user, w, 1, 'Lower — squat + hinge', d,
                                 case when done then 'completed' else 'pending' end);
    n := demo_admin.warmup(p_user, wk, d, done, 'Rower Warm-up', 300,
                           array['Leg Swings', 'Hip Openers', 'Ankle Rocks'],
                           array['10/side', '8/side', '10/side']);
    if w = 4 then
      we := demo_admin.add_strength(wk, n + 1, 'Goblet Squat', 3, '8', 'moderate, RPE 6–7, pain-free range',
        'Swapped in for Back Squat: you flagged left-knee pain on sets 3–4 last week. Goblet squats keep the torso upright so you control depth — stay in a pain-free range.');
      if done then
        perform demo_admin.log_sets(p_user, we, d, 15, array[8, 8, 8], 70, 'total', 6);
        perform demo_admin.note(p_user, we, 'Knee felt totally fine — no pain at all. Could go heavier next time.', false,
                                demo_admin.log_time(d, 25));
      end if;
    else
      we := demo_admin.add_strength(wk, n + 1, 'Back Squat', 4, '5', 'heavy, RPE 7–8', squat_notes[w]);
      if done then
        perform demo_admin.log_sets(p_user, we, d, 15, array[5, 5, 5, 5], squat[w], 'barbell', squat_rpe[w],
          case when w = 3 then 3 end,
          case when w = 3 then 'Left knee — sharp at the bottom' end);
        if w = 3 then
          perform demo_admin.note(p_user, we,
            'Left knee got sharp at the bottom of sets 3–4. Cut depth to just above parallel to finish.', true,
            demo_admin.log_time(d, 30));
          -- Severity + area (2026-12-pain-detail.sql): moderate, knee.
          update public.exercise_notes
             set pain_severity = 2, pain_areas = array['knee']
           where workout_exercise_id = we and user_id = p_user;
        end if;
      end if;
    end if;
    we := demo_admin.add_strength(wk, n + 2, 'Romanian Deadlift', 3, '8', 'moderate, RPE 7',
            case when w = 1 then 'Soft knees, push the hips back; stop when the hamstrings stretch.' else '' end);
    if done then
      perform demo_admin.log_sets(p_user, we, d, 30, array[8, 8, 8], rdl[w], 'barbell', case when w % 2 = 0 then 8 else 7 end);
    end if;
    we := demo_admin.add_strength(wk, n + 3, 'Bulgarian Split Squat', 3, '8', 'moderate, RPE 7',
            case when w = 4 then 'Held at 30 lb while the knee settles — shorten the range if needed.' else '' end);
    if done then
      perform demo_admin.log_sets(p_user, we, d, 42, array[8, 8, 8], bss[w], 'per_dumbbell', 7);
    end if;
    we := demo_admin.add_strength(wk, n + 4, 'Dead Bug', 3, '10', 'bodyweight');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 54, array[10, 10, 10], null, 'bodyweight', null);
    end if;

    -- ── Day 2 (Tue): Upper ──────────────────────────────────────────────
    d := mon + 1;
    done := d < p_today;
    wk := demo_admin.add_workout(p_user, w, 2, 'Upper — press + pull', d,
                                 case when done then 'completed' else 'pending' end);
    n := demo_admin.warmup(p_user, wk, d, done, 'Bike Warm-up', 240,
                           array['Arm Circles', 'Band Pass-Throughs', 'Open Book Rotation'],
                           array['10 each way', '10', '8/side']);
    we := demo_admin.add_strength(wk, n + 1, 'Barbell Bench Press', 4, '5', 'heavy, RPE 7–8', bench_notes[w]);
    if done then
      perform demo_admin.log_sets(p_user, we, d, 15,
        case when w = 6 then array[5, 5, 5, 4] else array[5, 5, 5, 5] end, bench[w], 'barbell', bench_rpe[w]);
      if w = 4 then
        perform demo_admin.note(p_user, we, 'Last set flew — probably had 2 more reps in me.', false,
                                demo_admin.log_time(d, 28));
      end if;
    end if;
    we := demo_admin.add_strength(wk, n + 2, 'Dumbbell Row', 3, '10', 'moderate, RPE 7', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 30, array[10, 10, 10], dbrow[w], 'per_dumbbell', 7);
    end if;
    we := demo_admin.add_strength(wk, n + 3, 'Overhead Press', 3, '6', 'moderate, RPE 7–8', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 42, array[6, 6, 6], ohp[w], 'barbell', case when w % 2 = 0 then 8 else 7 end);
    end if;
    we := demo_admin.add_strength(wk, n + 4, 'Lat Pulldown', 3, '10', 'moderate, RPE 7', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 54, array[10, 10, 10], pulldown[w], 'total', 7);
    end if;

    -- ── Day 3 (Thu): Conditioning ───────────────────────────────────────
    d := mon + 3;
    done := d < p_today;
    wk := demo_admin.add_workout(p_user, w, 3, 'Conditioning — row intervals + core', d,
                                 case when done then 'completed' else 'pending' end);
    n := demo_admin.warmup(p_user, wk, d, done, 'Rower Warm-up', 300,
                           array['Cat-Cow', 'World''s Greatest Stretch'],
                           array['8', '5/side']);
    we := demo_admin.add_cardio(wk, n + 1, 'Interval Row', 'hard',
            case when w = 1 then '6 × 1 min hard / 1 min easy. Aim to hold the same distance on every hard minute.'
                 else 'Hold your pace from last week on every hard minute.' end,
            null, null, 'km',
            (select jsonb_agg(
                      case when i % 2 = 1
                           then jsonb_build_object('split_number', i, 'label', 'work', 'duration_seconds', 60,
                                                   'target_pace', '3:35', 'unit', 'km')
                           else jsonb_build_object('split_number', i, 'label', 'recovery', 'duration_seconds', 60,
                                                   'unit', 'km') end
                      order by i)
               from generate_series(1, 12) i));
    if done then
      perform demo_admin.log_intervals(p_user, we, d, 12,
        array[row_km[w], row_km[w], row_km[w] + 0.005, row_km[w], row_km[w] - 0.005, row_km[w] + 0.005],
        60, 'km', 9);
      if w = 6 then
        perform demo_admin.note(p_user, we, 'Held every hard minute — best row session yet.', false,
                                demo_admin.log_time(d, 30));
      end if;
    end if;
    we := demo_admin.add_strength(wk, n + 2, 'Pallof Press', 3, '10/side', 'light, controlled', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 40, array[10, 10, 10], pallof[w], 'total', 6);
    end if;

    -- ── Day 4 (Sat): Full body + easy run ───────────────────────────────
    -- Week 2's Saturday was missed (shows as missed; adherence < 100%).
    d := mon + 5;
    done := d < p_today and w <> 2;
    wk := demo_admin.add_workout(p_user, w, 4, 'Full body + easy run', d,
                                 case when done then 'completed' else 'pending' end);
    n := demo_admin.warmup(p_user, wk, d, done, 'Treadmill Warm-up', 300,
                           array['Hip Openers', 'Arm Circles'],
                           array['8/side', '10 each way']);
    we := demo_admin.add_strength(wk, n + 1, 'Hip Thrust', 3, '8', 'moderate, RPE 7–8', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 12, array[8, 8, 8], thrust[w], 'barbell', 8);
    end if;
    we := demo_admin.add_strength(wk, n + 2, 'Incline Dumbbell Press', 3, '10', 'moderate, RPE 7', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 24, array[10, 10, 9], incline[w], 'per_dumbbell', 8);
    end if;
    we := demo_admin.add_strength(wk, n + 3, 'Chin-Up', 3, '6-8', 'bodyweight, RPE 8', '');
    if done then
      perform demo_admin.log_sets(p_user, we, d, 36, array[chin[w], chin[w], chin[w] - 1], null, 'bodyweight', 8);
    end if;
    we := demo_admin.add_cardio(wk, n + 4, 'Easy Run', 'easy, conversational',
            case when w = 1 then 'Nose-breathing pace. If you can''t talk in full sentences, slow down.' else '' end,
            1500, null, 'mi');
    if done then
      perform demo_admin.log_cardio(p_user, we, d, 50, run_sec[w], run_mi[w], 'mi', 5);
      if w = 3 then
        perform demo_admin.note(p_user, we, 'Hot and humid — kept it conversational and walked one hill.', false,
                                demo_admin.log_time(d, 80));
      end if;
    end if;
  end loop;
end
$$;

-- A teammate: 3 short sessions a week (Mon / Wed / Fri). A session is
-- skipped when (week + day) % p_skip_every = 0 (0 = never skips).
create or replace function demo_admin.seed_teammate(
  p_user uuid, p_today date, p_skip_every integer, p_base numeric
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_this_monday date := p_today - (extract(isodow from p_today)::integer - 1);
  w integer;
  k integer;
  d date;
  done boolean;
  wk uuid;
  we uuid;
begin
  for w in 1 .. 6 loop
    for k in 1 .. 3 loop
      d := v_this_monday - (6 - w) * 7 + (k - 1) * 2;
      done := d < p_today and not (p_skip_every > 0 and (w + k) % p_skip_every = 0);
      wk := demo_admin.add_workout(p_user, w, k, 'Full body', d,
                                   case when done then 'completed' else 'pending' end);
      we := demo_admin.add_strength(wk, 1, 'Goblet Squat', 3, '10', 'moderate, RPE 7');
      if done then
        perform demo_admin.log_sets(p_user, we, d, 0, array[10, 10, 10], p_base + 5 * w, 'total', 7);
      end if;
      we := demo_admin.add_strength(wk, 2, 'Push-Up', 3, '12', 'bodyweight');
      if done then
        perform demo_admin.log_sets(p_user, we, d, 10, array[12, 12, 10], null, 'bodyweight', 8);
      end if;
      we := demo_admin.add_strength(wk, 3, 'Dumbbell Row', 3, '10', 'moderate, RPE 7');
      if done and (w + k) % 5 <> 0 then
        perform demo_admin.log_sets(p_user, we, d, 20, array[10, 10, 10], p_base / 2 + 5 * (w / 2), 'per_dumbbell', 7);
      end if;
    end loop;
  end loop;
end
$$;

-- Entry point. Run as postgres (SQL editor or pg_cron), never from the API.
create or replace function demo_admin.reset_demo_data(p_email text, p_today date default current_date)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_demo uuid;
  v_maya constant uuid := 'd3e00000-0000-4000-8000-00000000000a';
  v_jordan constant uuid := 'd3e00000-0000-4000-8000-00000000000b';
  v_ids uuid[];
  v_group uuid;
  v_col text;
  v_logs integer;
  v_weeks integer;
begin
  select au.id into v_demo from auth.users au
   where lower(au.email) = lower(btrim(p_email))
   limit 1;
  if v_demo is null then
    raise exception 'No auth user with email % — create it first (Authentication → Users → Add user, auto-confirm)', p_email;
  end if;
  if v_demo in (v_maya, v_jordan) then
    raise exception 'That is a teammate account, not the demo account';
  end if;

  -- Never turn an account with real data into the demo.
  if exists (select 1 from public.users u where u.id = v_demo and not u.is_demo)
     and (exists (select 1 from public.workouts w where w.user_id = v_demo)
          or exists (select 1 from public.logs l where l.user_id = v_demo)
          or exists (select 1 from public.leaderboard_group_members m where m.user_id = v_demo)
          or exists (select 1 from public.coach_athletes ca
                      where ca.coach_id = v_demo or ca.athlete_id = v_demo)) then
    raise exception 'Refusing: % already has real data (workouts, logs, groups or coach links). Use a fresh account for the demo.', p_email;
  end if;

  v_ids := array[v_demo, v_maya, v_jordan];

  -- Teammate auth rows: no password, so nobody can sign in as them.
  insert into auth.users (id, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at)
  values
    (v_maya, 'demo-teammate-maya@example.invalid', '', now(),
     '{"provider":"email","providers":["email"]}', '{"demo_teammate":true}', now()),
    (v_jordan, 'demo-teammate-jordan@example.invalid', '', now(),
     '{"provider":"email","providers":["email"]}', '{"demo_teammate":true}', now())
  on conflict (id) do nothing;
  -- Columns GoTrue reads as non-null strings / expects set (only those that
  -- exist in this auth schema version).
  for v_col in
    select c.column_name from information_schema.columns c
     where c.table_schema = 'auth' and c.table_name = 'users'
       and c.column_name in ('confirmation_token', 'recovery_token', 'email_change_token_new',
                             'email_change', 'email_change_token_current', 'phone_change',
                             'phone_change_token', 'reauthentication_token')
  loop
    execute format('update auth.users set %I = '''' where id in ($1, $2) and %I is null', v_col, v_col)
      using v_maya, v_jordan;
  end loop;
  if exists (select 1 from information_schema.columns c
              where c.table_schema = 'auth' and c.table_name = 'users' and c.column_name = 'aud') then
    execute 'update auth.users set aud = coalesce(aud, ''authenticated''), role = coalesce(role, ''authenticated''),
                    instance_id = coalesce(instance_id, ''00000000-0000-0000-0000-000000000000'')
              where id in ($1, $2)' using v_maya, v_jordan;
  end if;

  -- Wipe the demo accounts' data (groups only when every member is demo).
  delete from public.leaderboard_groups g
   where (g.created_by = any(v_ids)
          or exists (select 1 from public.leaderboard_group_members m
                      where m.group_id = g.id and m.user_id = any(v_ids)))
     and not exists (select 1 from public.leaderboard_group_members m
                      where m.group_id = g.id and m.user_id <> all(v_ids));
  delete from public.coach_athletes where coach_id = any(v_ids) or athlete_id = any(v_ids);
  delete from public.workouts where user_id = any(v_ids);   -- cascades to schedule, exercises, logs, notes
  delete from public.logs where user_id = any(v_ids);
  delete from public.exercise_notes where user_id = any(v_ids);
  delete from public.ai_generation_log where user_id = any(v_ids);
  delete from public.coach_invite_log where coach_id = any(v_ids);
  delete from public.workout_templates where coach_id = any(v_ids);

  -- Profiles (is_demo can only be set here / in the SQL editor).
  insert into public.users (id, name, goal, experience_level, days_per_week, equipment_access,
                            limitations, age, bodyweight, bodyweight_unit, session_length,
                            additional_notes, training_mode, is_coach, is_demo)
  values
    (v_demo, 'Alex (demo)', 'strength', 'intermediate', 4, 'commercial gym',
     'Occasional left knee soreness', 29, 176, 'lb', '60 min',
     'Wants a stronger squat and better conditioning for weekend runs.', 'ai', false, true),
    (v_maya, 'Maya (demo)', 'general fitness', 'beginner', 3, 'commercial gym',
     null, 34, 140, 'lb', '45 min', null, 'ai', false, true),
    (v_jordan, 'Jordan (demo)', 'hypertrophy', 'intermediate', 3, 'commercial gym',
     null, 26, 190, 'lb', '45 min', null, 'ai', false, true)
  on conflict (id) do update set
    name = excluded.name, goal = excluded.goal, experience_level = excluded.experience_level,
    days_per_week = excluded.days_per_week, equipment_access = excluded.equipment_access,
    limitations = excluded.limitations, age = excluded.age, bodyweight = excluded.bodyweight,
    bodyweight_unit = excluded.bodyweight_unit, session_length = excluded.session_length,
    additional_notes = excluded.additional_notes, training_mode = excluded.training_mode,
    is_coach = false, is_demo = true;

  perform demo_admin.seed_athlete(v_demo, p_today);
  perform demo_admin.seed_teammate(v_maya, p_today, 0, 25);
  perform demo_admin.seed_teammate(v_jordan, p_today, 4, 40);

  insert into public.leaderboard_groups (name, join_code, created_by)
  values ('Demo Crew', public.generate_leaderboard_join_code(), v_demo)
  returning id into v_group;
  insert into public.leaderboard_group_members (group_id, user_id, joined_at)
  select v_group, u, now() - interval '6 weeks' from unnest(v_ids) as u;

  select count(*) into v_logs from public.logs where user_id = v_demo;
  select count(distinct w.week_number) into v_weeks from public.workouts w where w.user_id = v_demo;
  return format('Demo data reset for %s: %s weeks, %s logged sets, group "Demo Crew" with 2 teammates.',
                p_email, v_weeks, v_logs);
end
$$;

revoke all on all functions in schema demo_admin from public;
do $$ begin
  execute 'revoke all on all functions in schema demo_admin from anon, authenticated';
exception when undefined_object then null;
end $$;

-- ▼ Your demo account's email (must match VITE_DEMO_EMAIL). ▼
select demo_admin.reset_demo_data('demo@cuebookapp.com');

-- Optional: keep "this week" current automatically. Enable the pg_cron
-- extension (Dashboard → Database → Extensions), then run once:
--   select cron.schedule('reset-demo-data', '17 4 * * 1',
--     $cron$select demo_admin.reset_demo_data('demo@cuebookapp.com')$cron$);
-- (every Monday 04:17 UTC). Without it, re-run this file now and then.
