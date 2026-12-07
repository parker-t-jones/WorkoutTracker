/**
 * Pain memory across weeks, for adaptive generation.
 *
 * A flag is an exercise the athlete marked as pain in a given week (an
 * exercise_notes row with is_pain, or a legacy logs.pain_flag). Severity:
 * 1 mild · 2 moderate (default when not given) · 3 sharp.
 *
 * Cooldown, counted in weeks after the flagged week:
 *   mild      0 — next week keeps it, lighter (adapt.js decision)
 *   moderate  2 — swapped out and its areas protected for 2 weeks
 *   sharp     3 — the same for 3 weeks
 * The first week after the cooldown it is "returning": the model brings it
 * back at reduced load. Mild on the same exercise two weeks running counts
 * as moderate. A newer flag on the same exercise replaces an older one.
 *
 * generate-program/sessionRules.ts enforces "protected" entries.
 */

import { cleanPainAreas, cleanPainSeverity } from './painAreas'

export const PAIN_LOOKBACK_WEEKS = 4
const COOLDOWN_WEEKS = { 1: 0, 2: 2, 3: 3 }
const NOTE_PREVIEW = 120

function exerciseKey(we) {
  return we?.exercise_id ?? we?.exercise?.id ?? String(we?.exercise?.name ?? '').toLowerCase()
}

/**
 * Every pain flag in the last `lookback` weeks, newest first.
 * byWeek: Map(weekNumber → { workouts: [{ workout, exercises }] }) as built
 * by groupByWeekNumber in program.js. currentWeek is the week just finished
 * (its flags get weeks_ago 1).
 */
export function collectPainFlags({
  byWeek,
  logs = [],
  exerciseNotes = [],
  currentWeek,
  lookback = PAIN_LOOKBACK_WEEKS,
}) {
  const noteByWe = new Map(
    (exerciseNotes ?? []).map((n) => [n.workout_exercise_id, n]),
  )
  const painLogByWe = new Map()
  for (const l of logs ?? []) {
    if (l?.pain_flag && !painLogByWe.has(l.workout_exercise_id)) {
      painLogByWe.set(l.workout_exercise_id, l)
    }
  }

  const flags = []
  for (let week = currentWeek; week > currentWeek - lookback; week--) {
    const entry = byWeek?.get?.(week)
    if (!entry) continue
    for (const { exercises } of entry.workouts ?? []) {
      for (const we of exercises ?? []) {
        const note = noteByWe.get(we.id)
        const log = painLogByWe.get(we.id)
        if (!note?.is_pain && !log) continue
        flags.push({
          key: exerciseKey(we),
          exercise_id: we.exercise_id ?? we.exercise?.id ?? null,
          name: we.exercise?.name ?? 'Exercise',
          weeks_ago: currentWeek - week + 1,
          severity: cleanPainSeverity(note?.pain_severity) ?? 2,
          areas: cleanPainAreas(note?.pain_areas),
          note: String(note?.is_pain ? note.note : log?.pain_note ?? '')
            .trim()
            .slice(0, NOTE_PREVIEW),
        })
      }
    }
  }
  flags.sort((a, b) => a.weeks_ago - b.weeks_ago)
  return flags
}

/** True when this exercise was flagged mild the week before `weeksAgo`. */
export function wasMildWeekBefore(flags, key, weeksAgo = 1) {
  return (flags ?? []).some(
    (f) => f.key === key && f.weeks_ago === weeksAgo + 1 && f.severity === 1,
  )
}

/**
 * Status per exercise (newest flag wins), for the model and the rule guard.
 * Entries with weeks_ago 1 are left out by default — last week's flags are
 * already in exercise_performance.
 */
export function painHistoryFromFlags(flags, { includeLastWeek = false } = {}) {
  const newest = new Map()
  for (const f of flags ?? []) {
    if (!newest.has(f.key)) newest.set(f.key, f)
  }
  const out = []
  for (const f of newest.values()) {
    let severity = f.severity
    if (severity === 1 && wasMildWeekBefore(flags, f.key, f.weeks_ago)) severity = 2
    const cooldown = COOLDOWN_WEEKS[severity] ?? 2
    const status =
      f.weeks_ago <= cooldown
        ? 'protected'
        : f.weeks_ago === cooldown + 1 && severity > 1
          ? 'returning'
          : null
    if (!status) continue
    if (f.weeks_ago === 1 && !includeLastWeek) continue
    out.push({
      name: f.name,
      weeks_ago: f.weeks_ago,
      severity,
      areas: f.areas,
      ...(f.note ? { note: f.note } : {}),
      status,
    })
  }
  return out
}
