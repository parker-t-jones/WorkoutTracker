// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// src/lib uses Vite-style extensionless imports ('./intervals'); let Node
// resolve them as .js for these tests.
register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        try {
          return await next(specifier, context)
        } catch (err) {
          if (/^\\.\\.?\\//.test(specifier) && !/\\.[a-z]+$/i.test(specifier)) {
            return next(specifier + '.js', context)
          }
          throw err
        }
      }`),
)

const { isWarmupExercise, mainExercises, splitLeadingWarmup, warmupMinutes } = await import(
  '../src/lib/warmup.js'
)
const { buildPriorWeekAdaptation } = await import('../src/lib/adapt.js')
const { defaultsForAdd } = await import('../src/lib/workoutEditing.js')
const { ensureCardioWarmup, normalizeCardioExercise } = await import('../src/lib/cardioPrescription.js')

const ex = (name, movement_pattern, modality = 'strength') => ({
  id: `ex-${name}`,
  name,
  movement_pattern,
  modality,
  contraindication_tags: [],
})
const we = (id, exercise, extra = {}) => ({
  id,
  exercise_id: exercise.id,
  exercise,
  sets: 3,
  reps: '8',
  weight_guidance: 'RPE 7',
  notes: '',
  ...extra,
})

const ROWER = ex('Rower Warm-up', 'cardio_warmup', 'cardio')
const SWINGS = ex('Leg Swings', 'warmup_mobility')
const KNEE_HUGS = ex('Walking Knee Hugs', 'warmup_mobility')
const SQUAT = ex('Back Squat', 'squat')
const RDL = ex('Romanian Deadlift', 'hinge')

const workout = () => [
  we('w1', ROWER, { sets: 1, reps: '—', weight_guidance: 'easy', target_duration_seconds: 300 }),
  we('w2', SWINGS, { sets: 1, reps: '10/side', weight_guidance: 'bodyweight' }),
  we('w3', KNEE_HUGS, { sets: 1, reps: '8/side', weight_guidance: 'bodyweight' }),
  we('m1', SQUAT),
  we('m2', RDL),
]

test('isWarmupExercise: by movement pattern or warm-up name', () => {
  const [rower, swings, , squat] = workout()
  assert.equal(isWarmupExercise(rower), true)
  assert.equal(isWarmupExercise(swings), true)
  assert.equal(isWarmupExercise(squat), false)
  assert.equal(isWarmupExercise({ exercise: { name: 'Cardio Warm-up' } }), true)
  assert.equal(isWarmupExercise(null), false)
})

test('mainExercises drops warm-ups unless that is all there is', () => {
  assert.deepEqual(mainExercises(workout()).map((w) => w.id), ['m1', 'm2'])
  const onlyWarm = workout().slice(0, 2)
  assert.deepEqual(mainExercises(onlyWarm).map((w) => w.id), ['w1', 'w2'])
  assert.deepEqual(mainExercises(undefined), [])
})

test('splitLeadingWarmup groups only the leading block', () => {
  const list = workout()
  const { warmup, rest } = splitLeadingWarmup(list)
  assert.deepEqual(warmup.map((w) => w.id), ['w1', 'w2', 'w3'])
  assert.deepEqual(rest.map((w) => w.id), ['m1', 'm2'])

  const moved = [list[3], list[1], list[4]]
  assert.deepEqual(splitLeadingWarmup(moved).warmup, [])
  assert.equal(splitLeadingWarmup(list.slice(0, 2)).warmup.length, 0, 'all-warm-up workout is not grouped')
  assert.equal(warmupMinutes(list.slice(0, 3)), 7)
})

test('adaptation: skipped warm-ups are not graded; prior week shows the warm-up compactly', () => {
  const list = workout()
  const logs = [
    { id: 'l1', workout_exercise_id: 'm1', set_number: 1, actual_reps: 8, actual_weight: 100, rpe: 7 },
    { id: 'l2', workout_exercise_id: 'm1', set_number: 2, actual_reps: 8, actual_weight: 100 },
    { id: 'l3', workout_exercise_id: 'm1', set_number: 3, actual_reps: 8, actual_weight: 100 },
  ]
  const out = buildPriorWeekAdaptation({
    weekNumber: 1,
    weekWorkouts: [{ workout: { day_number: 1, focus: 'Lower' }, exercises: list }],
    logs,
  })
  assert.deepEqual(out.exercise_performance.map((r) => r.name).sort(), ['Back Squat', 'Romanian Deadlift'])
  const day = out.prior_week_program.days[0]
  assert.deepEqual(day.warmup, { cardio: 'Rower Warm-up', cardio_minutes: 5, drills: ['Leg Swings', 'Walking Knee Hugs'] })
  assert.deepEqual(day.exercises.map((e) => e.name), ['Back Squat', 'Romanian Deadlift'])
})

test('adaptation: a warm-up drill flagged as painful is reported (and marked warmup)', () => {
  const list = workout()
  const out = buildPriorWeekAdaptation({
    weekNumber: 1,
    weekWorkouts: [{ workout: { day_number: 1, focus: 'Lower' }, exercises: list }],
    logs: [],
    exerciseNotes: [{ workout_exercise_id: 'w2', note: 'hip pinch', is_pain: true }],
  })
  const row = out.exercise_performance.find((r) => r.name === 'Leg Swings')
  assert.ok(row, 'painful drill reaches the model')
  assert.equal(row.warmup, true)
  assert.equal(row.decision, 'substitute')
  assert.ok(!out.exercise_performance.some((r) => r.name === 'Walking Knee Hugs'))
  assert.ok(!out.prior_week_program.days[0].exercises.some((e) => e.name === 'Leg Swings'))
})

test('athlete adding a drill gets 1 × 10 bodyweight', () => {
  const row = defaultsForAdd({ ...SWINGS, id: 'x' }, workout())
  assert.equal(row.sets, 1)
  assert.equal(row.reps, '10')
  assert.equal(row.weight_guidance, 'bodyweight')
})

test('cardio normalization: machine warm-ups default to 5 easy minutes, not 3 miles', () => {
  const row = normalizeCardioExercise({ name: 'Rower Warm-up', modality: 'cardio' }, ROWER, 'mi')
  assert.equal(row.target_duration_seconds, 300)
  assert.equal(row.target_distance, null)
  assert.equal(row.weight_guidance, 'easy')
  assert.equal(row.is_interval, false)

  const day = {
    exercises: [
      { name: 'Rower Warm-up', modality: 'cardio', target_duration_seconds: 300 },
      { name: 'Interval Row', modality: 'cardio', is_interval: true },
    ],
  }
  ensureCardioWarmup(day, 'mi')
  assert.deepEqual(day.exercises.map((e) => e.name), ['Rower Warm-up', 'Interval Row'], 'no second warm-up')
})
