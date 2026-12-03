/**
 * Warm-up rows: light cardio (movement_pattern 'cardio_warmup', e.g. Rower
 * Warm-up) and dynamic drills ('warmup_mobility', e.g. Leg Swings), seeded by
 * supabase/2026-12-warmups.sql and placed first in AI workouts by
 * generate-program. They're optional: they never decide whether a workout is
 * complete, never get adapted week to week, and don't count on the
 * leaderboard (week_score_for uses the same test).
 */

const WARMUP_PATTERNS = new Set(['cardio_warmup', 'warmup_mobility'])
const WARMUP_NAME_RE = /warm-?up/i

/** True for a workout_exercises row (with its joined exercise) that is a warm-up. */
export function isWarmupExercise(we) {
  const ex = we?.exercise ?? we
  if (!ex) return false
  return (
    WARMUP_PATTERNS.has(ex.movement_pattern) ||
    WARMUP_NAME_RE.test(String(ex.name ?? ''))
  )
}

/**
 * The rows that decide completion and progress: everything but warm-ups,
 * unless the workout is nothing but warm-ups.
 */
export function mainExercises(exercises) {
  const list = exercises ?? []
  const main = list.filter((we) => !isWarmupExercise(we))
  return main.length ? main : list
}

/**
 * Split an ordered workout into its leading warm-up block and the rest.
 * Only warm-ups at the very start are grouped; one placed later (an athlete
 * moved it) stays where it is.
 */
export function splitLeadingWarmup(exercises) {
  const list = exercises ?? []
  let i = 0
  while (i < list.length && isWarmupExercise(list[i])) i++
  if (i === list.length) return { warmup: [], rest: list }
  return { warmup: list.slice(0, i), rest: list.slice(i) }
}

/** Rough minutes for a warm-up block: cardio time + ~45 s per drill set. */
export function warmupMinutes(warmup) {
  let seconds = 0
  for (const we of warmup ?? []) {
    if (we?.exercise?.modality === 'cardio' || we?.modality === 'cardio') {
      seconds += Number(we.target_duration_seconds) || 300
    } else {
      seconds += 45 * (Number(we.sets) || 1)
    }
  }
  return Math.max(1, Math.round(seconds / 60))
}
