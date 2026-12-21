// Run: npm test   (node --test tests/*.test.js; .ts imported via type stripping)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  exerciseAreas,
  painState,
  WARMUP_CARDIO,
  WARMUP_DRILLS,
  classifyPattern,
  classifyTier,
  isWarmup,
  painRegionsFromText,
  repairProgram,
} from '../supabase/functions/generate-program/sessionRules.ts'

// Subset of supabase/seed.sql + cardio.sql, shaped like the client payload.
const C = (name, movement_pattern, equipment_required, tags = [], modality = 'strength') => ({
  name,
  modality,
  movement_pattern,
  equipment_required,
  contraindication_tags: tags,
})
const CATALOG = [
  C('Back Squat', 'squat', 'barbell', ['high_knee_strain', 'high_lower_back_load']),
  C('Front Squat', 'squat', 'barbell', ['high_knee_strain']),
  C('Goblet Squat', 'squat', 'dumbbell', ['high_knee_strain']),
  C('Bulgarian Split Squat', 'squat', 'dumbbell', ['high_knee_strain']),
  C('Leg Press', 'squat', 'machine', ['high_knee_strain']),
  C('Romanian Deadlift', 'hinge', 'barbell', ['high_lower_back_load']),
  C('Hip Thrust', 'hinge', 'barbell'),
  C('Barbell Bench Press', 'horizontal_push', 'barbell', ['high_shoulder_strain']),
  C('Dumbbell Bench Press', 'horizontal_push', 'dumbbell', ['high_shoulder_strain']),
  C('Overhead Press', 'vertical_push', 'barbell', ['high_shoulder_strain']),
  C('Lateral Raise', 'vertical_push', 'dumbbell', ['high_shoulder_strain']),
  C('Dumbbell Row', 'horizontal_pull', 'dumbbell'),
  C('Seated Cable Row', 'horizontal_pull', 'cable'),
  C('Lat Pulldown', 'vertical_pull', 'cable'),
  C('Pull-Up', 'vertical_pull', 'bodyweight'),
  C('Plank', 'core', 'bodyweight'),
  C('Dead Bug', 'core', 'bodyweight'),
  C('Cardio Warm-up', 'cardio_warmup', 'bodyweight', [], 'cardio'),
  C('Interval Run', 'cardio_run', 'bodyweight', [], 'cardio'),
  C('Easy Run', 'cardio_run', 'bodyweight', [], 'cardio'),
  C('Steady Swim', 'cardio_swim', 'pool', [], 'cardio'),
  C('Steady-State Ride', 'cardio_cycle', 'bike', [], 'cardio'),
  // supabase/2026-12-arms.sql
  C('Dumbbell Curl', 'biceps', 'dumbbell'),
  C('Hammer Curl', 'biceps', 'dumbbell'),
  C('Triceps Pushdown', 'triceps', 'cable'),
  C('Close-Grip Bench Press', 'triceps', 'barbell', ['high_wrist_strain', 'high_shoulder_strain']),
  C('Skull Crusher', 'triceps', 'barbell', ['high_elbow_strain']),
  C('Good Morning', 'hinge', 'barbell', ['high_lower_back_load']),
  C('Leg Curl', 'other', 'machine'),
  C('Barbell Curl', 'biceps', 'barbell'),
  C('Push-Up', 'horizontal_push', 'bodyweight', ['high_shoulder_strain', 'high_wrist_strain']),
  C('Chest-Supported Row', 'horizontal_pull', 'machine'),
  // supabase/2026-12-warmups.sql
  C('Leg Swings', 'warmup_mobility', 'bodyweight'),
  C('Walking Knee Hugs', 'warmup_mobility', 'bodyweight'),
  C('Hip Openers', 'warmup_mobility', 'bodyweight'),
  C('Ankle Rocks', 'warmup_mobility', 'bodyweight'),
  C('90/90 Hip Switches', 'warmup_mobility', 'bodyweight'),
  C('Walking Lunge with Rotation', 'warmup_mobility', 'bodyweight', ['high_knee_strain']),
  C('Squat to Stand', 'warmup_mobility', 'bodyweight', ['high_knee_strain']),
  C('Arm Circles', 'warmup_mobility', 'bodyweight'),
  C('Cross-Body Arm Swings', 'warmup_mobility', 'bodyweight'),
  C('Band Pass-Throughs', 'warmup_mobility', 'bands', ['high_shoulder_strain']),
  C('Open Book Rotation', 'warmup_mobility', 'bodyweight'),
  C('Scapular Push-Up', 'warmup_mobility', 'bodyweight', ['high_wrist_strain']),
  C('Wall Slides', 'warmup_mobility', 'bodyweight'),
  C("World's Greatest Stretch", 'warmup_mobility', 'bodyweight', ['high_knee_strain']),
  C('Inchworm', 'warmup_mobility', 'bodyweight', ['high_wrist_strain', 'high_shoulder_strain']),
  C('Cat-Cow', 'warmup_mobility', 'bodyweight'),
  C('Air Bike Warm-up', 'cardio_warmup', 'bike', [], 'cardio'),
  C('Bike Warm-up', 'cardio_warmup', 'bike', [], 'cardio'),
  C('Rower Warm-up', 'cardio_warmup', 'rower', [], 'cardio'),
  C('Treadmill Warm-up', 'cardio_warmup', 'machine', [], 'cardio'),
  C('Elliptical Warm-up', 'cardio_warmup', 'machine', [], 'cardio'),
]
const catOf = (n) => CATALOG.find((c) => c.name === n)

const S = (name, extra = {}) => ({
  name,
  modality: 'strength',
  sets: 3,
  reps: '5',
  weight_guidance: 'RPE 7',
  notes: '',
  ...extra,
})
const cardio = (name, extra = {}) => ({
  name,
  modality: 'cardio',
  sets: 1,
  reps: '—',
  weight_guidance: 'easy',
  target_duration_seconds: 600,
  is_interval: false,
  ...extra,
})

const programOf = (...days) => ({
  program_name: 'Test',
  duration_weeks: 1,
  weeks: [
    {
      week_number: 1,
      days: days.map((exercises, i) => ({ day_number: i + 1, focus: 'x', exercises })),
    },
  ],
})

/** Every exercise name of a day, warm-up included. */
const allNames = (res, day = 0) => res.program.weeks[0].days[day].exercises.map((e) => e.name)
/** The day's main work (warm-up rows left out). */
const names = (res, day = 0) => allNames(res, day).filter((n) => !isWarmup({ name: n }, catOf(n)))
const warmupOf = (res, day = 0) =>
  res.program.weeks[0].days[day].exercises.filter((e) => isWarmup(e, catOf(e.name)))
/** A warm-up drill row as the repair writes it. */
const D = (name) => ({ ...S(name), sets: 1, reps: '10', weight_guidance: 'bodyweight' })
const patterns = (list) =>
  list.map((n) => classifyPattern({ name: n }, CATALOG.find((c) => c.name === n)))

/** Same-pattern neighbours, ignoring a power primer right before its main lift. */
function adjacentSame(list) {
  const pats = patterns(list)
  const hits = []
  for (let i = 1; i < list.length; i++) {
    const primer = classifyTier({ name: list[i - 1] }) === 'power'
    if (pats[i] === pats[i - 1] && pats[i] !== 'cardio' && !primer) {
      hits.push(`${list[i - 1]} → ${list[i]}`)
    }
  }
  return hits
}

const PARKER_DAY = () => [
  S('Back Squat'),
  S('Front Squat'),
  S('Goblet Squat'),
  S('Romanian Deadlift'),
  S('Plank', { reps: '45s' }),
  S('Jump Squat', { reps: '10' }),
]
const INTERMEDIATE = {
  experience_level: 'intermediate',
  goal: 'strength',
  equipment: 'commercial gym',
}

test('classification: tiers and patterns', () => {
  assert.equal(classifyTier({ name: 'Jump Squat' }), 'power')
  assert.equal(classifyTier({ name: 'Box Jump' }), 'power')
  assert.equal(classifyTier({ name: 'Hang Clean' }), 'power')
  assert.equal(classifyTier({ name: 'Medicine Ball Slam' }), 'power')
  assert.equal(classifyTier({ name: 'Kettlebell Swing' }, C('Kettlebell Swing', 'hinge', 'kettlebell')), 'secondary_compound')
  assert.equal(classifyTier({ name: 'Jump Rope' }), 'conditioning')
  assert.equal(classifyTier({ name: 'Back Squat' }), 'main_compound')
  assert.equal(classifyTier({ name: 'Goblet Squat' }), 'secondary_compound')
  assert.equal(classifyTier({ name: 'Lateral Raise' }), 'accessory')
  assert.equal(classifyTier({ name: 'Plank' }, CATALOG.find((c) => c.name === 'Plank')), 'core')
  assert.equal(classifyTier({ name: 'Cardio Warm-up', modality: 'cardio' }), 'warmup')
  assert.equal(classifyPattern({ name: 'Jump Squat' }), 'squat')
  assert.equal(classifyPattern({ name: 'Bulgarian Split Squat' }, CATALOG[3]), 'lunge')
  assert.equal(classifyPattern({ name: 'Romanian Deadlift' }), 'hinge')
  assert.equal(classifyPattern({ name: 'Lat Pulldown' }), 'vertical_pull')
})

test("Parker's case: 3 squats + Jump Squat at the end", () => {
  const res = repairProgram(programOf(PARKER_DAY()), CATALOG, INTERMEDIATE)
  const out = names(res)
  const pats = patterns(out)

  // Jump Squat now comes before any heavy work (or is gone).
  const jump = out.indexOf('Jump Squat')
  if (jump !== -1) assert.equal(jump, 0, out.join(', '))
  assert.ok(pats.filter((p) => p === 'squat').length <= 2, out.join(', '))
  assert.deepEqual(adjacentSame(out), [])
  assert.ok(out.includes('Back Squat'))
  assert.ok(res.fixes.some((f) => /Moved Jump Squat before Back Squat/.test(f)), res.fixes.join('\n'))
  assert.deepEqual(res.shortfalls, [])
  const jumpRow = res.program.weeks[0].days[0].exercises.find((e) => e.name === 'Jump Squat')
  assert.equal(jumpRow.reps, '5', 'power work capped at 5 reps')
  assert.deepEqual(out, [
    'Jump Squat',
    'Back Squat',
    'Romanian Deadlift',
    'Bulgarian Split Squat',
    'Plank',
  ])
})

test("Parker's case for a beginner: plyo dropped, squats capped", () => {
  const res = repairProgram(programOf(PARKER_DAY()), CATALOG, {
    ...INTERMEDIATE,
    experience_level: 'beginner',
  })
  const out = names(res)
  assert.ok(!out.includes('Jump Squat'), out.join(', '))
  assert.ok(patterns(out).filter((p) => p === 'squat').length <= 2)
  assert.deepEqual(adjacentSame(out), [])
  assert.ok(res.fixes.some((f) => /Removed Jump Squat \(plyometric not suited: beginner\)/.test(f)), res.fixes.join('\n'))
})

test('plyo dropped for a beginner; replaced when the pattern has room', () => {
  const day = [S('Box Jump'), S('Barbell Bench Press'), S('Dumbbell Row'), S('Plank')]
  const res = repairProgram(programOf(day), CATALOG, {
    experience_level: 'beginner',
    goal: 'general fitness',
    equipment: 'commercial gym',
  })
  const out = names(res)
  assert.ok(!out.includes('Box Jump'), out.join(', '))
  // Box Jump is a squat-pattern jump; a vetted non-plyo squat replaces it.
  assert.ok(out.some((n) => patterns([n])[0] === 'squat'), out.join(', '))
  assert.ok(res.fixes.some((f) => /Box Jump/.test(f)))
})

test('plyo dropped for a knee pain flag, without a knee-straining swap', () => {
  const day = [S('Box Jump'), S('Romanian Deadlift'), S('Dumbbell Row'), S('Plank')]
  const res = repairProgram(programOf(day), CATALOG, {
    ...INTERMEDIATE,
    limitations: 'Left knee gets sore on stairs',
  })
  const out = names(res)
  assert.ok(!out.includes('Box Jump'))
  assert.ok(!out.some((n) => /squat|leg press/i.test(n)), out.join(', '))
  assert.ok(res.fixes.some((f) => /knee/.test(f)), res.fixes.join('\n'))
})

test('pain text: negations and exercise names are not flags', () => {
  assert.deepEqual([...painRegionsFromText('none')], [])
  assert.deepEqual([...painRegionsFromText('No knee issues, I love back squats')], [])
  assert.deepEqual([...painRegionsFromText('lower back pain')], ['back'])
})

test('accessory interleaving: no back-to-back same pattern', () => {
  const day = [
    S('Barbell Bench Press'),
    S('Dumbbell Row'),
    S('Lateral Raise'),
    S('Overhead Press', { reps: '10' }),
    S('Bicep Curl'),
    S('Hammer Curl'),
    S('Preacher Curl'),
    S('Tricep Pushdown'),
  ]
  // 3 curls exceed the cap; remaining accessories interleave.
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  const out = names(res)
  assert.deepEqual(adjacentSame(out), [], out.join(', '))
  assert.ok(!out.includes('Preacher Curl'))
  assert.deepEqual(out.slice(3), ['Lateral Raise', 'Bicep Curl', 'Tricep Pushdown', 'Hammer Curl'])
})

test('accessory interleaving keeps order when patterns alternate already', () => {
  const day = [
    S('Back Squat'),
    S('Romanian Deadlift'),
    S('Lateral Raise'),
    S('Leg Curl'),
    S('Face Pull'),
    S('Calf Raise'),
  ]
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  assert.deepEqual(names(res), day.map((e) => e.name))
})

test('accessory interleaving: [push, push, pull] becomes push, pull, push', () => {
  const day = [S('Back Squat'), S('Lateral Raise'), S('Front Raise'), S('Face Pull')]
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  assert.deepEqual(names(res), ['Back Squat', 'Lateral Raise', 'Face Pull', 'Front Raise'])
  assert.ok(res.fixes.some((f) => /Moved Face Pull before Front Raise/.test(f)))
})

test('cardio warm-up stays first; power goes right after it', () => {
  const day = [
    cardio('Cardio Warm-up'),
    S('Barbell Bench Press'),
    S('Pull-Up'),
    S('Medicine Ball Chest Pass'),
  ]
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  const all = allNames(res)
  assert.equal(all[0], 'Cardio Warm-up')
  assert.equal(names(res)[0], 'Medicine Ball Chest Pass')
  assert.equal(all.indexOf('Medicine Ball Chest Pass'), warmupOf(res).length)
})

test('run-led day keeps the run before accessories; finisher cardio stays last', () => {
  const runDay = [cardio('Cardio Warm-up'), cardio('Interval Run', { is_interval: true }), S('Goblet Squat'), S('Plank')]
  const res = repairProgram(programOf(runDay), CATALOG, INTERMEDIATE)
  assert.equal(allNames(res)[0], 'Cardio Warm-up')
  assert.deepEqual(names(res), ['Interval Run', 'Goblet Squat', 'Plank'])

  const finisher = [S('Back Squat'), S('Easy Run'), S('Romanian Deadlift')]
  finisher[1] = cardio('Easy Run')
  const res2 = repairProgram(programOf(finisher), CATALOG, INTERMEDIATE)
  assert.deepEqual(names(res2), ['Back Squat', 'Romanian Deadlift', 'Easy Run'])
})

test('already-good sessions are unchanged, with no fixes', () => {
  const lower = [
    cardio('Cardio Warm-up'),
    D('Leg Swings'),
    D('Walking Knee Hugs'),
    S('Back Squat'),
    S('Romanian Deadlift'),
    S('Bulgarian Split Squat'),
    S('Hip Thrust'),
    S('Plank'),
  ]
  const upper = [
    cardio('Rower Warm-up', { target_duration_seconds: 300 }),
    D('Arm Circles'),
    D('Band Pass-Throughs'),
    S('Barbell Bench Press'),
    S('Overhead Press'),
    S('Dumbbell Row'),
    S('Lat Pulldown'),
    S('Lateral Raise'),
    S('Dead Bug'),
  ]
  const program = programOf(lower, upper)
  const before = JSON.stringify(program)
  const res = repairProgram(program, CATALOG, INTERMEDIATE)
  assert.deepEqual(res.fixes, [])
  assert.deepEqual(res.shortfalls, [])
  assert.equal(JSON.stringify(res.program), before)
  assert.equal(JSON.stringify(program), before, 'input not mutated')
})

test('athlete-added exercises are never dropped', () => {
  const day = [S('Back Squat'), S('Front Squat'), S('Goblet Squat'), S('Romanian Deadlift')]
  const res = repairProgram(programOf(day), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [
      { name: 'Goblet Squat', athlete_edits: ['Athlete added Goblet Squat to this workout themselves.'] },
    ],
  })
  const out = names(res)
  assert.ok(out.includes('Goblet Squat'), out.join(', '))
  assert.ok(out.includes('Back Squat'))
  assert.ok(patterns(out).filter((p) => p === 'squat').length <= 2)
})

test('shortfall reported when the repair leaves under 3 strength exercises', () => {
  const day = [S('Back Squat'), S('Front Squat'), S('Goblet Squat'), S('Leg Press')]
  // Bodyweight-only equipment: no swap candidates fit, so extras are dropped.
  const res = repairProgram(programOf(day), CATALOG, {
    ...INTERMEDIATE,
    equipment: 'bodyweight only',
  })
  assert.equal(names(res).length, 2)
  assert.equal(res.shortfalls.length, 1)
  assert.match(res.shortfalls[0], /^Day 1: only 2 strength/)
})

// ── Warm-ups ────────────────────────────────────────────────────────────────

const withWarmup = (warmup, exercises, extra = {}) => ({
  program_name: 'Test',
  duration_weeks: 1,
  weeks: [{ week_number: 1, days: [{ day_number: 1, focus: 'x', warmup, exercises, ...extra }] }],
})
const LOWER_DAY = () => [S('Back Squat'), S('Romanian Deadlift'), S('Bulgarian Split Squat'), S('Plank')]
const UPPER_DAY = () => [S('Barbell Bench Press'), S('Dumbbell Row'), S('Overhead Press'), S('Lat Pulldown')]
const regionOf = (n) => WARMUP_DRILLS[n]?.region

test('warm-up library in SQL matches WARMUP_DRILLS / WARMUP_CARDIO', () => {
  const sql = readFileSync(new URL('../supabase/2026-12-warmups.sql', import.meta.url), 'utf8')
  const seeded = [...sql.matchAll(/^\s*\('((?:[^']|'')+)',\s*'(warmup_mobility|cardio_warmup)'/gm)].map((m) =>
    m[1].replace(/''/g, "'"),
  )
  const expected = [...Object.keys(WARMUP_DRILLS), ...WARMUP_CARDIO.filter((n) => n !== 'Cardio Warm-up')]
  assert.deepEqual([...seeded].sort(), [...expected].sort())
})

test("model's warmup object becomes rows at the start of the day", () => {
  const res = repairProgram(
    withWarmup(
      { cardio: 'Air Bike Warm-up', cardio_minutes: 4, drills: ['Leg Swings', 'Hip Openers', "World's Greatest Stretch"] },
      LOWER_DAY(),
    ),
    CATALOG,
    INTERMEDIATE,
  )
  const day = res.program.weeks[0].days[0]
  assert.equal('warmup' in day, false, 'compact warmup object is removed')
  assert.deepEqual(allNames(res).slice(0, 4), ['Air Bike Warm-up', 'Leg Swings', 'Hip Openers', "World's Greatest Stretch"])
  assert.deepEqual(names(res), ['Back Squat', 'Romanian Deadlift', 'Bulgarian Split Squat', 'Plank'])
  const [bike, swings] = day.exercises
  assert.equal(bike.modality, 'cardio')
  assert.equal(bike.target_duration_seconds, 240)
  assert.equal(bike.is_interval, false)
  assert.equal(swings.sets, 1)
  assert.equal(swings.reps, '10/side')
  assert.equal(swings.weight_guidance, 'bodyweight')
  assert.ok(swings.notes.length > 0, 'drill has a coaching cue')
  assert.equal(res.fixes.filter((f) => /warm-up/i.test(f)).length, 0, res.fixes.join('\n'))
})

test('missing warm-up is filled with drills that suit the day', () => {
  const res = repairProgram(programOf(LOWER_DAY(), UPPER_DAY()), CATALOG, INTERMEDIATE)
  const lower = warmupOf(res, 0).map((e) => e.name)
  const upper = warmupOf(res, 1).map((e) => e.name)
  assert.equal(lower[0], 'Air Bike Warm-up')
  assert.equal(upper[0], 'Rower Warm-up')
  assert.equal(lower.length, 4, lower.join(', '))
  assert.equal(upper.length, 4, upper.join(', '))
  assert.ok(lower.slice(1).every((n) => regionOf(n) !== 'upper'), lower.join(', '))
  assert.ok(upper.slice(1).every((n) => regionOf(n) !== 'lower'), upper.join(', '))
  assert.ok(res.fixes.some((f) => /Day 1: Added warm-up: Air Bike Warm-up 5 min/.test(f)), res.fixes.join('\n'))
})

test('fallback drills rotate across days', () => {
  const res = repairProgram(programOf(LOWER_DAY(), LOWER_DAY(), LOWER_DAY()), CATALOG, INTERMEDIATE)
  const sets = [0, 1, 2].map((d) => warmupOf(res, d).map((e) => e.name).join('|'))
  assert.equal(new Set(sets).size, 3, sets.join('\n'))
})

test('warm-up respects pain flags and equipment', () => {
  const res = repairProgram(
    withWarmup({ cardio: 'Treadmill Warm-up', drills: ["World's Greatest Stretch", 'Leg Swings'] }, LOWER_DAY()),
    CATALOG,
    { ...INTERMEDIATE, limitations: 'left knee pain (patellar tendinitis)' },
  )
  const warm = warmupOf(res).map((e) => e.name)
  assert.ok(!warm.includes('Treadmill Warm-up') && !warm.includes('Cardio Warm-up'), warm.join(', '))
  assert.ok(!warm.some((n) => catOf(n).contraindication_tags.includes('high_knee_strain')), warm.join(', '))
  assert.ok(warm.includes('Leg Swings'))
  assert.ok(warm.length >= 3, 'topped up to at least two drills plus cardio')
  assert.ok(res.fixes.some((f) => /Skipped warm-up World's Greatest Stretch \(knee pain flag\)/.test(f)), res.fixes.join('\n'))

  const bw = repairProgram(programOf([S('Pull-Up'), S('Plank'), S('Dead Bug')]), CATALOG, {
    ...INTERMEDIATE,
    equipment: 'bodyweight only',
  })
  const bwWarm = warmupOf(bw).map((e) => e.name)
  assert.equal(bwWarm[0], 'Cardio Warm-up')
  assert.ok(!bwWarm.includes('Band Pass-Throughs'), bwWarm.join(', '))
})

test('run days: interval keeps its Cardio Warm-up; steady runs get drills only', () => {
  const interval = [cardio('Cardio Warm-up'), cardio('Interval Run', { is_interval: true })]
  const res = repairProgram(
    withWarmup({ cardio: 'Rower Warm-up', drills: ['Leg Swings', 'Ankle Rocks'] }, interval),
    CATALOG,
    INTERMEDIATE,
  )
  const warm = warmupOf(res).map((e) => e.name)
  assert.deepEqual(warm, ['Cardio Warm-up', 'Leg Swings', 'Ankle Rocks'])

  const easy = repairProgram(programOf([cardio('Easy Run'), S('Plank')]), CATALOG, INTERMEDIATE)
  const easyWarm = warmupOf(easy)
  assert.ok(easyWarm.every((e) => e.modality !== 'cardio'), 'no machine warm-up before an easy run')
  assert.ok(easyWarm.length >= 2 && easyWarm.every((e) => regionOf(e.name) !== 'upper'))

  const swim = repairProgram(programOf([cardio('Steady Swim')]), CATALOG, INTERMEDIATE)
  assert.ok(warmupOf(swim).every((e) => regionOf(e.name) !== 'lower'), warmupOf(swim).map((e) => e.name).join(', '))
})

test('warm-up: unknown names skipped, at most 4 drills, short sessions get 3 min cardio', () => {
  const res = repairProgram(
    withWarmup(
      {
        cardio: 'Rower Warm-up',
        drills: ['Static Hamstring Stretch', 'Arm Circles', 'Wall Slides', 'Cat-Cow', 'Inchworm', 'Open Book Rotation', 'Back Squat'],
      },
      UPPER_DAY(),
    ),
    CATALOG,
    { ...INTERMEDIATE, session_length: '30 min' },
  )
  const warm = warmupOf(res)
  assert.equal(warm[0].target_duration_seconds, 180)
  assert.deepEqual(warm.slice(1).map((e) => e.name), ['Arm Circles', 'Wall Slides', 'Cat-Cow', 'Inchworm'])
  assert.ok(names(res).filter((n) => n === 'Back Squat').length === 0, 'a lift named as a drill is not added')
  assert.ok(res.fixes.some((f) => /Skipped warm-up Static Hamstring Stretch/.test(f)))
})

test('warm-up rows never count toward pattern caps or the strength minimum', () => {
  const day = [D('Squat to Stand'), D('Walking Lunge with Rotation'), S('Back Squat'), S('Goblet Squat'), S('Romanian Deadlift')]
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  assert.deepEqual(names(res), ['Back Squat', 'Romanian Deadlift', 'Goblet Squat'])
  assert.deepEqual(res.shortfalls, [])
  assert.ok(warmupOf(res).some((e) => e.name === 'Squat to Stand'))
})

test('interval days always get a cardio warm-up, even if the planned one is unusable', () => {
  const rowDay = [cardio('Interval Row', { is_interval: true })]
  const res = repairProgram(
    withWarmup({ cardio: 'Rower Warm-up', cardio_minutes: 10, drills: ['Cat-Cow', 'Arm Circles'] }, rowDay),
    CATALOG,
    INTERMEDIATE,
  )
  assert.deepEqual(warmupOf(res).map((e) => e.name), ['Rower Warm-up', 'Cat-Cow', 'Arm Circles'])
  assert.equal(warmupOf(res)[0].target_duration_seconds, 600)

  const runDay = [cardio('Interval Run', { is_interval: true })]
  const knee = repairProgram(
    withWarmup({ cardio: 'Treadmill Warm-up', drills: [] }, runDay),
    CATALOG,
    { ...INTERMEDIATE, limitations: 'knee pain' },
  )
  const first = warmupOf(knee)[0]
  assert.equal(first.modality, 'cardio')
  assert.ok(!/treadmill|cardio warm/i.test(first.name), first.name)
  assert.equal(first.target_duration_seconds, 600)
})

// ── Pain: areas, severity, history ─────────────────────────────────────────

const areasOf = (n) => [...exerciseAreas({ name: n }, catOf(n))].sort()
const flagged = (name, extra = {}) => ({
  name,
  pain_flagged: true,
  decision: 'substitute',
  pain_severity: 2,
  pain_areas: [],
  ...extra,
})

test('exerciseAreas: joints and muscles from tags, pattern and name', () => {
  assert.deepEqual(areasOf('Hip Thrust'), ['glute'], 'hip thrust is back-safe')
  assert.deepEqual(areasOf('Leg Curl'), ['hamstring'], 'leg curl is not an arm curl')
  assert.ok(areasOf('Barbell Curl').includes('biceps') && areasOf('Barbell Curl').includes('elbow'))
  assert.ok(areasOf('Easy Run').includes('calf') && areasOf('Easy Run').includes('ankle'))
  assert.deepEqual(areasOf('Back Squat'), ['back', 'knee', 'neck', 'quad'])
  assert.ok(['elbow', 'lats', 'shoulder'].every((a) => areasOf('Pull-Up').includes(a)))
  // AI-added exercise with no catalog row / tags
  assert.ok([...exerciseAreas({ name: 'Box Jump' })].includes('ankle'))
  assert.ok([...exerciseAreas({ name: 'Skull Crusher' })].includes('triceps'))
})

test('pain text: muscles, upper back, and goals are not injuries', () => {
  assert.deepEqual([...painRegionsFromText('tweaked my left hamstring on sprints')], ['hamstring'])
  const upper = painRegionsFromText('upper back is tight')
  assert.ok(upper.has('lats') && !upper.has('back'))
  const st = painState({ additional_notes: 'want bigger glutes and a stronger core', limitations: 'none' })
  assert.equal(st.pain.size, 0)
})

const LEG_DAY = () => [S('Back Squat'), S('Romanian Deadlift'), S('Good Morning'), S('Leg Press'), S('Plank')]

test('moderate hamstring pain: flagged lift and other hamstring loaders are swapped', () => {
  const res = repairProgram(programOf(LEG_DAY()), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [flagged('Romanian Deadlift', { pain_areas: ['hamstring'] })],
  })
  const out = names(res)
  assert.ok(!out.includes('Romanian Deadlift') && !out.includes('Good Morning'), out.join(', '))
  assert.ok(out.includes('Back Squat'), 'squats do not load the hamstring hard')
  assert.ok(!out.some((n) => areasOf(n).includes('hamstring')), out.join(', '))
  assert.ok(res.fixes.some((f) => /Romanian Deadlift.*pain flagged last week/.test(f)), res.fixes.join('\n'))
})

test('mild pain keeps the exercise; chronic limitations stay advisory', () => {
  const mild = repairProgram(programOf(LEG_DAY()), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [
      flagged('Romanian Deadlift', { pain_severity: 1, decision: 'reduce_volume', pain_areas: ['hamstring'] }),
    ],
  })
  assert.ok(names(mild).includes('Romanian Deadlift'))

  const knees = repairProgram(programOf(LEG_DAY()), CATALOG, { ...INTERMEDIATE, limitations: 'bad knees' })
  assert.ok(names(knees).includes('Back Squat'), 'chronic knee note does not strip squats')
})

test('pain_history: protected stays out (by name and area), returning is allowed', () => {
  const push = [S('Barbell Bench Press'), S('Dumbbell Bench Press'), S('Dumbbell Row'), S('Lat Pulldown')]
  const res = repairProgram(programOf(push), CATALOG, {
    ...INTERMEDIATE,
    pain_history: [{ name: 'Barbell Bench Press', weeks_ago: 2, severity: 3, areas: ['chest'], status: 'protected' }],
  })
  const out = names(res)
  assert.ok(!out.some((n) => areasOf(n).includes('chest')), out.join(', '))
  assert.ok(res.fixes.some((f) => /Barbell Bench Press.*2 weeks ago/.test(f)), res.fixes.join('\n'))

  const back = repairProgram(programOf(push), CATALOG, {
    ...INTERMEDIATE,
    pain_history: [{ name: 'Barbell Bench Press', weeks_ago: 4, severity: 3, areas: ['chest'], status: 'returning' }],
  })
  assert.ok(names(back).includes('Barbell Bench Press'))
})

test('acute calf pain swaps a run for low-impact cardio', () => {
  const res = repairProgram(programOf([cardio('Easy Run', { target_duration_seconds: 2400 }), S('Plank')]), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [flagged('Leg Press', { pain_areas: ['calf'] })],
  })
  const ride = res.program.weeks[0].days[0].exercises.find((e) => e.name === 'Steady-State Ride')
  assert.ok(ride, allNames(res).join(', '))
  assert.equal(ride.target_duration_seconds, 2400)
  assert.ok(!names(res).includes('Easy Run'))
})

test("pain on an athlete's own pick: area hits are left alone, the flagged exercise is not", () => {
  const prior = { days: [{ exercises: [{ name: 'Good Morning', athlete_edit: 'swapped in' }, { name: 'Romanian Deadlift', athlete_edit: 'added' }] }] }
  const res = repairProgram(programOf(LEG_DAY()), CATALOG, {
    ...INTERMEDIATE,
    prior_week_program: prior,
    exercise_performance: [flagged('Romanian Deadlift', { pain_areas: ['hamstring'] })],
  })
  const out = names(res)
  assert.ok(out.includes('Good Morning'), 'athlete-chosen exercise kept despite area')
  assert.ok(!out.includes('Romanian Deadlift'), 'the flagged exercise itself still goes')
})

test('pain guard never swaps two exercises in for the same replacement', () => {
  const res = repairProgram(programOf(LEG_DAY()), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [flagged('Romanian Deadlift', { pain_areas: ['hamstring'] })],
  })
  const out = names(res)
  assert.equal(new Set(out).size, out.length, out.join(', '))
})

test('arm exercises: classed as accessories, by library pattern not name', () => {
  assert.equal(classifyPattern({ name: 'Close-Grip Bench Press' }, catOf('Close-Grip Bench Press')), 'triceps')
  assert.equal(classifyTier({ name: 'Dumbbell Curl' }, catOf('Dumbbell Curl')), 'accessory')
  const day = [S('Barbell Bench Press'), S('Dumbbell Bench Press'), S('Close-Grip Bench Press'), S('Dumbbell Row'), S('Dumbbell Curl')]
  const res = repairProgram(programOf(day), CATALOG, INTERMEDIATE)
  assert.ok(names(res).includes('Close-Grip Bench Press'), 'not cut as a third horizontal push')
  const order = names(res)
  assert.ok(order.indexOf('Dumbbell Curl') > order.indexOf('Barbell Bench Press'))
})

test('elbow pain swaps elbow-heavy arm work for a kinder option', () => {
  const day = [S('Barbell Bench Press'), S('Dumbbell Row'), S('Skull Crusher')]
  const res = repairProgram(programOf(day), CATALOG, {
    ...INTERMEDIATE,
    exercise_performance: [flagged('Skull Crusher', { pain_areas: ['elbow'] })],
  })
  assert.ok(!names(res).includes('Skull Crusher'))
})

test('arm names without a library row still read as arm work', () => {
  assert.equal(classifyPattern({ name: 'Overhead Triceps Extension' }), 'triceps')
  assert.equal(classifyPattern({ name: 'Close-Grip Bench Press' }), 'triceps')
  assert.equal(classifyPattern({ name: 'Leg Curl' }), 'hinge')
  assert.equal(classifyPattern({ name: 'Zottman Curl' }), 'biceps')
})

test('close-grip pulls are still pulls', () => {
  assert.equal(classifyPattern({ name: 'Close-Grip Lat Pulldown' }), 'vertical_pull')
  assert.equal(classifyPattern({ name: 'Close-Grip Seated Row' }), 'horizontal_pull')
  assert.equal(classifyPattern({ name: 'Close-Grip Push-Up' }), 'triceps')
})
