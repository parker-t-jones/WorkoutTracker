import { useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Minus,
  NotebookPen,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  exerciseRpe,
  exerciseHasPain,
  exercisePainNote,
  exerciseProgress,
  isCardioExercise,
  isExerciseFullyLogged,
} from '../lib/logging'
import {
  formatDistance,
  formatDuration,
  getDistanceUnit,
  getWeightUnit,
  roundWeight,
} from '../lib/units'
import { logWeightIn } from '../lib/progress'
import { formatDateKey } from '../lib/dates'
import { notesByWorkoutExercise } from '../lib/notes'
import { painDetailLabel } from '../lib/painAreas'
import {
  isWarmupExercise,
  mainExercises,
  splitLeadingWarmup,
  warmupMinutes,
} from '../lib/warmup'
import ExerciseNoteSheet from './ExerciseNoteSheet'
import ExercisePickerSheet from './ExercisePickerSheet'
import {
  MAX_SETS,
  clampSets,
  defaultsForAdd,
  reorderPatches,
  setsPatch,
  swapPatch,
} from '../lib/workoutEditing'

/** Optimistic rows added in edit mode until the insert returns. */
export function isPendingExercise(we) {
  return String(we?.id ?? '').startsWith('temp-')
}

const iconBtn =
  'flex h-11 w-11 items-center justify-center rounded bg-surface-alt text-ink hover:bg-ink/15 disabled:cursor-not-allowed disabled:opacity-40'

/**
 * Edit-mode controls for one exercise: swap, set stepper, move, remove.
 * Every control persists immediately (App applies it optimistically).
 */
function ExerciseEditBar({
  we,
  index,
  count,
  loggedCount,
  canReorder,
  onSwap,
  onSets,
  onMove,
  onRemove,
}) {
  const name = we.exercise?.name ?? 'exercise'
  const cardio = isCardioExercise(we)
  const pending = isPendingExercise(we)
  const sets = Number(we.sets) || 0
  const swapBlocked = loggedCount > 0
  const removeBlocked = loggedCount > 0 || count <= 1
  const hint = pending
    ? 'Saving…'
    : loggedCount > 0
      ? 'Sets are logged — it can’t be swapped or removed, and sets can’t go below what’s logged.'
      : count <= 1
        ? 'A workout needs at least one exercise.'
        : null

  return (
    <div className="mt-3 border-t border-orange-dim/40 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onSwap}
          disabled={pending || swapBlocked}
          className="flex min-h-11 items-center gap-1.5 rounded bg-surface-alt px-3 text-sm font-medium text-ink hover:bg-ink/15 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Swap ${name}`}
        >
          <ArrowLeftRight aria-hidden className="h-4 w-4" />
          Swap
        </button>

        {!cardio ? (
          <div className="flex items-center gap-1" role="group" aria-label={`Sets for ${name}`}>
            <button
              type="button"
              onClick={() => onSets(sets - 1)}
              disabled={pending || sets <= clampSets(1, loggedCount)}
              className={iconBtn}
              aria-label={`Remove a set from ${name}`}
            >
              <Minus aria-hidden className="h-4 w-4" />
            </button>
            <span
              className="min-w-[4.5rem] text-center font-mono text-sm tabular-nums text-ink"
              aria-live="polite"
            >
              {sets} {sets === 1 ? 'set' : 'sets'}
            </span>
            <button
              type="button"
              onClick={() => onSets(sets + 1)}
              disabled={pending || sets >= MAX_SETS}
              className={iconBtn}
              aria-label={`Add a set to ${name}`}
            >
              <Plus aria-hidden className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <div className="ml-auto flex items-center gap-1">
          {canReorder ? (
            <>
              <button
                type="button"
                onClick={() => onMove(-1)}
                disabled={pending || index === 0}
                className={iconBtn}
                aria-label={`Move ${name} up`}
              >
                <ChevronUp aria-hidden className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onMove(1)}
                disabled={pending || index >= count - 1}
                className={iconBtn}
                aria-label={`Move ${name} down`}
              >
                <ChevronDown aria-hidden className="h-4 w-4" />
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={onRemove}
            disabled={pending || removeBlocked}
            className={`${iconBtn} text-danger`}
            aria-label={`Remove ${name}`}
          >
            <Trash2 aria-hidden className="h-4 w-4" />
          </button>
        </div>
      </div>
      {hint ? <p className="mt-2 text-xs text-muted">{hint}</p> : null}
    </div>
  )
}

/**
 * The athlete's note for one exercise: exercise_notes row, else a legacy
 * logs.pain_flag / pain_note ("felt off") from before notes existed.
 */
function noteFor(we, notesMap, logs) {
  const row = notesMap.get(we.id) ?? null
  const logPain = exerciseHasPain(logs, we.id)
  const text = row?.note ?? (logPain ? exercisePainNote(logs, we.id) : null)
  return {
    text: text || null,
    isPain: Boolean(row?.is_pain) || logPain,
    exists: Boolean(row) || logPain,
    severity: row?.pain_severity ?? null,
    areas: row?.pain_areas ?? [],
  }
}

/** A button, or (read-only demo) the same chip as plain text. */
function Tappable({ readOnly, onClick, className, children, ...rest }) {
  if (readOnly) {
    return <span className={className}>{children}</span>
  }
  return (
    <button type="button" onClick={onClick} className={className} {...rest}>
      {children}
    </button>
  )
}

function NotePreview({ note }) {
  if (!note.exists) return null
  return (
    <p
      className={[
        'mt-2 flex items-start gap-1.5 text-xs',
        note.isPain ? 'text-danger' : 'text-muted',
      ].join(' ')}
    >
      {note.isPain ? (
        <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
      ) : (
        <NotebookPen aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
      )}
      <span className="line-clamp-2 break-words">
        {note.isPain
          ? `Pain${painDetailLabel(note.severity, note.areas) ? ` (${painDetailLabel(note.severity, note.areas)})` : ' / discomfort'}`
          : 'Note'}
        {note.text ? ` — ${note.text}` : ''}
      </span>
    </p>
  )
}

function warmupLabel(we) {
  if (isCardioExercise(we)) {
    const parts = []
    if (we.target_duration_seconds != null) {
      parts.push(formatDuration(we.target_duration_seconds))
    }
    if (we.target_distance != null) {
      parts.push(formatDistance(we.target_distance, we.distance_unit || 'mi'))
    }
    parts.push(we.weight_guidance || 'easy')
    return parts.join(' · ')
  }
  const sets = Number(we.sets) || 1
  return sets > 1 ? `${sets} × ${we.reps}` : String(we.reps ?? '')
}

/**
 * The leading warm-up rows as one compact checklist: tap the circle to log
 * an item as prescribed, tap it again to open the normal logger and edit.
 */
function WarmupBlock({
  warmup,
  logs,
  logSplits,
  notesMap,
  onQuickLog,
  onLogExercise,
  quickLoggingId,
  onOpenNote,
  renderExerciseExtras,
  readOnly = false,
}) {
  const doneCount = warmup.filter((we) =>
    isExerciseFullyLogged(we, logs, logSplits),
  ).length
  return (
    <section
      aria-labelledby="warmup-heading"
      className="mb-3 rounded border border-orange-dim/40 bg-surface px-3 py-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="warmup-heading" className="font-display font-medium">
          Warm-up
        </h2>
        <span className="font-mono text-xs tabular-nums text-muted">
          ~{warmupMinutes(warmup)} min · {doneCount}/{warmup.length} done
        </span>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        Easy cardio, then dynamic stretches. Doesn’t count toward finishing the
        workout.
      </p>
      <ul className="mt-1 divide-y divide-orange-dim/20">
        {warmup.map((we) => {
          const name = we.exercise?.name ?? 'Warm-up'
          const done = isExerciseFullyLogged(we, logs, logSplits)
          const pending = isPendingExercise(we)
          const saving = quickLoggingId === we.id
          const note = noteFor(we, notesMap, logs)
          return (
            <li key={we.id} className="flex items-start gap-3 py-2">
              {readOnly ? (
                <span
                  role="img"
                  aria-label={done ? `${name} done` : `${name} not done`}
                  className={[
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2',
                    done
                      ? 'border-success-border bg-surface-alt text-success'
                      : 'border-orange-dim/60 text-muted',
                  ].join(' ')}
                >
                  {done ? <Check aria-hidden className="h-5 w-5" /> : null}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={pending || quickLoggingId != null}
                  onClick={() =>
                    done || !onQuickLog ? onLogExercise(we.id) : onQuickLog(we)
                  }
                  aria-label={done ? `Edit ${name}` : `Mark ${name} done`}
                  className={[
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 disabled:opacity-60',
                    done
                      ? 'border-success-border bg-surface-alt text-success'
                      : 'border-orange-dim/60 text-muted hover:border-orange',
                  ].join(' ')}
                >
                  {done ? (
                    <Check aria-hidden className="h-5 w-5" />
                  ) : saving ? (
                    <span aria-hidden className="text-xs">…</span>
                  ) : null}
                </button>
              )}
              <div className="min-w-0 flex-1 pt-0.5">
                <div
                  className={[
                    'text-sm font-medium',
                    done ? 'text-muted line-through decoration-ink/30' : '',
                  ].join(' ')}
                >
                  {name}
                </div>
                <div className="text-xs text-muted">{warmupLabel(we)}</div>
                {we.notes ? (
                  <div className="text-xs text-muted">{we.notes}</div>
                ) : null}
                {renderExerciseExtras ? renderExerciseExtras(we) : null}
                <NotePreview note={note} />
              </div>
              {onOpenNote && !pending ? (
                <button
                  type="button"
                  onClick={() => onOpenNote(we.id)}
                  className={[
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded',
                    note.exists
                      ? 'bg-ink/15 text-ink ring-1 ring-ink/20'
                      : 'text-muted hover:bg-ink/10 hover:text-ink',
                  ].join(' ')}
                  aria-label={
                    note.exists ? `Edit note for ${name}` : `Add note for ${name}`
                  }
                >
                  <NotebookPen aria-hidden className="h-4 w-4" />
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function prescribeLabel(we) {
  if (isCardioExercise(we)) {
    if (we.is_interval) {
      const splits = Array.isArray(we.target_splits) ? we.target_splits : []
      const work = splits.filter((s) => (s.label || 'work') !== 'recovery')
      const n = work.length || we.sets || splits.length
      const sample = work[0] || splits[0]
      const parts = [`${n} work splits`]
      if (sample?.distance != null) {
        parts.push(
          formatDistance(sample.distance, sample.unit || we.distance_unit || 'mi'),
        )
      } else if (sample?.duration_seconds != null) {
        parts.push(formatDuration(sample.duration_seconds))
      }
      if (sample?.target_pace) {
        parts.push(`@ ${sample.target_pace}`)
      }
      if (we.weight_guidance) parts.push(we.weight_guidance)
      return parts.join(' · ')
    }
    const parts = []
    if (we.target_duration_seconds != null) {
      parts.push(formatDuration(we.target_duration_seconds))
    }
    if (we.target_distance != null) {
      parts.push(formatDistance(we.target_distance, we.distance_unit || 'mi'))
    }
    if (we.weight_guidance) parts.push(we.weight_guidance)
    return parts.join(' · ') || 'Cardio'
  }
  return `${we.sets} × ${we.reps} · ${we.weight_guidance}`
}

export default function WorkoutDetail({
  scheduled,
  logs,
  logSplits = [],
  onBack,
  backLabel = 'Calendar',
  onLogExercise,
  // One-tap "Done" for warm-up rows (App.handleQuickLogWarmup).
  onQuickLogWarmup = null,
  quickLoggingId = null,
  // Athlete notes (see ExerciseNoteSheet). onSaveNote/onDeleteNote throw on
  // failure so the sheet can stay open.
  exerciseNotes = [],
  onSaveNote = null,
  onDeleteNote = null,
  savingNoteId = null,
  onFinishWorkout,
  finishingWorkout = false,
  justCompleted,
  error,
  // Optional (we) => node rendered under each exercise's header, e.g. coach
  // demo media. Kept generic so coach mode can plug in without restructuring.
  renderExerciseExtras = null,
  // Athlete editing (AI-trainer athletes only — App decides). onEditWorkout
  // applies an op optimistically and rejects with a user-facing message.
  canEdit = false,
  onEditWorkout = null,
  exerciseLibrary = null,
  libraryError = null,
  onLoadLibrary = null,
  equipmentAllowed = null,
  // Public demo: everything is shown, nothing can be logged or changed.
  readOnly = false,
}) {
  const { workout, exercises, date, status } = scheduled
  const [noteOpenId, setNoteOpenId] = useState(null)
  const [editModeOn, setEditModeOn] = useState(false)
  const [picker, setPicker] = useState(null) // { mode: 'swap', weId } | { mode: 'add' }
  const [editError, setEditError] = useState(null)
  const editing = Boolean(canEdit && onEditWorkout && editModeOn)
  // sort_order exists once 2026-11-notes-and-editing.sql has run; wait for
  // a just-added exercise to save before moving anything around it.
  const canReorder =
    exercises.length > 1 &&
    exercises.every((we) => we.sort_order != null && !isPendingExercise(we))
  const excludeIds = useMemo(
    () => exercises.map((we) => we.exercise_id).filter(Boolean),
    [exercises],
  )
  const pickerExercise =
    picker?.mode === 'swap' ? exercises.find((we) => we.id === picker.weId) : null
  const [weightUnit] = useState(() => getWeightUnit())
  const notesMap = useMemo(
    () => notesByWorkoutExercise(exerciseNotes),
    [exerciseNotes],
  )
  const noteExercise =
    noteOpenId != null ? exercises.find((we) => we.id === noteOpenId) : null
  const openNote = noteExercise ? noteFor(noteExercise, notesMap, logs) : null

  // Warm-ups are optional: they don't count toward progress or completion.
  const countedExercises = mainExercises(exercises)
  let doneUnits = 0
  let totalUnits = 0
  for (const we of countedExercises) {
    const { done, total } = exerciseProgress(we, logs, logSplits)
    doneUnits += done
    totalUnits += total
  }
  const allDone =
    status === 'completed' ||
    countedExercises.every((we) => isExerciseFullyLogged(we, logs, logSplits))
  // Outside edit mode the leading warm-ups render as one checklist card; in
  // edit mode every row is a normal card so swap/sets/reorder still work.
  const { warmup, rest } = splitLeadingWarmup(exercises)
  const listed = editing ? exercises : rest
  const numberOf = new Map()
  for (const we of exercises) {
    if (!isWarmupExercise(we)) numberOf.set(we.id, numberOf.size + 1)
  }
  const exerciseIds = new Set(exercises.map((we) => we.id))
  const anyLogged = logs.some((l) => exerciseIds.has(l.workout_exercise_id))
  const canFinish =
    Boolean(onFinishWorkout) && status !== 'completed' && anyLogged && !editing

  function loggedCountFor(weId) {
    return logs.filter((l) => l.workout_exercise_id === weId).length
  }

  function runEdit(op) {
    if (!onEditWorkout) return
    setEditError(null)
    Promise.resolve(onEditWorkout({ workoutId: workout.id, ...op })).catch((err) => {
      setEditError(err?.message || 'Could not save the change — try again')
    })
  }

  function openPicker(next) {
    setEditError(null)
    setPicker(next)
    if (exerciseLibrary == null && onLoadLibrary) onLoadLibrary()
  }

  function handlePick(exercise) {
    const target = picker
    setPicker(null)
    if (!target) return
    if (target.mode === 'swap') {
      const we = exercises.find((e) => e.id === target.weId)
      if (!we) return
      runEdit({
        type: 'update',
        weId: we.id,
        patch: swapPatch(we, exercise),
        exercise,
      })
    } else {
      runEdit({
        type: 'add',
        row: {
          ...defaultsForAdd(exercise, exercises, getDistanceUnit()),
          workout_id: workout.id,
        },
        exercise,
      })
    }
  }

  function handleSets(we, next) {
    const sets = clampSets(next, loggedCountFor(we.id))
    if (sets === Number(we.sets)) return
    runEdit({ type: 'update', weId: we.id, patch: setsPatch(we, sets) })
  }

  function handleMove(index, delta) {
    const patches = reorderPatches(exercises, index, index + delta)
    if (patches.length) runEdit({ type: 'reorder', patches })
  }

  function handleRemove(we) {
    const name = we.exercise?.name ?? 'this exercise'
    const hasNote = notesMap.has(we.id)
    const ok = window.confirm(
      `Remove ${name} from this workout?${hasNote ? ' Your note on it will be deleted too.' : ''}`,
    )
    if (ok) runEdit({ type: 'remove', weId: we.id })
  }

  function handleFinish() {
    if (!onFinishWorkout || finishingWorkout) return
    const ok = window.confirm(
      'Finish this workout now? Unlogged sets will count as skipped.',
    )
    if (ok) onFinishWorkout()
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 mb-2 min-h-11 px-2 text-sm text-muted hover:text-ink"
      >
        ← {backLabel}
      </button>

      <header className="mb-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-sm text-muted">
            Week {workout.week_number} · Day {workout.day_number} · {formatDateKey(date)}
          </p>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {workout.focus}
          </h1>
          <p className="mt-2 font-mono text-xs text-muted">
            {doneUnits}/{totalUnits} logged
          </p>
        </div>
        {canEdit && onEditWorkout ? (
          editing ? (
            <button
              type="button"
              onClick={() => {
                setEditModeOn(false)
                setPicker(null)
              }}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded bg-orange px-3 text-sm font-medium text-on-orange hover:bg-orange-dim"
            >
              <Check aria-hidden className="h-4 w-4" />
              Done
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditError(null)
                setEditModeOn(true)
              }}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded border border-orange-dim/50 bg-surface px-3 text-sm font-medium text-ink hover:bg-surface-alt"
            >
              <Pencil aria-hidden className="h-4 w-4" />
              Edit workout
            </button>
          )
        ) : null}
      </header>

      {editing ? (
        <p className="mb-4 rounded bg-surface-alt px-3 py-2 text-sm text-muted">
          Swap exercises, change sets, reorder or add — changes save as you go.
        </p>
      ) : null}

      {editError ? (
        <p role="alert" className="mb-4 text-sm text-danger">
          {editError}
        </p>
      ) : null}

      {(justCompleted || allDone) && (
        <p className="mb-4 rounded border border-success-border/55 bg-surface-alt px-3 py-3 text-sm text-success">
          {readOnly
            ? 'Workout complete.'
            : 'Workout complete — nice work. Tap any item to edit.'}
        </p>
      )}

      {error ? (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {!editing && warmup.length ? (
        <WarmupBlock
          warmup={warmup}
          logs={logs}
          logSplits={logSplits}
          notesMap={notesMap}
          onQuickLog={onQuickLogWarmup}
          onLogExercise={onLogExercise}
          quickLoggingId={quickLoggingId}
          onOpenNote={onSaveNote && !readOnly ? setNoteOpenId : null}
          renderExerciseExtras={renderExerciseExtras}
          readOnly={readOnly}
        />
      ) : null}

      <ul className="space-y-3">
        {listed.map((we) => {
          const index = exercises.indexOf(we)
          const cardio = isCardioExercise(we)
          const { done, total } = exerciseProgress(we, logs, logSplits)
          const exerciseDone = isExerciseFullyLogged(we, logs, logSplits)
          const logged = logs
            .filter((l) => l.workout_exercise_id === we.id)
            .sort((a, b) => a.set_number - b.set_number)
          const rpe = exerciseRpe(logs, we.id)
          const note = noteFor(we, notesMap, logs)
          const parentIds = new Set(logged.map((l) => l.id))
          const splits = (logSplits ?? []).filter((s) =>
            parentIds.has(s.log_id),
          )

          return (
            <li
              key={we.id}
              className="rounded border border-orange-dim/40 bg-surface px-3 py-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-muted">
                    {numberOf.has(we.id)
                      ? `${cardio ? 'Cardio' : 'Exercise'} ${numberOf.get(we.id)}`
                      : 'Warm-up'}
                  </div>
                  <div className="font-display font-medium">
                    {we.exercise?.name ?? 'Exercise'}
                  </div>
                  <div className="mt-1 text-sm text-muted">
                    {prescribeLabel(we)}
                  </div>
                  {we.notes ? (
                    <div className="mt-1 text-sm text-muted">{we.notes}</div>
                  ) : null}
                  {renderExerciseExtras ? renderExerciseExtras(we) : null}
                  <NotePreview note={note} />
                  {logged.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      <div className="text-xs text-success/85">
                        Logged {done}/{total}
                        {cardio
                          ? we.is_interval
                            ? ' splits'
                            : ' session'
                          : ' sets'}
                      </div>
                      {!cardio ? (
                        <div className="flex flex-wrap gap-1.5">
                          {logged.slice(0, we.sets).map((l) => (
                            <Tappable
                              key={l.id}
                              readOnly={readOnly}
                              onClick={() =>
                                onLogExercise(we.id, { editLogId: l.id })
                              }
                              className="rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success hover:border-success-border hover:text-ink"
                              aria-label={`Edit set ${l.set_number}`}
                            >
                              #{l.set_number}: {l.actual_reps}
                              {l.actual_weight != null
                                ? `x${roundWeight(logWeightIn(l, weightUnit))}`
                                : ''}
                            </Tappable>
                          ))}
                        </div>
                      ) : we.is_interval ? (
                        <div className="flex flex-wrap gap-1.5">
                          {splits.map((s) => (
                            <Tappable
                              key={s.id}
                              readOnly={readOnly}
                              onClick={() => onLogExercise(we.id)}
                              className="rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success"
                            >
                              #{s.split_number}
                              {s.pace ? `: ${s.pace}` : ''}
                            </Tappable>
                          ))}
                        </div>
                      ) : logged[0] ? (
                        <Tappable
                          readOnly={readOnly}
                          onClick={() => onLogExercise(we.id)}
                          className="rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success"
                        >
                          {logged[0].actual_duration_seconds != null
                            ? formatDuration(logged[0].actual_duration_seconds)
                            : '—'}
                          {logged[0].actual_distance != null
                            ? ` · ${formatDistance(logged[0].actual_distance, logged[0].distance_unit || 'mi')}`
                            : ''}
                        </Tappable>
                      ) : null}
                      {readOnly ? (
                        rpe != null ? (
                          <div className="text-xs text-muted">RPE {rpe}</div>
                        ) : null
                      ) : exerciseDone ? (
                        <button
                          type="button"
                          onClick={() =>
                            onLogExercise(we.id, { showRpe: true })
                          }
                          className="text-xs text-muted hover:text-ink"
                        >
                          {rpe != null
                            ? `RPE ${rpe} · tap to change`
                            : 'Add RPE'}
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
                {editing || readOnly ? null : (
                <div className="flex w-[5.75rem] shrink-0 flex-col items-stretch gap-2">
                  <button
                    type="button"
                    disabled={isPendingExercise(we)}
                    onClick={() => onLogExercise(we.id)}
                    className="rounded bg-orange px-3 py-1.5 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:opacity-60"
                  >
                    {exerciseDone ? 'Edit' : done > 0 ? 'Continue' : 'Log'}
                  </button>
                  {onSaveNote && !isPendingExercise(we) ? (
                    <button
                      type="button"
                      onClick={() => setNoteOpenId(we.id)}
                      className={[
                        'flex min-h-11 items-center justify-center gap-1 rounded px-2 text-center text-xs font-medium',
                        note.exists
                          ? 'bg-ink/15 text-ink ring-1 ring-ink/20'
                          : 'bg-ink/10 text-muted hover:bg-ink/15 hover:text-ink',
                      ].join(' ')}
                      aria-label={
                        note.exists
                          ? `Edit note for ${we.exercise?.name ?? 'exercise'}`
                          : `Add note for ${we.exercise?.name ?? 'exercise'}`
                      }
                    >
                      <NotebookPen aria-hidden className="h-3.5 w-3.5 shrink-0" />
                      {note.exists ? 'Edit note' : 'Note'}
                    </button>
                  ) : null}
                </div>
                )}
              </div>

              {editing ? (
                <ExerciseEditBar
                  we={we}
                  index={index}
                  count={exercises.length}
                  loggedCount={logged.length}
                  canReorder={canReorder}
                  onSwap={() => openPicker({ mode: 'swap', weId: we.id })}
                  onSets={(next) => handleSets(we, next)}
                  onMove={(delta) => handleMove(index, delta)}
                  onRemove={() => handleRemove(we)}
                />
              ) : null}
            </li>
          )
        })}
      </ul>

      {editing ? (
        <button
          type="button"
          onClick={() => openPicker({ mode: 'add' })}
          className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded border border-dashed border-orange-dim/60 bg-surface text-sm font-medium text-ink hover:bg-surface-alt"
        >
          <Plus aria-hidden className="h-4 w-4" />
          Add exercise
        </button>
      ) : null}

      {editing && picker && (picker.mode === 'add' || pickerExercise) ? (
        <ExercisePickerSheet
          key={picker.mode === 'swap' ? picker.weId : 'add'}
          mode={picker.mode}
          current={
            picker.mode === 'swap'
              ? pickerExercise.exercise ?? {
                  id: pickerExercise.exercise_id,
                  name: 'this exercise',
                }
              : null
          }
          library={exerciseLibrary}
          libraryError={libraryError}
          onRetryLibrary={onLoadLibrary}
          excludeIds={excludeIds}
          equipmentAllowed={equipmentAllowed}
          onPick={handlePick}
          onClose={() => setPicker(null)}
        />
      ) : null}

      {noteExercise && onSaveNote ? (
        <ExerciseNoteSheet
          key={noteExercise.id}
          exerciseName={noteExercise.exercise?.name ?? 'Exercise'}
          initialNote={openNote.text ?? ''}
          initialPain={openNote.isPain}
          initialSeverity={openNote.severity}
          initialAreas={openNote.areas}
          hasNote={openNote.exists}
          saving={savingNoteId === noteExercise.id}
          onSave={(detail) =>
            onSaveNote({ workoutExerciseId: noteExercise.id, ...detail })
          }
          onDelete={() => onDeleteNote?.(noteExercise.id)}
          onClose={() => setNoteOpenId(null)}
        />
      ) : null}

      {canFinish ? (
        <button
          type="button"
          onClick={handleFinish}
          disabled={finishingWorkout}
          className="mt-6 w-full rounded border border-orange-dim/50 bg-surface py-4 text-base font-medium text-ink hover:bg-surface-alt disabled:opacity-60"
        >
          {finishingWorkout ? 'Finishing…' : 'Finish workout'}
        </button>
      ) : null}
    </div>
  )
}
