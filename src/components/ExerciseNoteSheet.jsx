import { useEffect, useRef, useState } from 'react'
import { NOTE_MAX_LENGTH } from '../lib/notes'
import {
  DEFAULT_PAIN_SEVERITY,
  PAIN_AREA_GROUPS,
  PAIN_SEVERITIES,
  cleanPainAreas,
  cleanPainSeverity,
} from '../lib/painAreas'

/**
 * Bottom sheet for the athlete's note on one exercise: free-form text for
 * their trainer plus an optional "pain / discomfort" flag (drives the AI
 * swap/skip, and shows highlighted to a coach).
 *
 * With pain ticked the athlete can say how bad (Mild / Moderate / Sharp)
 * and where (joints / muscles). Mild keeps the exercise next week, lighter;
 * moderate or sharp swaps it and protects that area for a few weeks.
 *
 * onSave({ note, isPain, painSeverity, painAreas }) and onDelete() must throw on failure (with a
 * user-facing message) — the sheet then stays open and shows the error.
 */
export default function ExerciseNoteSheet({
  exerciseName,
  initialNote = '',
  initialPain = false,
  initialSeverity = null,
  initialAreas = [],
  hasNote = false,
  saving = false,
  onSave,
  onDelete,
  onClose,
}) {
  const [draft, setDraft] = useState(initialNote)
  const [isPain, setIsPain] = useState(initialPain)
  const [severity, setSeverity] = useState(
    cleanPainSeverity(initialSeverity) ?? DEFAULT_PAIN_SEVERITY,
  )
  const [areas, setAreas] = useState(() => cleanPainAreas(initialAreas))
  const [error, setError] = useState(null)
  const textareaRef = useRef(null)

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    textareaRef.current?.focus()
    function onKey(e) {
      if (e.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const trimmed = draft.trim()
  const canSave = !saving && (trimmed.length > 0 || isPain || hasNote)

  function toggleArea(key) {
    setAreas((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : prev.length >= 6
          ? prev
          : cleanPainAreas([...prev, key]),
    )
  }

  async function run(fn) {
    setError(null)
    try {
      await fn()
      onClose()
    } catch (err) {
      setError(err?.message || 'Could not save note — try again')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label="Close note"
        onClick={onClose}
        className="absolute inset-0 bg-black/50"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="exercise-note-title"
        className="relative max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-lg border border-orange-dim/40 bg-surface px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
      >
        <h2 id="exercise-note-title" className="font-display text-lg font-semibold text-ink">
          {hasNote ? 'Edit note' : 'Add note'}
          <span className="block text-sm font-normal text-muted">{exerciseName}</span>
        </h2>

        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, NOTE_MAX_LENGTH))}
          maxLength={NOTE_MAX_LENGTH}
          rows={4}
          placeholder="Any notes for your trainer — pain, rep adjustments, etc."
          aria-label="Note for your trainer"
          className="mt-3 w-full rounded border border-orange-dim/50 bg-bg px-3 py-2 text-base text-ink placeholder:text-muted focus:border-orange focus:outline-none focus:ring-1 focus:ring-orange"
        />
        <div className="mt-1 text-right font-mono text-xs text-muted">
          {draft.length}/{NOTE_MAX_LENGTH}
        </div>

        <label className="mt-1 flex min-h-11 cursor-pointer items-start gap-3 rounded px-1 py-2">
          <input
            type="checkbox"
            checked={isPain}
            onChange={(e) => setIsPain(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-orange"
          />
          <span className="text-sm text-ink">
            This was pain / discomfort
            <span className="block text-xs text-muted">
              Flags it for your trainer and adjusts next week. Not medical
              advice.
            </span>
          </span>
        </label>

        {isPain ? (
          <div className="mt-1 space-y-3 rounded border border-danger/30 bg-bg px-3 py-3">
            <fieldset>
              <legend className="text-sm font-medium text-ink">How bad?</legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {PAIN_SEVERITIES.map((s) => {
                  const on = severity === s.value
                  return (
                    <button
                      key={s.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSeverity(s.value)}
                      className={[
                        'min-h-11 rounded border px-2 py-1.5 text-left',
                        on
                          ? 'border-danger bg-danger-bg text-ink'
                          : 'border-orange-dim/40 text-muted hover:border-orange-dim',
                      ].join(' ')}
                    >
                      <span className="block text-sm font-medium">{s.label}</span>
                      <span className="block text-[11px] leading-tight">{s.hint}</span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted">
                {severity === 1
                  ? 'Next week keeps this exercise, a bit lighter.'
                  : 'Next week swaps this exercise and goes easy on that area for a few weeks, then brings it back gradually.'}
                {severity === 3
                  ? ' Sharp pain that doesn’t settle is worth getting checked.'
                  : ''}
              </p>
            </fieldset>

            <fieldset>
              <legend className="text-sm font-medium text-ink">
                Where? <span className="font-normal text-muted">(optional)</span>
              </legend>
              {PAIN_AREA_GROUPS.map((group) => (
                <div key={group.label} className="mt-2">
                  <div className="text-[11px] uppercase tracking-wide text-muted">
                    {group.label}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {group.areas.map((a) => {
                      const on = areas.includes(a.key)
                      return (
                        <button
                          key={a.key}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleArea(a.key)}
                          className={[
                            'min-h-9 rounded-full border px-3 text-sm',
                            on
                              ? 'border-danger bg-danger-bg text-ink'
                              : 'border-orange-dim/40 text-muted hover:border-orange-dim',
                          ].join(' ')}
                        >
                          {a.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </fieldset>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        ) : null}

        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            disabled={!canSave}
            onClick={() =>
              run(() =>
                onSave({
                  note: draft,
                  isPain,
                  painSeverity: isPain ? severity : null,
                  painAreas: isPain ? areas : [],
                }),
              )
            }
            className="min-h-11 w-full rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save note'}
          </button>
          <div className="flex gap-2">
            {hasNote ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => run(onDelete)}
                className="min-h-11 flex-1 rounded border border-danger/40 text-sm font-medium text-danger hover:bg-danger-bg disabled:opacity-60"
              >
                Remove note
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 flex-1 rounded text-sm text-muted hover:bg-surface-alt hover:text-ink"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
