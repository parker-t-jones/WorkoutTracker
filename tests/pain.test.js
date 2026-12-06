// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// src/lib uses Vite-style extensionless imports; resolve them as .js here.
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

const { collectPainFlags, painHistoryFromFlags } = await import('../src/lib/painHistory.js')
const { buildPriorWeekAdaptation, decideExerciseAdaptation, resolvePainSubstitutions } =
  await import('../src/lib/adapt.js')
const { cleanPainAreas, painDetailLabel, PAIN_AREA_KEYS } = await import('../src/lib/painAreas.js')
const { ALL_AREAS } = await import('../supabase/functions/generate-program/sessionRules.ts')
import { readFileSync } from 'node:fs'

const RDL = { id: 'rdl', name: 'Romanian Deadlift', movement_pattern: 'hinge', modality: 'strength' }
const BENCH = { id: 'bench', name: 'Barbell Bench Press', movement_pattern: 'horizontal_push', modality: 'strength' }

/** byWeek with one workout per week; each week lists [weId, exercise]. */
function weeks(spec) {
  const byWeek = new Map()
  for (const [week, rows] of Object.entries(spec)) {
    byWeek.set(Number(week), {
      workouts: [
        {
          workout: { day_number: 1, focus: 'x' },
          exercises: rows.map(([id, ex]) => ({
            id,
            exercise_id: ex.id,
            exercise: ex,
            sets: 3,
            reps: '8',
            weight_guidance: 'RPE 7',
          })),
        },
      ],
    })
  }
  return byWeek
}
const painNote = (weId, severity, areas = [], note = 'hurt') => ({
  workout_exercise_id: weId,
  note,
  is_pain: true,
  pain_severity: severity,
  pain_areas: areas,
})
const historyAt = (spec, notes, currentWeek, logs = []) =>
  painHistoryFromFlags(collectPainFlags({ byWeek: weeks(spec), exerciseNotes: notes, logs, currentWeek }))

test('area keys match across app, SQL and rules', () => {
  assert.deepEqual([...PAIN_AREA_KEYS].sort(), [...ALL_AREAS].sort())
  const sql = readFileSync(new URL('../supabase/2026-12-pain-detail.sql', import.meta.url), 'utf8')
  const inSql = [...sql.match(/array\[([\s\S]*?)\]::text\[\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
  assert.deepEqual(inSql.sort(), [...ALL_AREAS].sort())
  assert.deepEqual(cleanPainAreas(['Quad', 'knee', 'bogus', 'knee']), ['knee', 'quad'])
  assert.equal(painDetailLabel(3, ['knee', 'calf']), 'Sharp · Knee, Calf')
  assert.equal(painDetailLabel(null, []), '')
})

test('moderate: protected for 2 weeks, then returning, then gone', () => {
  const spec = { 1: [['a', RDL]], 2: [['b', BENCH]], 3: [['c', BENCH]], 4: [['d', BENCH]] }
  const notes = [painNote('a', 2, ['hamstring'])]
  assert.deepEqual(historyAt(spec, notes, 1), [], 'last week is left to exercise_performance')
  assert.equal(historyAt(spec, notes, 2)[0].status, 'protected')
  assert.equal(historyAt(spec, notes, 3)[0].status, 'returning')
  assert.deepEqual(historyAt(spec, notes, 4), [])
  assert.deepEqual(historyAt(spec, notes, 2)[0].areas, ['hamstring'])
})

test('sharp: protected for 3 weeks; mild: no cooldown unless it repeats', () => {
  const spec = { 1: [['a', RDL]], 2: [['b', RDL]], 3: [['c', BENCH]], 4: [['d', BENCH]] }
  const sharp = [painNote('a', 3)]
  assert.equal(historyAt(spec, sharp, 3)[0].status, 'protected')
  assert.equal(historyAt(spec, sharp, 4)[0].status, 'returning')

  assert.deepEqual(historyAt(spec, [painNote('a', 1)], 2), [], 'one mild flag')
  const twice = historyAt(spec, [painNote('a', 1), painNote('b', 1)], 3)
  assert.equal(twice.length, 1)
  assert.equal(twice[0].severity, 2, 'mild twice running counts as moderate')
  assert.equal(twice[0].status, 'protected')
})

test('a newer flag replaces an older one; legacy log flags count as moderate', () => {
  const spec = { 1: [['a', RDL]], 2: [['b', RDL]], 3: [['c', BENCH]] }
  const h = historyAt(spec, [painNote('a', 3), painNote('b', 1)], 3)
  assert.equal(h.length, 0, 'newest flag (mild, 2 weeks ago) wins and has no cooldown')
  const legacy = historyAt(spec, [], 3, [{ workout_exercise_id: 'b', pain_flag: true, pain_note: 'tweak' }])
  assert.equal(legacy[0].severity, 2)
  assert.equal(legacy[0].note, 'tweak')
})

test('decisions: mild keeps it lighter, repeated mild or sharp swaps it', () => {
  assert.equal(decideExerciseAdaptation({ completionRate: 1, painFlagged: true, painSeverity: 1 }).decision, 'reduce_volume')
  assert.equal(
    decideExerciseAdaptation({ completionRate: 1, painFlagged: true, painSeverity: 1, mildLastTimeToo: true }).decision,
    'substitute',
  )
  assert.equal(decideExerciseAdaptation({ completionRate: 1, painFlagged: true, painSeverity: 3 }).decision, 'substitute')
  assert.equal(decideExerciseAdaptation({ completionRate: 1, painFlagged: true }).decision, 'substitute', 'no severity = moderate')
})

test('adaptation rows carry severity/areas, and mild rows are not sent for substitution', () => {
  const spec = weeks({ 2: [['b', RDL], ['c', BENCH]] })
  const flags = collectPainFlags({ byWeek: weeks({ 1: [['a', BENCH]], 2: [['c', BENCH]] }), exerciseNotes: [painNote('a', 1), painNote('c', 1)], currentWeek: 2 })
  const out = buildPriorWeekAdaptation({
    weekNumber: 2,
    weekWorkouts: spec.get(2).workouts,
    logs: [],
    exerciseNotes: [painNote('b', 1, ['hamstring']), painNote('c', 1)],
    earlierPainFlags: flags,
  })
  const rdl = out.exercise_performance.find((r) => r.name === 'Romanian Deadlift')
  const bench = out.exercise_performance.find((r) => r.name === 'Barbell Bench Press')
  assert.equal(rdl.decision, 'reduce_volume')
  assert.equal(rdl.pain_severity, 1)
  assert.deepEqual(rdl.pain_areas, ['hamstring'])
  assert.equal(bench.decision, 'substitute', 'bench was mild last week too')

  const resolved = resolvePainSubstitutions(out.decisions, new Map(), 'commercial gym')
  assert.equal(resolved.find((r) => r.name === 'Romanian Deadlift').decision, 'reduce_volume')
})
