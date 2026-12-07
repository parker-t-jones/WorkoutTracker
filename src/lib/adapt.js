import { countLoggedWorkSplits, workSplitNumbers } from './intervals'
import { athleteEditSummary } from './workoutEditing'
import { isWarmupExercise } from './warmup'
import { cleanPainAreas, cleanPainSeverity } from './painAreas'
import { wasMildWeekBefore } from './painHistory'

/**
 * @typedef {'substitute' | 'skip' | 'progress' | 'hold' | 'reduce_volume'} AdaptDecision
 */

/**
 * Decide progression for one exercise from prior-week metrics.
 * Pain flag is checked first (hard safety override) — concrete swap vs skip
 * is resolved later via the vetted substitutions table.
 */
export function decideExerciseAdaptation({
  completionRate,
  avgRpe,
  painFlagged,
  /** 1 mild · 2 moderate · 3 sharp; null/undefined = not given (moderate) */
  painSeverity = null,
  /** this exercise was also flagged mild the week before */
  mildLastTimeToo = false,
  modality = 'strength',
  intervalHitRate = null,
  lateSplitFade = false,
}) {
  if (painFlagged && Number(painSeverity) === 1 && !mildLastTimeToo) {
    return {
      decision: 'reduce_volume',
      reason:
        'Mild discomfort last week — keep it, ~10% lighter and one fewer set; it gets swapped if it comes back.',
    }
  }
  if (painFlagged) {
    return {
      decision: 'substitute',
      reason:
        Number(painSeverity) === 1
          ? 'Mild discomfort two weeks running — swapping it for now.'
          : Number(painSeverity) === 3
            ? 'Sharp pain last week — swapping it; it comes back gradually in a few weeks.'
            : 'Flagged pain / discomfort last week — resolving vetted substitute.',
    }
  }

  const rate = Number(completionRate) || 0
  const rpe = avgRpe == null ? null : Number(avgRpe)
  const isCardio = modality === 'cardio'

  // Interval cardio: use split pace adherence when available.
  if (isCardio && intervalHitRate != null) {
    const hit = Number(intervalHitRate) || 0
    if (rate >= 0.9 && hit >= 0.75 && !lateSplitFade && (rpe == null || rpe <= 7.5)) {
      return {
        decision: 'progress',
        reason: `Hit ${Math.round(hit * 100)}% of target split paces — progress pace or add a rep.`,
      }
    }
    if (hit < 0.5 || lateSplitFade || (rate < 0.85 && rpe != null && rpe >= 8)) {
      return {
        decision: 'reduce_volume',
        reason: lateSplitFade
          ? 'Pace fell off in later splits — back off volume or ease target pace.'
          : `Split targets mostly missed (${Math.round(hit * 100)}% hit) — reduce interval demand.`,
      }
    }
    return {
      decision: 'hold',
      reason: `Hold interval structure (split hit ${Math.round(hit * 100)}%).`,
    }
  }

  if (rate >= 0.9 && (rpe == null || rpe <= 7.5)) {
    return {
      decision: 'progress',
      reason: isCardio
        ? rpe == null
          ? `High completion (${Math.round(rate * 100)}%) — bump duration/distance slightly.`
          : `High completion (${Math.round(rate * 100)}%) with moderate RPE ${formatRpe(rpe)} — bump duration/distance slightly.`
        : rpe == null
          ? `High completion (${Math.round(rate * 100)}%) — bump load slightly.`
          : `High completion (${Math.round(rate * 100)}%) with moderate RPE ${formatRpe(rpe)} — bump load slightly.`,
    }
  }

  if (rate < 0.85 && rpe != null && rpe >= 8) {
    return {
      decision: 'reduce_volume',
      reason: isCardio
        ? `Missed volume (${Math.round(rate * 100)}%) and high RPE ${formatRpe(rpe)} — shorten session before cutting intensity.`
        : `Missed volume (${Math.round(rate * 100)}% sets) and high RPE ${formatRpe(rpe)} — fewer sets before cutting weight.`,
    }
  }

  if (rate < 0.85 || (rpe != null && rpe >= 8)) {
    const parts = []
    if (rate < 0.85) parts.push(`completion ${Math.round(rate * 100)}%`)
    if (rpe != null && rpe >= 8) parts.push(`RPE ${formatRpe(rpe)}`)
    return {
      decision: 'hold',
      reason: `Hold steady (${parts.join(', ')}).`,
    }
  }

  return {
    decision: 'hold',
    reason: isCardio
      ? 'Hold steady — no strong signal to change duration/distance.'
      : 'Hold steady — no strong signal to change load.',
  }
}

function formatRpe(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

/** Which equipment_required values a user's onboarding equipment_access allows. */
export function equipmentAllowedForAccess(equipmentAccess) {
  const key = String(equipmentAccess || '')
    .toLowerCase()
    .trim()
  const map = {
    'commercial gym': [
      'barbell',
      'dumbbell',
      'bodyweight',
      'machine',
      'cable',
      'kettlebell',
      'bands',
      'bike',
      'pool',
      'rower',
    ],
    'home gym': [
      'barbell',
      'dumbbell',
      'bodyweight',
      'kettlebell',
      'bands',
      'bike',
      'rower',
    ],
    'dumbbells only': ['dumbbell', 'bodyweight', 'bands', 'kettlebell'],
    'bodyweight only': ['bodyweight'],
  }
  return new Set(map[key] ?? ['bodyweight', 'dumbbell', 'barbell'])
}

export function tagsOverlap(a = [], b = []) {
  const setB = new Set(b ?? [])
  return (a ?? []).some((t) => setB.has(t))
}

/**
 * True when the substitute still carries every contraindication on the
 * primary (no risk relief). Used instead of raw overlap so e.g. Back Squat
 * (knee + lower back) → Goblet Squat (knee only) remains valid, while
 * Pull-Up → Lat Pulldown (both only high_shoulder_strain) is rejected.
 */
export function substituteRetainsAllPrimaryTags(primaryTags = [], subTags = []) {
  const primary = primaryTags ?? []
  if (primary.length === 0) return false
  const setSub = new Set(subTags ?? [])
  return primary.every((t) => setSub.has(t))
}

export function reasonTagDisplay(reasonTag, primaryTags = []) {
  if (reasonTag === 'lower_joint_strain') {
    if (primaryTags.includes('high_knee_strain')) return 'reduced knee strain'
    if (primaryTags.includes('high_lower_back_load')) {
      return 'reduced lower-back load'
    }
    if (primaryTags.includes('high_shoulder_strain')) {
      return 'reduced shoulder strain'
    }
    if (primaryTags.includes('high_wrist_strain')) return 'reduced wrist strain'
    return 'reduced joint strain'
  }
  if (reasonTag === 'equipment_alt') return 'equipment alternative'
  if (reasonTag === 'similar_pattern') return 'similar movement pattern'
  if (reasonTag === 'controlled_load') return 'more controllable load'
  return reasonTag?.replaceAll('_', ' ') ?? 'vetted substitute'
}

/**
 * Pick the best vetted substitute for a pain-flagged primary exercise.
 * Candidates must not share contraindication tags with the primary, and must
 * fit the user's equipment_access. Returns null when nothing is safe.
 *
 * @param {object} primary - { id, name, contraindication_tags, movement_pattern }
 * @param {Array} candidates - substitutions joined with substitute exercise, sorted by priority_rank
 * @param {string} equipmentAccess
 */
export function pickVettedSubstitute(primary, candidates, equipmentAccess) {
  const primaryTags = primary?.contraindication_tags ?? []
  const primaryModality = primary?.modality === 'cardio' ? 'cardio' : 'strength'
  const allowed = equipmentAllowedForAccess(equipmentAccess)

  const ranked = [...(candidates ?? [])].sort(
    (a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99),
  )

  for (const row of ranked) {
    const sub = row.substitute ?? row
    const subTags = sub.contraindication_tags ?? []
    // Drop candidates that still carry every primary risk tag (no relief).
    if (substituteRetainsAllPrimaryTags(primaryTags, subTags)) continue

    const subModality = sub.modality === 'cardio' ? 'cardio' : 'strength'
    // Keep cardio↔cardio and strength↔strength when modality is known.
    if (sub.modality != null && subModality !== primaryModality) continue

    const required = sub.equipment_required
    if (required && !allowed.has(required)) continue

    return {
      id: sub.id ?? row.substitute_exercise_id,
      name: sub.name,
      equipment_required: sub.equipment_required,
      contraindication_tags: subTags,
      modality: subModality,
      reason_tag: row.reason_tag,
      priority_rank: row.priority_rank,
    }
  }

  return null
}

/**
 * Enrich pain-flagged decisions with a concrete substitute_to or flip to skip.
 * @param {Array} decisions
 * @param {Map<string, Array>} substitutionsByPrimaryId - primary_exercise_id → candidate rows
 * @param {string} equipmentAccess
 */
export function resolvePainSubstitutions(
  decisions,
  substitutionsByPrimaryId,
  equipmentAccess,
) {
  return (decisions ?? []).map((row) => {
    // Only swaps: a mild flag keeps the exercise (decision reduce_volume).
    if (row.decision !== 'substitute') return row

    const primaryTags = row.contraindication_tags ?? []
    const candidates =
      (row.exercise_id && substitutionsByPrimaryId?.get(row.exercise_id)) ||
      []

    const picked = pickVettedSubstitute(
      {
        id: row.exercise_id,
        name: row.name,
        contraindication_tags: primaryTags,
        movement_pattern: row.movement_pattern,
        modality: row.modality,
      },
      candidates,
      equipmentAccess,
    )

    if (picked) {
      const why = reasonTagDisplay(picked.reason_tag, primaryTags)
      return {
        ...row,
        decision: 'substitute',
        substitute_to: picked.name,
        substitute_reason_tag: picked.reason_tag,
        reason: `Swapped to ${picked.name} — ${why}`,
      }
    }

    const pattern = row.movement_pattern?.replaceAll('_', ' ') || 'This movement'
    const patternLabel =
      pattern.charAt(0).toUpperCase() + pattern.slice(1)
    return {
      ...row,
      decision: 'skip',
      substitute_to: null,
      substitute_reason_tag: null,
      reason: `${patternLabel} skipped this week — no safe substitute available, will reassess`,
    }
  })
}

function toDateKey(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Monday 00:00 local for the calendar week containing `from`. */
export function startOfWeekMonday(from = new Date()) {
  const d = new Date(from)
  d.setHours(0, 0, 0, 0)
  const day = d.getDay() // 0 Sun
  const diff = day === 0 ? -6 : 1 - day
  d.setDate(d.getDate() + diff)
  return d
}

export function addDays(date, n) {
  const d = new Date(date)
  d.setDate(d.getDate() + n)
  return d
}

/**
 * Calendar visibility window: from the start of the current calendar week
 * forward with no fixed end date. Newly generated weeks are scheduled from
 * the end of the prior week (often beyond today+7), so a capped lookahead
 * would hide valid data.
 */
export function filterScheduledForCalendar(scheduledWorkouts, from = new Date()) {
  const startKey = toDateKey(startOfWeekMonday(from))
  return (scheduledWorkouts ?? [])
    .filter((sw) => sw.date >= startKey)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * History window: everything before the current calendar week (Monday).
 * Complements filterScheduledForCalendar so Upcoming and History do not overlap.
 */
export function filterScheduledForHistory(scheduledWorkouts, from = new Date()) {
  const startKey = toDateKey(startOfWeekMonday(from))
  return (scheduledWorkouts ?? [])
    .filter((sw) => sw.date < startKey)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
}

/** @deprecated use filterScheduledForCalendar — kept as alias */
export function filterScheduledToHorizon(scheduledWorkouts, from = new Date()) {
  return filterScheduledForCalendar(scheduledWorkouts, from)
}

/** @deprecated horizon end is no longer capped; start is current-week Monday */
export function calendarHorizonRange(from = new Date()) {
  const start = startOfWeekMonday(from)
  return { startKey: toDateKey(start), endKey: null }
}

/**
 * Build week index from loaded program data.
 * @returns {Map<number, { weekNumber, workouts, scheduled, exercises }>}
 */
export function groupByWeekNumber(scheduledWorkouts, workoutsById, workoutDetails) {
  const byWeek = new Map()

  for (const sw of scheduledWorkouts ?? []) {
    const workout = workoutsById[sw.workout_id] ?? workoutDetails[sw.workout_id]?.workout
    if (!workout) continue
    const wn = workout.week_number
    if (!byWeek.has(wn)) {
      byWeek.set(wn, {
        weekNumber: wn,
        scheduled: [],
        workoutIds: new Set(),
      })
    }
    const entry = byWeek.get(wn)
    entry.scheduled.push(sw)
    entry.workoutIds.add(sw.workout_id)
  }

  for (const entry of byWeek.values()) {
    entry.workouts = [...entry.workoutIds].map((id) => ({
      workout: workoutsById[id] ?? workoutDetails[id]?.workout,
      exercises: workoutDetails[id]?.exercises ?? [],
    }))
  }

  return byWeek
}

export function maxWeekNumber(byWeek) {
  if (!byWeek?.size) return 0
  return Math.max(...byWeek.keys())
}

/**
 * Ready for next week when max week has no successor and is fully completed
 * or its last scheduled date has passed.
 */
export function canGenerateNextWeek(
  scheduledWorkouts,
  workoutsById,
  workoutDetails,
  today = new Date(),
) {
  const byWeek = groupByWeekNumber(scheduledWorkouts, workoutsById, workoutDetails)
  const maxWeek = maxWeekNumber(byWeek)
  if (!maxWeek) return { ready: false, maxWeek: 0, nextWeek: 1 }

  if (byWeek.has(maxWeek + 1)) {
    return { ready: false, maxWeek, nextWeek: maxWeek + 1 }
  }

  const week = byWeek.get(maxWeek)
  const allCompleted = week.scheduled.every((sw) => sw.status === 'completed')
  const lastDate = week.scheduled
    .map((sw) => sw.date)
    .sort()
    .at(-1)
  const todayKey = toDateKey(today)
  const datesPassed = lastDate != null && todayKey > lastDate

  return {
    ready: allCompleted || datesPassed,
    maxWeek,
    nextWeek: maxWeek + 1,
    allCompleted,
    datesPassed,
  }
}

/** Compare logged pace "m:ss" against target pace string; true if within ~5%. */
function paceWithinTarget(actualPace, targetPace) {
  if (!actualPace || !targetPace) return null
  const parse = (p) => {
    const m = String(p).match(/(\d+)\s*:\s*(\d+)/)
    if (!m) return null
    return Number(m[1]) * 60 + Number(m[2])
  }
  const a = parse(actualPace)
  const t = parse(targetPace)
  if (a == null || t == null || t <= 0) return null
  return a <= t * 1.05
}

function analyzeIntervalSplits(we, weLogs, logSplits) {
  const targets = Array.isArray(we.target_splits) ? we.target_splits : []
  if (!we.is_interval) {
    return { intervalHitRate: null, lateSplitFade: false, splitsLogged: 0 }
  }
  const parentIds = new Set(weLogs.map((l) => l.id))
  const splits = (logSplits ?? [])
    .filter((s) => parentIds.has(s.log_id))
    .sort((a, b) => a.split_number - b.split_number)
  if (targets.length === 0) {
    // No per-split targets: split 1..sets are all work bouts.
    return {
      intervalHitRate: null,
      lateSplitFade: false,
      splitsLogged: countLoggedWorkSplits(we, splits),
      splitsPrescribed: workSplitNumbers(we).size,
    }
  }

  let hits = 0
  let compared = 0
  const half = Math.ceil(targets.length / 2)
  let earlyHits = 0
  let earlyN = 0
  let lateHits = 0
  let lateN = 0

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]
    const logged = splits.find((s) => s.split_number === i + 1)
    if (!logged) continue
    const ok = paceWithinTarget(logged.pace, target.target_pace)
    if (ok == null) continue
    compared += 1
    if (ok) hits += 1
    if (i < half) {
      earlyN += 1
      if (ok) earlyHits += 1
    } else {
      lateN += 1
      if (ok) lateHits += 1
    }
  }

  const intervalHitRate = compared > 0 ? hits / compared : null
  const earlyRate = earlyN > 0 ? earlyHits / earlyN : null
  const lateRate = lateN > 0 ? lateHits / lateN : null
  const lateSplitFade =
    earlyRate != null &&
    lateRate != null &&
    earlyRate >= 0.7 &&
    lateRate <= earlyRate - 0.35

  // Completion counts work bouts only; recovery rows are optional to log.
  // split_number still indexes the full targets array (see intervals.js).
  return {
    intervalHitRate,
    lateSplitFade,
    splitsLogged: countLoggedWorkSplits(we, splits),
    splitsPrescribed: workSplitNumbers(we).size,
  }
}

/**
 * Aggregate prior-week logs into per-exercise performance + decisions.
 *
 * Pain comes from either source: legacy/synced logs.pain_flag (+ pain_note)
 * or exercise_notes.is_pain. Free-form exercise_notes text is passed through
 * as athlete_notes so the model can read it.
 */
export function buildPriorWeekAdaptation({
  weekNumber,
  weekWorkouts,
  logs,
  logSplits = [],
  exerciseNotes = [],
  /** collectPainFlags() output — lets a repeated mild flag escalate */
  earlierPainFlags = [],
}) {
  /** @type {Map<string, object>} */
  const byExercise = new Map()
  const noteByWe = new Map(
    (exerciseNotes ?? []).map((n) => [n.workout_exercise_id, n]),
  )

  const priorDays = []

  for (const { workout, exercises } of weekWorkouts) {
    if (!workout) continue
    const dayExercises = []
    // The day's warm-up, in the compact form generate-program writes
    // (warm-up rows aren't progressed or graded; the model writes a fresh one).
    const warmup = { cardio: null, cardio_minutes: null, drills: [] }

    for (const we of exercises ?? []) {
      const name = we.exercise?.name ?? 'Exercise'
      const exerciseId = we.exercise_id
      const key = exerciseId || name
      const modality =
        we.exercise?.modality === 'cardio' ? 'cardio' : 'strength'
      const prescribedSets = Number(we.sets) || 0
      const weLogs = (logs ?? []).filter((l) => l.workout_exercise_id === we.id)
      const isWarm = isWarmupExercise(we)
      if (isWarm) {
        if (modality === 'cardio' && !warmup.cardio) {
          warmup.cardio = name
          warmup.cardio_minutes =
            we.target_duration_seconds != null
              ? Math.round(Number(we.target_duration_seconds) / 60)
              : null
        } else if (modality !== 'cardio') {
          warmup.drills.push(name)
        }
        // Only a warm-up the athlete flagged or wrote about reaches the
        // performance summary (so a painful drill gets dropped); skipping
        // the warm-up must not read as "skip / reduce volume".
        const note = noteByWe.get(we.id)
        if (!weLogs.some((l) => l.pain_flag) && !note?.is_pain && !note?.note) {
          continue
        }
      }
      const intervalMeta = analyzeIntervalSplits(we, weLogs, logSplits)

      let unitsPrescribed = prescribedSets
      let unitsLogged = weLogs.length
      if (modality === 'cardio') {
        if (we.is_interval) {
          unitsPrescribed = intervalMeta.splitsPrescribed || prescribedSets || 1
          unitsLogged = intervalMeta.splitsLogged
        } else {
          unitsPrescribed = 1
          unitsLogged = weLogs.some(
            (l) =>
              l.actual_duration_seconds != null || l.actual_distance != null,
          )
            ? 1
            : 0
        }
      }

      const rpes = weLogs.map((l) => l.rpe).filter((r) => r != null)
      const weights = weLogs
        .slice()
        .sort((a, b) => a.set_number - b.set_number)
        .map((l) => (l.actual_weight != null ? Number(l.actual_weight) : null))
        .filter((w) => w != null)
      const distances = weLogs
        .map((l) =>
          l.actual_distance != null ? Number(l.actual_distance) : null,
        )
        .filter((d) => d != null)
      const durations = weLogs
        .map((l) =>
          l.actual_duration_seconds != null
            ? Number(l.actual_duration_seconds)
            : null,
        )
        .filter((d) => d != null)
      const painLogs = weLogs.filter((l) => l.pain_flag)
      const athleteNote = noteByWe.get(we.id) ?? null
      const noteText = athleteNote?.note ? String(athleteNote.note) : null
      const noteIsPain = Boolean(athleteNote?.is_pain)
      const painNote =
        painLogs.find((l) => l.pain_note)?.pain_note ??
        (noteIsPain ? noteText : null)

      if (!byExercise.has(key)) {
        byExercise.set(key, {
          exercise_id: exerciseId,
          name,
          modality,
          is_interval: Boolean(we.is_interval),
          movement_pattern: we.exercise?.movement_pattern ?? null,
          contraindication_tags: we.exercise?.contraindication_tags ?? [],
          equipment_required: we.exercise?.equipment_required ?? null,
          sets_prescribed: 0,
          sets_logged: 0,
          rpeSum: 0,
          rpeCount: 0,
          weights: [],
          distances: [],
          durations: [],
          intervalHitSum: 0,
          intervalHitCount: 0,
          lateSplitFade: false,
          pain_flagged: false,
          pain_note: null,
          pain_severity: null,
          pain_areas: [],
          athlete_notes: [],
          athlete_edits: [],
          sample_reps: we.reps,
          sample_weight_guidance: we.weight_guidance,
          sample_sets: prescribedSets,
          sample_duration: we.target_duration_seconds ?? null,
          sample_distance: we.target_distance ?? null,
          sample_distance_unit: we.distance_unit ?? null,
          sample_splits: we.target_splits ?? null,
          is_warmup: isWarm,
        })
      }

      const agg = byExercise.get(key)
      agg.sets_prescribed += unitsPrescribed
      agg.sets_logged += unitsLogged
      for (const r of rpes) {
        agg.rpeSum += Number(r)
        agg.rpeCount += 1
      }
      agg.weights.push(...weights)
      agg.distances.push(...distances)
      agg.durations.push(...durations)
      if (intervalMeta.intervalHitRate != null) {
        agg.intervalHitSum += intervalMeta.intervalHitRate
        agg.intervalHitCount += 1
      }
      if (intervalMeta.lateSplitFade) agg.lateSplitFade = true
      if (painLogs.length || noteIsPain) {
        agg.pain_flagged = true
        if (painNote) agg.pain_note = painNote
        // Worst severity wins; a legacy log flag without a note is moderate.
        const sev = noteIsPain ? (cleanPainSeverity(athleteNote.pain_severity) ?? 2) : 2
        agg.pain_severity = Math.max(agg.pain_severity ?? 0, sev)
        if (noteIsPain) {
          agg.pain_areas = cleanPainAreas([
            ...agg.pain_areas,
            ...(athleteNote.pain_areas ?? []),
          ])
        }
      }
      if (noteText) {
        agg.athlete_notes.push({ note: noteText, is_pain: noteIsPain })
      }
      // AI-trainer athletes can swap / add exercises and change set counts
      // (workout_exercises.athlete_edits). Completion above is already
      // measured against the edited sets; this tells the model why.
      const editText = athleteEditSummary(we)
      if (editText && !agg.athlete_edits.includes(editText)) {
        agg.athlete_edits.push(editText)
      }

      if (isWarm) continue
      dayExercises.push({
        name,
        sets: prescribedSets,
        reps: String(we.reps ?? ''),
        weight_guidance: we.weight_guidance ?? '',
        notes: we.notes ?? '',
        modality,
        is_interval: Boolean(we.is_interval),
        target_duration_seconds: we.target_duration_seconds ?? null,
        target_distance: we.target_distance ?? null,
        distance_unit: we.distance_unit ?? null,
        target_splits: we.target_splits ?? null,
        athlete_note: noteText,
        athlete_note_is_pain: noteIsPain,
        athlete_edit: editText,
      })
    }

    priorDays.push({
      day_number: workout.day_number,
      focus: workout.focus,
      ...(warmup.cardio || warmup.drills.length ? { warmup } : {}),
      exercises: dayExercises,
    })
  }

  const decisions = []
  const exercise_performance = []

  for (const agg of byExercise.values()) {
    const completion_rate =
      agg.sets_prescribed > 0 ? agg.sets_logged / agg.sets_prescribed : 0
    const avg_rpe =
      agg.rpeCount > 0 ? agg.rpeSum / agg.rpeCount : null
    const firstLoad = agg.weights[0] ?? null
    const lastLoad = agg.weights.length
      ? agg.weights[agg.weights.length - 1]
      : null
    const load_trend =
      firstLoad != null && lastLoad != null ? lastLoad - firstLoad : null
    const interval_hit_rate =
      agg.intervalHitCount > 0
        ? agg.intervalHitSum / agg.intervalHitCount
        : null

    const { decision, reason } = decideExerciseAdaptation({
      completionRate: completion_rate,
      avgRpe: avg_rpe,
      painFlagged: agg.pain_flagged,
      painSeverity: agg.pain_severity,
      mildLastTimeToo: wasMildWeekBefore(earlierPainFlags, agg.exercise_id ?? agg.name.toLowerCase(), 1),
      modality: agg.modality,
      intervalHitRate: agg.is_interval ? interval_hit_rate : null,
      lateSplitFade: agg.lateSplitFade,
    })

    const row = {
      exercise_id: agg.exercise_id,
      name: agg.name,
      modality: agg.modality,
      is_interval: agg.is_interval,
      movement_pattern: agg.movement_pattern,
      contraindication_tags: agg.contraindication_tags ?? [],
      equipment_required: agg.equipment_required,
      sets_prescribed: agg.sets_prescribed,
      sets_logged: agg.sets_logged,
      completion_rate: Math.round(completion_rate * 1000) / 1000,
      avg_rpe: avg_rpe != null ? Math.round(avg_rpe * 10) / 10 : null,
      load_trend,
      interval_hit_rate:
        interval_hit_rate != null
          ? Math.round(interval_hit_rate * 1000) / 1000
          : null,
      late_split_fade: agg.lateSplitFade,
      distance_trend:
        agg.distances.length >= 2
          ? agg.distances[agg.distances.length - 1] - agg.distances[0]
          : null,
      duration_trend:
        agg.durations.length >= 2
          ? agg.durations[agg.durations.length - 1] - agg.durations[0]
          : null,
      pain_flagged: agg.pain_flagged,
      pain_note: agg.pain_note,
      // How bad / where (sent only for flagged rows, to keep the prompt short).
      ...(agg.pain_flagged
        ? { pain_severity: agg.pain_severity, pain_areas: agg.pain_areas }
        : {}),
      // Free-form athlete feedback for the model ([] when none).
      athlete_notes: agg.athlete_notes,
      // Athlete's own edits to the prescription ([] when none).
      athlete_edits: agg.athlete_edits,
      decision,
      reason,
      prior_sets: agg.sample_sets,
      prior_reps: agg.sample_reps,
      prior_weight_guidance: agg.sample_weight_guidance,
      prior_duration_seconds: agg.sample_duration,
      prior_distance: agg.sample_distance,
      prior_distance_unit: agg.sample_distance_unit,
      prior_splits: agg.sample_splits,
      // A warm-up drill reaches here only when flagged — the model drops it.
      ...(agg.is_warmup ? { warmup: true } : {}),
    }

    decisions.push(row)
    exercise_performance.push(row)
  }

  decisions.sort((a, b) => {
    const order = {
      substitute: 0,
      skip: 0,
      reduce_volume: 1,
      progress: 2,
      hold: 3,
    }
    return (order[a.decision] ?? 9) - (order[b.decision] ?? 9)
  })

  const prior_week_program = {
    week_number: weekNumber,
    days: priorDays.sort((a, b) => a.day_number - b.day_number),
  }

  return { decisions, exercise_performance, prior_week_program }
}

/** Monday after the last scheduled date of a week (or next Monday if empty). */
export function mondayAfterLastScheduled(scheduledForWeek) {
  const last = (scheduledForWeek ?? [])
    .map((sw) => sw.date)
    .sort()
    .at(-1)
  if (!last) {
    const d = startOfWeekMonday(new Date())
    return addDays(d, 7)
  }
  const [y, m, day] = last.split('-').map(Number)
  const lastDate = new Date(y, m - 1, day)
  lastDate.setHours(0, 0, 0, 0)
  // Next calendar Monday strictly after lastDate's week
  const mondayOfLast = startOfWeekMonday(lastDate)
  return addDays(mondayOfLast, 7)
}
