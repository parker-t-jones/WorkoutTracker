import { useMemo, useState } from 'react'
import { NotebookPen, TriangleAlert } from 'lucide-react'
import { formatDateKey } from '../../lib/dates'
import {
  exercisePainNote,
  exerciseHasPain,
  exerciseProgress,
  exerciseRpe,
  isCardioExercise,
} from '../../lib/logging'
import {
  formatDistance,
  formatDuration,
  getWeightUnit,
  roundWeight,
} from '../../lib/units'
import { logWeightIn } from '../../lib/progress'
import { useExerciseMedia } from '../../lib/useExerciseMedia'
import { notesByWorkoutExercise } from '../../lib/notes'
import { dumbbellInfo } from '../../lib/equipment'
import DemoMediaManager from './DemoMediaManager'
import { isWarmupExercise } from '../../lib/warmup'
import { painDetailLabel } from '../../lib/painAreas'

function prescription(we) {
  if (isCardioExercise(we)) {
    if (we.is_interval) {
      const splits = Array.isArray(we.target_splits) ? we.target_splits : []
      const work = splits.filter((s) => (s.label || 'work') !== 'recovery')
      const n = work.length || we.sets || splits.length
      const sample = work[0] || splits[0]
      const parts = [`${n} work splits`]
      if (sample?.distance != null) {
        parts.push(formatDistance(sample.distance, sample.unit || we.distance_unit || 'mi'))
      } else if (sample?.duration_seconds != null) {
        parts.push(formatDuration(sample.duration_seconds))
      }
      if (sample?.target_pace) parts.push(`@ ${sample.target_pace}`)
      if (we.weight_guidance) parts.push(we.weight_guidance)
      return parts.join(' · ')
    }
    const parts = []
    if (we.target_duration_seconds != null) parts.push(formatDuration(we.target_duration_seconds))
    if (we.target_distance != null) parts.push(formatDistance(we.target_distance, we.distance_unit || 'mi'))
    if (we.weight_guidance) parts.push(we.weight_guidance)
    return parts.join(' · ') || 'Cardio'
  }
  return `${we.sets} × ${we.reps} · ${we.weight_guidance}`
}

/** The athlete's note (read-only); pain notes are highlighted. */
function AthleteNote({ text, isPain, detail = '' }) {
  if (!text && !isPain) return null
  return (
    <div
      className={[
        'mt-2 rounded border px-3 py-2 text-sm',
        isPain
          ? 'border-danger/40 bg-danger-bg text-danger'
          : 'border-orange-dim/40 bg-surface-alt text-ink',
      ].join(' ')}
    >
      <div
        className={[
          'mb-0.5 flex items-center gap-1.5 text-xs font-medium',
          isPain ? 'text-danger' : 'text-muted',
        ].join(' ')}
      >
        {isPain ? (
          <TriangleAlert aria-hidden className="h-3.5 w-3.5" />
        ) : (
          <NotebookPen aria-hidden className="h-3.5 w-3.5" />
        )}
        {isPain
          ? `Athlete note · pain${detail ? ` · ${detail}` : ' / discomfort'}`
          : 'Athlete note'}
      </div>
      {text ? (
        <p className="whitespace-pre-wrap break-words">{text}</p>
      ) : (
        <p className="text-xs">Flagged without a note.</p>
      )}
    </div>
  )
}

/**
 * One athlete workout as their coach sees it: prescription, what the athlete
 * logged and noted (read-only), a demo media manager per exercise, and — when
 * onEdit is given — an "Edit workout" button into the coach WorkoutBuilder.
 */
export default function CoachWorkoutView({
  coachId,
  athleteName,
  scheduled,
  detail,
  logs,
  logSplits,
  exerciseNotes = [],
  onBack,
  onEdit = null,
}) {
  const [weightUnit] = useState(() => getWeightUnit())
  const notesMap = useMemo(
    () => notesByWorkoutExercise(exerciseNotes),
    [exerciseNotes],
  )
  const exercises = detail?.exercises ?? []
  const workout = detail?.workout
  const { media, loading, reload } = useExerciseMedia(exercises, { coachId })

  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <button type="button" onClick={onBack} className="mb-4 text-sm text-muted hover:text-ink">
        ← {athleteName || 'Athlete'}
      </button>

      <header className="mb-6">
        <p className="font-display text-sm text-muted">
          {athleteName ? `${athleteName} · ` : ''}
          {workout ? `Week ${workout.week_number} · Day ${workout.day_number} · ` : ''}
          {formatDateKey(scheduled.date)}
        </p>
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {workout?.focus ?? 'Workout'}
        </h1>
        <p className="mt-1 text-xs text-muted">
          {scheduled.status === 'completed' ? (
            <span className="text-success">Completed</span>
          ) : (
            'Not completed yet'
          )}
          {onEdit ? '' : ' · read-only'}
          {loading ? ' · loading demos…' : ''}
        </p>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="mt-3 min-h-11 w-full rounded border border-orange-dim/40 bg-surface py-2.5 text-sm font-medium text-ink hover:border-orange"
          >
            Edit workout
          </button>
        ) : null}
      </header>

      {!exercises.length ? (
        <p className="text-sm text-muted">No exercises in this workout.</p>
      ) : null}

      <ul className="space-y-3">
        {exercises.map((we) => {
          const cardio = isCardioExercise(we)
          const { done, total } = exerciseProgress(we, logs, logSplits)
          const logged = logs
            .filter((l) => l.workout_exercise_id === we.id)
            .sort((a, b) => a.set_number - b.set_number)
          const parentIds = new Set(logged.map((l) => l.id))
          const splits = (logSplits ?? [])
            .filter((s) => parentIds.has(s.log_id))
            .sort((a, b) => a.split_number - b.split_number)
          const rpe = exerciseRpe(logs, we.id)
          // exercise_notes row, else legacy logs.pain_flag / pain_note.
          const noteRow = notesMap.get(we.id)
          const logPain = exerciseHasPain(logs, we.id)
          const noteText =
            noteRow?.note ?? (logPain ? exercisePainNote(logs, we.id) : null)
          const notePain = Boolean(noteRow?.is_pain) || logPain
          const db = dumbbellInfo(we)
          const each = db.isDumbbell && !db.single ? ' each' : ''

          return (
            <li key={we.id} className="rounded border border-orange-dim/40 bg-surface px-3 py-3">
              <div className="text-xs text-muted">
                {isWarmupExercise(we)
                  ? 'Warm-up'
                  : `${cardio ? 'Cardio' : 'Exercise'} ${
                      exercises.filter((e) => !isWarmupExercise(e)).indexOf(we) + 1
                    }`}
              </div>
              <div className="font-display font-medium">{we.exercise?.name ?? 'Exercise'}</div>
              <div className="mt-1 text-sm text-muted">{prescription(we)}</div>
              {we.notes ? <div className="mt-1 text-sm text-muted">{we.notes}</div> : null}
              <AthleteNote
                text={noteText}
                isPain={notePain}
                detail={
                  noteRow?.is_pain
                    ? painDetailLabel(noteRow.pain_severity, noteRow.pain_areas)
                    : ''
                }
              />

              <div className="mt-2 space-y-1.5">
                <div className={['text-xs', done > 0 ? 'text-success/85' : 'text-muted'].join(' ')}>
                  Logged {done}/{total}
                  {cardio ? (we.is_interval ? ' splits' : ' session') : ' sets'}
                </div>
                {!cardio && logged.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {logged.map((l) => {
                      const w = logWeightIn(l, weightUnit)
                      return (
                        <span
                          key={l.id}
                          className="rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success"
                        >
                          #{l.set_number}: {l.actual_reps}
                          {w != null ? ` × ${roundWeight(w)} ${weightUnit}${each}` : ''}
                        </span>
                      )
                    })}
                  </div>
                ) : null}
                {cardio && we.is_interval && splits.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {splits.map((s) => (
                      <span
                        key={s.id}
                        className="rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success"
                      >
                        #{s.split_number}
                        {s.duration_seconds != null ? ` ${formatDuration(s.duration_seconds)}` : ''}
                        {s.pace ? ` · ${s.pace}` : ''}
                      </span>
                    ))}
                  </div>
                ) : null}
                {cardio && !we.is_interval && logged[0] ? (
                  <span className="inline-block rounded border border-success-border/55 bg-surface-alt px-2 py-1 font-mono text-xs tabular-nums text-success">
                    {logged[0].actual_duration_seconds != null
                      ? formatDuration(logged[0].actual_duration_seconds)
                      : '—'}
                    {logged[0].actual_distance != null
                      ? ` · ${formatDistance(logged[0].actual_distance, logged[0].distance_unit || 'mi')}`
                      : ''}
                  </span>
                ) : null}
                {rpe != null ? <div className="font-mono text-xs text-muted">RPE {rpe}</div> : null}
              </div>

              <DemoMediaManager
                coachId={coachId}
                workoutExercise={we}
                athleteName={athleteName}
                items={media[we.id] ?? []}
                onChanged={reload}
              />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
