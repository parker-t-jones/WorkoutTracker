import { useState } from 'react'
import { LoaderCircle, Sparkles, UserCheck } from 'lucide-react'

/**
 * Training-side screens that come before a program exists (see
 * src/lib/trainingGate.js for which one shows):
 *   CoachInviteScreen  — "Coach X invited you" → Accept / Decline
 *   TrainingChoice     — choose (AI trainer vs. coach), waiting for an
 *                        invite, or no longer connected to a coach
 *   NoCoachNotice      — the same "no coach" options as a card above an
 *                        existing calendar
 * Nothing here calls the AI: picking the AI trainer only saves the choice;
 * onboarding (and the first generation) comes after.
 */

const primaryBtn =
  'w-full rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:cursor-not-allowed disabled:opacity-60'
const secondaryBtn =
  'w-full rounded border border-orange-dim/50 bg-surface py-3 text-sm font-medium text-ink hover:bg-surface-alt disabled:opacity-60'

function ErrorLine({ error }) {
  if (!error) return null
  return (
    <p role="alert" className="mt-3 rounded bg-danger-bg px-3 py-2 text-sm text-danger">
      {error}
    </p>
  )
}

function coachLabel(link) {
  return link.other_name || link.other_email || 'A coach'
}

export function CoachInviteScreen({ invites, profileName = '', onRespond }) {
  const [name, setName] = useState(profileName || '')
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)

  async function respond(link, accept) {
    if (busyId) return
    setBusyId(link.id)
    setError(null)
    try {
      await onRespond(link, accept, accept ? name : null)
    } catch (err) {
      setError(err?.message || 'Something went wrong — try again')
    } finally {
      setBusyId(null)
    }
  }

  const [first, ...others] = invites

  return (
    <div className="mx-auto max-w-lg px-4 py-8">
      <header className="mb-6">
        <p className="text-xs uppercase tracking-wide text-muted">Coach invite</p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight">
          {coachLabel(first)} invited you
        </h1>
        <p className="mt-2 text-sm text-muted">
          Accept to train under {coachLabel(first)}: they build your workouts,
          see what you log and can share exercise demos with you.
        </p>
      </header>

      <label className="block space-y-1">
        <span className="text-sm font-medium">Your name</span>
        <input
          type="text"
          autoComplete="name"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="How your coach will see you"
          className="w-full rounded border border-orange-dim/50 bg-surface px-3 py-2 text-ink placeholder:text-muted"
        />
      </label>

      {[first, ...others].map((link, i) => (
        <div
          key={link.id}
          className="mt-4 rounded border border-orange-dim/40 bg-surface px-4 py-4"
        >
          {i > 0 || others.length ? (
            <p className="mb-3 text-sm text-ink">
              <span className="font-medium">{coachLabel(link)}</span>
              {link.other_email && link.other_name ? (
                <span className="text-muted"> · {link.other_email}</span>
              ) : null}
            </p>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={Boolean(busyId) || !name.trim()}
              onClick={() => respond(link, true)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:opacity-60"
            >
              {busyId === link.id ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <UserCheck className="h-4 w-4" aria-hidden="true" />
              )}
              Accept
            </button>
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => respond(link, false)}
              className="flex-1 rounded bg-surface-alt py-3 text-sm text-muted ring-1 ring-orange-dim/40 hover:text-ink disabled:opacity-60"
            >
              Decline
            </button>
          </div>
        </div>
      ))}

      <ErrorLine error={error} />
    </div>
  )
}

/**
 * variant: 'choose' | 'waiting' | 'no-coach'
 * onChooseAi() saves training_mode 'ai' (→ onboarding);
 * onHaveCoach() → waiting; onCheckInvites() reloads coach links.
 */
export function TrainingChoice({
  variant,
  email,
  onChooseAi,
  onHaveCoach,
  onCheckInvites,
}) {
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [checked, setChecked] = useState(false)

  async function run(key, fn) {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      await fn()
      if (key === 'check') setChecked(true)
    } catch (err) {
      setError(err?.message || 'Something went wrong — try again')
    } finally {
      setBusy(null)
    }
  }

  if (variant === 'choose') {
    return (
      <div className="mx-auto max-w-lg px-4 py-8">
        <header className="mb-6">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            How do you want to train?
          </h1>
          <p className="mt-2 text-sm text-muted">You can change this later.</p>
        </header>
        <div className="space-y-3">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('ai', onChooseAi)}
            className="w-full rounded border border-orange-dim/50 bg-surface px-4 py-5 text-left hover:border-orange disabled:opacity-60"
          >
            <div className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
              <Sparkles className="h-5 w-5 text-orange" aria-hidden="true" />
              Use the AI trainer
            </div>
            <div className="mt-1 text-sm text-muted">
              Answer a few questions and get a program that adapts to your logs.
            </div>
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => run('coach', onHaveCoach)}
            className="w-full rounded border border-orange-dim/50 bg-surface px-4 py-5 text-left hover:border-orange disabled:opacity-60"
          >
            <div className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
              <UserCheck className="h-5 w-5 text-orange" aria-hidden="true" />
              I have a coach
            </div>
            <div className="mt-1 text-sm text-muted">
              Your coach builds your workouts in the app.
            </div>
          </button>
        </div>
        <ErrorLine error={error} />
      </div>
    )
  }

  const noCoach = variant === 'no-coach'
  return (
    <div className="mx-auto max-w-lg px-4 py-8">
      <header className="mb-6">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {noCoach ? 'You’re not connected to a coach' : 'Waiting for your coach'}
        </h1>
        <p className="mt-2 text-sm text-muted">
          Ask your coach to invite{' '}
          <span className="font-medium text-ink">{email || 'your account email'}</span>{' '}
          from their Athletes screen. Their invite shows up here.
        </p>
      </header>

      <div className="space-y-3">
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => run('check', onCheckInvites)}
          className={primaryBtn}
        >
          {busy === 'check' ? 'Checking…' : 'Check for an invite'}
        </button>
        {checked && !busy ? (
          <p role="status" className="text-center text-sm text-muted">
            No invite yet.
          </p>
        ) : null}
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => run('ai', onChooseAi)}
          className={secondaryBtn}
        >
          {busy === 'ai' ? 'Switching…' : 'Use the AI trainer instead'}
        </button>
      </div>
      <ErrorLine error={error} />
    </div>
  )
}

/** Card above an existing calendar when the athlete no longer has a coach. */
export function NoCoachNotice({ email, onChooseAi }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function chooseAi() {
    if (busy) return
    const ok = window.confirm(
      'Switch to the AI trainer? It will plan your next weeks from your logs.',
    )
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await onChooseAi()
    } catch (err) {
      setError(err?.message || 'Could not switch — try again')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-6 rounded border border-orange-dim/40 bg-surface px-3 py-3">
      <p className="text-sm font-medium text-ink">You’re not connected to a coach</p>
      <p className="mt-1 text-sm text-muted">
        Wait for a new invite to {email || 'your email'}, or switch to the AI
        trainer.
      </p>
      <button
        type="button"
        onClick={chooseAi}
        disabled={busy}
        className="mt-3 rounded bg-orange px-3 py-2 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:opacity-60"
      >
        {busy ? 'Switching…' : 'Use the AI trainer'}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
