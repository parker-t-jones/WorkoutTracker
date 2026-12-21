# Workout Tracker

Personal gym-tracking app (see `PLAN.md`).

## Setup

```bash
npm install
cp .env.example .env   # fill VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm run dev
```

Use the project URL only (e.g. `https://xxxx.supabase.co`) — no `/rest/v1` suffix.

### Supabase schema

All SQL is applied by hand in the Supabase **SQL editor**. Run in this order
(every file is safe to re-run):

| # | File | What it does |
|---|------|--------------|
| 1 | `supabase/schema.sql` | Base tables (fresh DB already includes cardio + onboarding columns) |
| 2 | `supabase/seed.sql` | ~38 strength exercises (+ equipment / contraindication tags) |
| 3 | `supabase/seed-substitutions.sql` | Ranked `substitutions` catalog (**deletes and re-seeds** all rows, including ones approved in the app) |
| 4 | `supabase/logs-rpe-pain.sql` | *Older DBs only:* RPE / pain columns on `logs` |
| 5 | `supabase/exercises-substitutions.sql` | *Older DBs only:* exercise metadata columns + `substitutions` table |
| 6 | `supabase/proposed-substitutions.sql` | *Older DBs only:* AI proposal review queue |
| 7 | `supabase/onboarding-fields.sql` | *Older DBs only:* age / bodyweight / session length / notes on `users` |
| 8 | `supabase/cardio.sql` | Cardio columns, `log_splits`, cardio exercise library + cardio substitutions |
| 9 | `supabase/auth.sql` | Auth FK + RLS on all tables (see **Auth** below — run after signing up) |
| 10 | `supabase/leaderboard.sql` | `family_leaderboard` RPC |
| 11 | `supabase/coach_mode.sql` | Coach/athlete links, coach RLS, custom exercises, templates |
| 12 | `supabase/2026-11-hardening.sql` | Security hardening (coach invite RPCs, `is_coach` guard, admin-only catalog writes, leaderboard groups + streak fix, `ensure_shared_exercise`, `logs.weight_unit`, coach demo media table + `exercise-media` storage bucket) |
| 13 | `supabase/2026-11-notes-and-editing.sql` | Athlete notes per exercise (`exercise_notes`, readable by an active coach; `is_pain` feeds adaptation like `logs.pain_flag`) `logs.load_basis` (dumbbell sets store the weight of one dumbbell), and athlete workout editing (`workouts.created_by`, `workout_exercises.sort_order` / `athlete_edits`, a trigger that stops athletes changing coach-built workouts or deleting/swapping logged exercises) |
| 14 | `supabase/2026-11-account-deletion.sql` | Account deletion: every FK to a user gets the right `ON DELETE` (cascade personal data; `SET NULL` for `exercises.owner_id`, `workouts.created_by`, `leaderboard_groups.created_by`) plus cleanup of unused custom exercises and empty leaderboard groups — see **Account deletion & App Store** |
| 15 | `supabase/2026-12-coach-invites.sql` | Coach email invites + training mode: `users.training_mode` (`ai` / `coached`, back-filled), `choose_training_mode` RPC + guard trigger, accepting a coach sets `coached`, `ai_generation_log` + `claim_ai_generation` (AI daily cap, checked by `generate-program`), `coach_invite_log` + service-role-only invite helpers used by the `invite-athlete` Edge Function — see **Coach email invites & training mode** |
| 16 | `supabase/2026-12-warmups.sql` | Warm-up library (dynamic drills `warmup_mobility`, machine cardio `cardio_warmup`) for AI workouts, and `week_score_for` no longer counts warm-up rows on the leaderboard — see **Warm-ups** |
| 17 | `supabase/2026-12-pain-detail.sql` | `exercise_notes.pain_severity` (1 mild · 2 moderate · 3 sharp) and `pain_areas` (joint / muscle keys) for pain notes — see **Pain handling** |
| 18 | `supabase/2026-12-demo-mode.sql` | Read-only public demo: `users.is_demo`, a write block on every table (incl. inside RPCs), restrictive storage policies, demo/real isolation for leaderboard groups and coach links, `family_leaderboard` demo filter, and an `auth.users` guard so the Auth API can't change the demo's password/email — see **Portfolio demo** |
| 19 | `supabase/2026-12-demo-seed.sql` | *Only after creating the demo auth user:* rebuilds the demo account's six weeks of data + two demo teammates (re-run to refresh dates) — see **Portfolio demo** |
| 20 | `supabase/2026-12-arms.sql` | Arm library: 9 biceps + 10 triceps exercises (`movement_pattern` `biceps` / `triceps`, elbow/wrist/shoulder tags) and vetted swaps between them. Re-run after `seed-substitutions.sql`, which clears all swaps |

**Always run `2026-11-hardening.sql`, then `2026-11-notes-and-editing.sql`,
then `2026-11-account-deletion.sql`, then `2026-12-coach-invites.sql`, then `2026-12-warmups.sql`, then `2026-12-pain-detail.sql`, then `2026-12-demo-mode.sql` last** (and `2026-12-demo-seed.sql` after it). Re-run `2026-12-demo-mode.sql` whenever a new table is added (it attaches the demo write block to every table that exists). If you ran an earlier copy of
`2026-11-notes-and-editing.sql`, re-run it (it now lets a deleted coach's
`workouts.created_by` become NULL). If you ever re-run an older file (especially `auth.sql`,
`coach_mode.sql`, `exercises-substitutions.sql`, `proposed-substitutions.sql`
or `leaderboard.sql`), re-run `2026-11-hardening.sql` and every file after it afterwards — the older
files recreate looser policies and the old (unscoped) leaderboard function.
Until `2026-11-notes-and-editing.sql` is run the app still works: notes can
only be saved as pain notes on already-logged sets (the old "felt off"), and
sets are saved without `load_basis`. AI-trainer athletes can still edit
workouts, but without reordering, without the "athlete edited this" context
for next week, and without the server-side coach-workout guard (the app
already hides editing from coached athletes). Redeploy `generate-program`
after pulling so the model is told what athlete notes and edits are.

The first run of `2026-11-hardening.sql` creates a **Family** leaderboard
group containing every existing user, so the leaderboard looks the same as
before. New users only see themselves until they join a group with a join
code (Leaderboard tab → *Your groups*).

### Granting coach and admin

Neither can be self-granted from the app; run these in the SQL editor.

Make someone a **coach** (a trigger blocks `is_coach` changes from the API):

```sql
update public.users set is_coach = true where id = '<user uuid>';
-- look up the uuid by email:
-- select id from auth.users where email = 'someone@example.com';
```

Make someone an **admin** (may approve/reject substitution proposals and
write the shared `substitutions` catalog):

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'
where email = 'you@example.com';
```

Then **sign out and back in** — the role is read from the session JWT.

### Verify isolation

Run in the SQL editor with two real test accounts A and B (both signed up and
onboarded). Each block impersonates a user and rolls back, so nothing changes.

```sql
-- As user A
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"<A uuid>","role":"authenticated"}', true);

-- 1. No rows belonging to anyone else (all should be 0)
select
  (select count(*) from workouts           where user_id <> '<A uuid>') as workouts,
  (select count(*) from scheduled_workouts where user_id <> '<A uuid>') as scheduled,
  (select count(*) from logs               where user_id <> '<A uuid>') as logs,
  (select count(*) from users              where id      <> '<A uuid>') as users;

-- 2. Cannot self-grant coach (should return false)
update users set is_coach = true where id = '<A uuid>';
select is_coach from users where id = '<A uuid>';

-- 3. Cannot write the shared catalog unless admin (should ERROR with RLS violation)
insert into substitutions (primary_exercise_id, substitute_exercise_id, reason_tag, priority_rank)
select a.id, b.id, 'test', 99 from exercises a, exercises b where a.id <> b.id limit 1;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"<A uuid>","role":"authenticated"}', true);
-- 4. Cannot touch coach links directly (should be "UPDATE 0")
update coach_athletes set status = 'active';
-- 5. Leaderboard shows only A + people sharing a group with A
select user_id, name from family_leaderboard();
rollback;

-- 6. Anonymous key sees nothing (should be 0)
begin;
set local role anon;
select count(*) from workouts;
rollback;
```

Repeat with B's uuid. For coach access: make A a coach, `select
invite_athlete_by_email('<B email>')` as A, `select
respond_to_coach_invite('<id>', true)` as B, confirm A now sees B's workouts;
then `select end_coach_relationship('<id>')` and confirm A sees 0 of B's rows
again. Also confirm the edge function returns **401** when called with only
the anon key:

```bash
curl -i -X POST "https://<ref>.supabase.co/functions/v1/generate-program" \
  -H "Authorization: Bearer <anon key>" -H "Content-Type: application/json" -d '{}'
```

### Coach mode & exercise demos

Coaches can upload photos/videos (or paste YouTube/Vimeo/other links) that
show athletes how to do an exercise — TrueCoach-style. Everything below needs
`supabase/2026-11-hardening.sql` (section 9 creates the `exercise_media` table
and the private `exercise-media` storage bucket + its policies).

**Make a coach.** See *Granting coach and admin* above (`update public.users
set is_coach = true …`), then have them reload the app. Coaches get a
**Training / Coaching** switch at the top; they open in Coaching mode unless
they picked *Sign in as an Athlete* (a coach who doesn't train with the app
never sees onboarding). Picking *Sign in as a Coach* on an account without
`is_coach` shows "This account isn't set up as a coach yet".

**Invite flow.** (Needs `2026-12-coach-invites.sql` and the
`invite-athlete` function — see *Coach email invites & training mode*.)
1. Coaching → **Athletes** → *Invite an athlete* → their email. No account
   needed: someone new gets a "Coach X invited you to Workout Tracker" email.
2. They tap the link → **Set your password** → "Coach X invited you" →
   **Accept** (or Decline). An athlete who already has an account sees the
   same screen when they open the app (AI-trainer users: Account → *Coach*).
4. Coach taps the athlete → their calendar. Tap an empty day to **assign a
   workout** (WorkoutBuilder: shared library or the coach's own custom
   exercises, strength or cardio/intervals), or a workout to see the
   prescription, what the athlete logged (sets, RPE, the athlete's notes —
   pain notes highlighted), a **Demo media** manager per exercise, and
   **Edit workout**. Coach-built workouts record the coach in
   `workouts.created_by`, so the athlete can log them but not edit them.
   Re-saving a workout with no logged sets replaces it (new rows); once sets
   are logged, existing exercises stay (targets can change, new ones can be
   added). Coached athletes never see AI onboarding or "generate next week",
   and `generate-program` refuses them server-side.
5. Either side can end it (coach: *End* on the athlete; athlete: *End
   coaching*). Access to workouts, logs **and** demo media stops immediately.
   A coach can re-invite an ended athlete; they must accept again.

**Demo scope.** When adding media the coach picks:
- *Just this workout* — attached to that one prescribed exercise
  (`workout_exercise_id`); only that athlete sees it.
- *Use for every athlete when I assign this exercise* — the coach's default
  demo for the exercise (`exercise_id`); shown wherever any of their
  **active** athletes has that exercise. Workout-specific items show first.

Athletes see a **Watch demo** chip on the workout screen and a collapsible
**How to do it** section on the strength logging screen. Media loads lazily
per workout; if the migration hasn't been run, the app simply shows no media.

**Limits (Supabase free plan).** 1 GB total file storage and **50 MB per
file** (the bucket enforces 50 MB and image/jpeg, png, webp, gif, heic +
video/mp4, quicktime, webm). A minute of phone video is often 50–150 MB, so
for anything longer than a short clip upload it to YouTube (unlisted), Vimeo
or Google Drive and use **Add link** — YouTube/Vimeo play inside the app
(youtube-nocookie / player.vimeo embeds); other links open in a new tab.
HEIC photos and HEVC `.mov` videos only display in Safari; the viewer shows
an "Open" fallback elsewhere. Files are private: the app uses signed URLs
that expire after an hour.

Deleting a demo in the app also deletes its file, and so does deleting an
account in the app (see *Account deletion & App Store*). Files whose row was
removed by any other cascade (workout/exercise deleted) are not auto-deleted —
clean them up occasionally in Dashboard → Storage → `exercise-media`
(folder name = coach's user id).

**Verify media isolation** (SQL editor, same impersonation pattern as
*Verify isolation*; use coach A, coach B, athlete C of A, unrelated athlete
D, and an athlete E whose link with A was ended):

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"<uuid>","role":"authenticated"}', true);
select coach_id, exercise_id, workout_exercise_id, kind from exercise_media;
select name from storage.objects where bucket_id = 'exercise-media';
rollback;
```

- [ ] Coach A sees only rows with `coach_id = A`; coach B sees none of A's.
- [ ] Athlete C sees A's exercise-level rows + A's rows on C's own workouts,
      and only objects under `A/…`.
- [ ] Athletes D and E (and anyone with a *pending* invite from A) see 0 of
      A's rows and 0 objects under `A/…`.
- [ ] As A, `insert into exercise_media (coach_id, workout_exercise_id, kind,
      external_url) values ('<A>', '<a workout_exercise of D or E>', 'link',
      'https://x.com')` fails with a row-level security error.
- [ ] As C (not a coach), inserting into `exercise_media` or uploading to
      `exercise-media` fails.
- [ ] `set local role anon; select count(*) from exercise_media;` → permission
      denied; `storage.objects` → 0 rows.
- [ ] In the app: end the relationship as C, reopen the workout → demos gone;
      a previously copied signed URL keeps working until it expires (≤1 h).

### Coach email invites & training mode

**What happens**
- *Coach invites an email* → `invite-athlete` Edge Function. Existing,
  confirmed account → pending invite (no email; they see it in the app).
  No account → Supabase **Invite user** email (template
  `supabase/templates/invite.html`), a minimal `public.users` row
  (`training_mode = 'coached'`) and a pending invite. Invited but never
  finished → the email is re-sent. 25 invites per coach per 24 h.
- *Invited athlete* taps the link → lands on `APP_URL/?invite=1` signed in →
  **Set your password** → "Coach X invited you" → Accept → their coach's
  calendar. They never see AI onboarding, generate buttons or AI copy.
- *Self sign-up* → "How do you want to train?": **Use the AI trainer**
  (saves `training_mode = 'ai'`, then onboarding) or **I have a coach**
  (shows "Ask your coach to invite <email>"; nothing is saved). No AI call
  happens before they choose the AI trainer.
- *Coach link ends* → "You're not connected to a coach": wait for an invite
  or explicitly switch to the AI trainer (refused while a coach is active).
- *Coaches* only choose a training mode if they open the Training side.
- `generate-program` checks, before calling Anthropic, that the caller has
  `training_mode = 'ai'` and no active coach (else **403**), and allows
  10 program generations + 30 substitution proposals per user per 24 h
  (else **429**). A request that passes the check uses a slot even if
  Anthropic then fails.

Existing users are back-filled: active coach → `coached`; pending invite
and no workouts of their own → `coached`; any workout they built themselves
→ `ai`; everyone else chooses on next sign-in. Training mode can't be
changed with a plain `update users` from the app (a trigger ignores it) —
only through `choose_training_mode()`. To fix one by hand in the SQL editor:
`update public.users set training_mode = 'ai' where id = '<uuid>';`

**Deploy (in this order)**
1. SQL editor: run `supabase/2026-12-coach-invites.sql`.
2. Secrets: `supabase secrets set APP_URL=https://<your app origin>`
   (where invite links land; no trailing slash). Optional:
   `supabase secrets set ALLOWED_ORIGINS=http://localhost:5173,https://<app>`
   — used only when `APP_URL` is unset (the request's Origin, if listed).
   With neither, invite links go to the project's Site URL.
3. `supabase functions deploy invite-athlete` and
   `supabase functions deploy generate-program` (the credit check needs
   step 1 first — without it `generate-program` answers 503).
4. Dashboard → **Authentication → URL Configuration**: Site URL = your app
   origin; Redirect URLs include `<APP_URL>/?invite=1`, `<APP_URL>/` (password
   reset) and `http://localhost:5173/**` for dev. A redirect that isn't
   listed silently falls back to the Site URL.
5. Email templates + custom SMTP — see **Email sending** below. Invite emails
   only work once SMTP is set up (the built-in sender only delivers to your
   project's team members).

**Test SQL locally** (throwaway Postgres 15+, never a real project):
`PGHOST=… PGUSER=postgres scripts/test-sql.sh` applies every migration in
the order above to a fresh database with a stand-in `auth` schema and runs
`supabase/tests/coach-invites.test.sql` (backfill, training-mode guard,
AI cap, new-user invite path, invite rate limit, account-deletion cascade),
`warmups.test.sql` and `demo-mode.test.sql` (see **Portfolio demo**).

The app keeps working before the deploy: without the migration everyone
behaves as before (AI trainer); without the function, invites fall back to
existing accounts only.

### Email sending

Right now auth emails (confirm sign-up, reset password, invites) come from
Supabase's built-in sender: a Supabase address, a few emails per hour, and
only to members of your Supabase team — fine for testing, not for users. To
send them **from Workout Tracker**:

1. **Custom SMTP** — e.g. [Resend](https://resend.com) with a domain you own:
   add the domain in Resend and create the DNS records it shows (SPF / DKIM,
   optionally DMARC) at your DNS provider; wait until it says *Verified*;
   create an API key.
2. Dashboard → **Authentication → Emails → SMTP Settings** → enable custom
   SMTP: host `smtp.resend.com`, port `465`, username `resend`, password =
   the Resend API key, sender email `no-reply@<your domain>`, sender name
   `Workout Tracker`.
3. Dashboard → **Authentication → Rate Limits**: raise *emails per hour*
   (only editable once custom SMTP is on; 30 is the default).
4. **Templates.** `supabase/templates/*.html` are branded versions of the
   confirmation, invite, recovery, magic-link and email-change emails
   (subjects in `supabase/config.toml`). `config.toml` only applies to local
   `supabase start`; for the hosted project either paste each file into
   Dashboard → **Authentication → Email Templates** (subject + *Source*), or
   push them all:
   ```bash
   SUPABASE_ACCESS_TOKEN=<personal access token> PROJECT_REF=yevcoowbywijhlrhejun \
     scripts/push-email-templates.sh
   ```
   The script PATCHes `https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth`
   with `mailer_subjects_*` / `mailer_templates_*_content`. Those field names
   are from the Management API docs as I know them — if it returns 400,
   compare with `GET …/config/auth` and adjust. The invite subject uses
   `{{ .Data.coach_name }}` with an `{{ if }}` fallback; if your project
   shows the raw braces in subjects, replace it with a plain subject.
5. Send yourself an invite and a password reset to check sender, links and
   spam placement.

### Day 2 — AI program generation (Edge Function)

The Anthropic API key must live as a **Supabase secret**, never in `.env` or the Vite bundle.

1. Link the CLI to your project (once):

```bash
supabase login
supabase link --project-ref yevcoowbywijhlrhejun
```

2. Set the Anthropic secret:

```bash
supabase secrets set ANTHROPIC_API_KEY=sk-ant-your-key-here
```

3. Deploy the function (redeploy after any change to `supabase/functions/`):

```bash
supabase functions deploy generate-program
```

The function rejects requests that aren't from a signed-in user (401).
Optionally override the model with `supabase secrets set ANTHROPIC_MODEL=<model id>`.

4. Restart `npm run dev` and open the app. After **Use the AI trainer** (new accounts choose between that and *I have a coach*), the onboarding form appears, calls the Edge Function, and writes **week 1** into `workouts` / `scheduled_workouts` / `workout_exercises`. Later weeks are generated adaptively from logs (RPE, completion, pain flags) via **Generate next week** on the calendar.

#### Warm-ups

Every AI-written workout starts with a warm-up: 3–5 easy minutes on a
machine (`Air Bike Warm-up`, `Rower Warm-up`, …; `Cardio Warm-up` = easy
jog when there are no machines, 10 minutes before intervals/tempo) and 2–4
dynamic drills that suit the day (hips/ankles before squats and runs,
shoulders/T-spine before pressing and swimming). The model only names them in
a compact per-day `warmup` object; `sessionRules.ts` (`applyWarmup`) expands
it into rows with standard reps and cues, drops drills that need missing
equipment or load a painful area, and fills in a relevant warm-up when the
model leaves it out. Steady run/ride/swim days get drills only.

In the app the leading warm-up rows show as one checklist card (tap the
circle to log an item as prescribed). Warm-ups are optional: they don't
decide completion or progress, aren't graded for next week's adaptation
(unless the athlete flags one as painful, which drops it), and don't count
on the leaderboard.

Deploy order: run `supabase/2026-12-warmups.sql`, then
`supabase functions deploy generate-program`, then ship the frontend.

#### Pain handling

When an athlete marks a note as pain they can add **how bad** (Mild /
Moderate / Sharp) and **where** (8 joints, 10 muscles —
`src/lib/painAreas.js`).

- **Mild:** next week keeps the exercise, ~10% lighter and one set fewer
  (`reduce_volume`). Mild on the same exercise two weeks running counts as
  moderate.
- **Moderate / sharp:** the exercise is swapped (vetted table, else skipped)
  and anything that loads the named area is swapped out too. That
  protection lasts 2 weeks (moderate) or 3 (sharp); the week after, the
  exercise is "returning" and the model brings it back at ~60% load.
- History: `src/lib/painHistory.js` looks back 4 weeks and sends
  `pain_history` to `generate-program`.
- Enforcement: `sessionRules.ts` (`painState`, the pain guard in
  `repairSession`) works out which areas each exercise loads from its tags
  plus movement pattern and name (`exerciseAreas`), so AI-added exercises
  without tags are covered. Recent moderate/sharp pain is enforced; chronic
  `limitations` stay advisory so "bad knees" can still squat. Runs that hit
  a sore area become a bike/row/swim of the same length.

Without the migration, pain notes still save (severity/areas are dropped)
and everything falls back to treating flags as moderate.

### Account deletion & App Store

Account → **Delete account** (also on the onboarding screen) → type `DELETE`
→ **Delete my account**. It calls the `delete-account` Edge Function, which
checks the caller's JWT, removes their files from the `exercise-media`
bucket, then hard-deletes the auth user; the database rows go with it.

**Deploy**
1. Run `supabase/2026-11-account-deletion.sql` (and re-run
   `2026-11-notes-and-editing.sql` first if you ran it before pulling). A
   `WARNING` in the output names any foreign key to a user it doesn't know
   about — that one would still block deletion.
2. `supabase functions deploy delete-account` (no secrets to set:
   `SUPABASE_SERVICE_ROLE_KEY` is provided to Edge Functions automatically).
3. Test with a throwaway account; check Dashboard → Authentication that the
   user is gone and Storage → `exercise-media` has no folder for them.

**What gets deleted:** profile, program/workouts, scheduled days, logs and
splits, exercise notes, coach links (both sides), leaderboard memberships
(and groups left with no other member), templates, the coach's demo media
rows and files, and media other coaches attached to the user's own workouts, plus their AI-generation and invite logs.
**Kept, de-identified:** a coach's custom exercises still used in someone
else's workout or template stay (owner cleared) so that history keeps its
names — they then appear in everyone's exercise library; unused ones are
deleted. Workouts a deleted coach built stay with the athlete and become
athlete-owned (editable). Leaderboard groups the user created stay for the
other members. `proposed_substitutions` / `substitutions` hold no user data.

**App Store checklist**
- [x] In-app account deletion of the account and its data (5.1.1(v)) — not
      just deactivation; works on the onboarding screen too, so a reviewer
      doesn't have to generate a program first.
- [ ] Privacy policy URL: set `VITE_PRIVACY_POLICY_URL` (shows a link in
      Account) and enter the same URL in App Store Connect.
- [x] Sign in with Apple not required: email/password only, no third-party
      login.
- [ ] App Privacy ("nutrition label") in App Store Connect: email, fitness
      data (workouts, logs, notes, body weight, age), photos/videos (coaches).
- [ ] Programs are generated by sending the user's answers and logs to
      Anthropic: say so in the privacy policy and App Privacy answers, and
      check guideline 5.1.2 on sharing personal data with third-party AI
      (it asks for clear disclosure and permission).
- [ ] Demo account for App Review in App Store Connect (and a coach account
      if you want coach mode reviewed).

### Portfolio demo

`https://<app>/?demo=1` signs a visitor straight into a shared, read-only
demo account (no sign-up) and opens **Progress**. The sign-in screen also
gets a **Try the demo** button. Both only appear when `VITE_DEMO_EMAIL` and
`VITE_DEMO_PASSWORD` are set; those two values end up in the public JS
bundle, which is fine **only** because the account can't write anything:

- **Database** (`2026-12-demo-mode.sql`): a `BEFORE INSERT/UPDATE/DELETE`
  (+ `TRUNCATE`) trigger on every public table refuses any write by a user
  with `users.is_demo` — including writes made inside the SECURITY DEFINER
  RPCs (groups, training mode, AI claim, `ensure_shared_exercise`, …).
  RESTRICTIVE policies block uploads/overwrites/deletes in every storage
  bucket. A demo account and a real account can never share a leaderboard
  group or a coach link (enforced for every writer, SQL editor included),
  and `family_leaderboard` never shows one kind to the other. `is_demo`
  can't be set or cleared from the app.
- **Auth**: a trigger on `auth.users` silently undoes password / email /
  phone / `user_metadata` changes made to a demo account through the Auth
  API (so `updateUser({ password })` can't lock other visitors out) and
  refuses to delete it. The SQL editor isn't affected.
- **Edge Functions**: `generate-program`, `invite-athlete` and
  `delete-account` answer **403** `{ code: 'demo_read_only' }` for the demo
  before doing anything (they use the service role or the Anthropic key,
  which the database triggers don't cover). `invite-athlete` also refuses
  to invite the demo email.
- **App**: a "Demo — changes aren't saved" banner with **Create account**
  and **Sign out**; logging, notes, editing, finishing workouts, generating
  weeks, groups, coach links, proposals and account deletion are hidden.
  Signing out of the demo only ends that device's session.

**Set up (in this order)**
1. SQL editor: run `supabase/2026-12-demo-mode.sql`.
2. Dashboard → **Authentication → Users → Add user → Create new user**:
   email `demo@cuebookapp.com` (any address you like — it never needs to
   receive mail), a long random password, **Auto Confirm User** on.
3. SQL editor: run `supabase/2026-12-demo-seed.sql` (if you used another
   email, change it on the `reset_demo_data(…)` line at the bottom first).
   It refuses an account that already has real data.
4. Vercel → Project → Settings → Environment Variables (Production and
   Preview): `VITE_DEMO_EMAIL`, `VITE_DEMO_PASSWORD`; then redeploy.
5. `supabase functions deploy generate-program invite-athlete delete-account`.

**Keeping it fresh.** The seed dates everything from the day it runs (week 6
= the current week). Re-run `2026-12-demo-seed.sql` now and then, or enable
pg_cron (Dashboard → Database → Extensions) and schedule it as shown at the
bottom of that file. **Changing the demo password:** set the new value in
Vercel, redeploy, and in the SQL editor run
`update auth.users set encrypted_password = crypt('<new>', gen_salt('bf')) where email = '<demo email>';`
(the dashboard's user editor goes through the Auth API, which the guard
ignores for the demo). **Turning the demo off:** remove the two Vercel
variables and redeploy.

**Known limits.** Anyone can sign in as the demo, so they can also end its
sessions everywhere (`signOut({ scope: 'global' })` through the API) —
visitors simply sign in again via the link. MFA factors live in a table
Supabase doesn't allow triggers on; if someone enrolls one on the demo,
password sign-in still works, and you can remove the factor in Dashboard →
Authentication → Users.

### Auth

`public.users.id` **is** `auth.uid()` (no separate `auth_id` column).

1. In the Supabase dashboard, add `http://localhost:5173` (and your production origin) under **Authentication → URL Configuration → Redirect URLs**.
2. Sign up in the app.
3. If you have old test-user workouts/logs, run `supabase/reassign-test-data.sql` (fill in old + new UUIDs) **before** enabling RLS.
4. Run `supabase/auth.sql` to attach the auth FK and enable RLS on every table.
5. Continue with the remaining files in the migration table above
   (`leaderboard.sql`, `coach_mode.sql`, then `2026-11-hardening.sql`).
