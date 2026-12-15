import { useState } from 'react'
import {
  signIn,
  signUp,
  requestPasswordReset,
  updatePassword,
} from '../lib/auth'

const ROLES = [
  {
    id: 'athlete',
    label: 'Sign in as an Athlete',
    hint: 'Train, log, and track your program.',
  },
  {
    id: 'coach',
    label: 'Sign in as a Coach',
    hint: 'Manage athletes and their programs.',
  },
]

export default function AuthScreen({
  mode: initialMode = 'login',
  onAuthed,
  selectedRole = null,
  onSelectRole,
  onBackToRoles,
  roleDenied = false,
  onUseDifferentAccount,
  onCancel,
  notice = null,
  /** 'success' (default) or 'error' styling for `notice`. */
  noticeTone = 'success',
  /** Invite mode: the coach's name from the invite (user_metadata.coach_name). */
  inviterName = null,
  /** Signs in as the read-only demo; hidden when not provided (demo not configured). */
  onTryDemo = null,
}) {
  // login | signup | forgot | recovery | invite (recovery's form, for a
  // coach invite link: the invited account has no password yet)
  const [mode, setMode] = useState(initialMode)
  const setsPassword = mode === 'recovery' || mode === 'invite'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [info, setInfo] = useState(noticeTone === 'error' ? null : notice)
  const [noticeError, setNoticeError] = useState(noticeTone === 'error' ? notice : null)
  const [busy, setBusy] = useState(false)
  // Recovery: show confirmation and wait for "Continue" so it's actually seen.
  const [passwordUpdated, setPasswordUpdated] = useState(false)
  const [demoBusy, setDemoBusy] = useState(false)
  const [demoError, setDemoError] = useState(null)

  async function handleTryDemo() {
    if (!onTryDemo || demoBusy) return
    setDemoBusy(true)
    setDemoError(null)
    try {
      await onTryDemo()
    } catch (err) {
      console.error(err)
      setDemoError('Couldn’t open the demo — try again in a moment.')
      setDemoBusy(false)
    }
  }

  const demoSection = onTryDemo ? (
    <div className="mt-8 border-t border-orange-dim/30 pt-6">
      <button
        type="button"
        onClick={handleTryDemo}
        disabled={demoBusy}
        className="w-full rounded border border-dashed border-orange-dim/60 bg-surface px-4 py-4 text-left hover:border-orange disabled:opacity-60"
      >
        <div className="font-display text-lg font-semibold tracking-tight">
          {demoBusy ? 'Opening the demo…' : 'Try the demo'}
        </div>
        <div className="mt-1 text-sm text-muted">
          Look around a sample account with six weeks of training — no sign-up.
        </div>
      </button>
      {demoError ? (
        <p role="alert" className="mt-2 rounded bg-danger-bg px-3 py-2 text-sm text-danger">
          {demoError}
        </p>
      ) : null}
    </div>
  ) : null

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setInfo(null)
    setNoticeError(null)

    try {
      if (mode === 'login') {
        await signIn({ email, password })
        onAuthed?.()
      } else if (mode === 'signup') {
        const data = await signUp({ email, password })
        if (!data.session) {
          setInfo('Check your email to confirm your account, then sign in.')
          setMode('login')
        } else {
          onAuthed?.()
        }
      } else if (mode === 'forgot') {
        await requestPasswordReset(email)
        setInfo('Password reset email sent. Check your inbox.')
      } else if (setsPassword) {
        if (password !== confirm) {
          setError('Passwords do not match')
          return
        }
        await updatePassword(password)
        setPasswordUpdated(true)
      }
    } catch (err) {
      setError(err.message || 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const showLanding = !setsPassword && (roleDenied || !selectedRole)

  if (showLanding) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <header className="mb-8">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Workout Tracker
          </h1>
          <p className="mt-2 text-sm text-muted">
            Choose how you want to sign in.
          </p>
        </header>

        {notice && !roleDenied ? (
          noticeTone === 'error' ? (
            <p
              role="alert"
              className="mb-6 rounded bg-danger-bg px-3 py-2 text-sm text-danger"
            >
              {notice}
            </p>
          ) : (
            <p
              role="status"
              className="mb-6 rounded border border-success-border/55 bg-surface-alt px-3 py-2 text-sm text-success"
            >
              {notice}
            </p>
          )
        ) : null}

        {roleDenied ? (
          <p
            role="alert"
            className="mb-6 rounded bg-danger-bg px-3 py-2 text-sm text-danger"
          >
            This account isn’t set up as a coach yet. Sign in as an Athlete,
            or use a different account.
          </p>
        ) : null}

        <div className="space-y-3">
          {ROLES.map((role) => (
            <button
              key={role.id}
              type="button"
              onClick={() => onSelectRole?.(role.id)}
              className="w-full rounded border border-orange-dim/50 bg-surface px-4 py-5 text-left hover:border-orange"
            >
              <div className="font-display text-lg font-semibold tracking-tight">
                {role.label}
              </div>
              <div className="mt-1 text-sm text-muted">{role.hint}</div>
            </button>
          ))}
        </div>

        {roleDenied && onUseDifferentAccount ? (
          <div className="mt-6 text-center text-sm text-muted">
            <button
              type="button"
              className="underline hover:text-ink"
              onClick={onUseDifferentAccount}
            >
              Use a different account
            </button>
          </div>
        ) : null}

        {roleDenied ? null : demoSection}
      </div>
    )
  }

  const title =
    mode === 'signup'
      ? 'Create account'
      : mode === 'forgot'
        ? 'Reset password'
        : mode === 'recovery'
          ? 'Set a new password'
          : mode === 'invite'
            ? 'Set your password'
            : 'Sign in'

  if (passwordUpdated) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <header className="mb-8">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {mode === 'invite' ? 'Password set' : 'Password updated'}
          </h1>
        </header>
        <p className="rounded border border-success-border/55 bg-surface-alt px-3 py-3 text-sm text-success">
          {mode === 'invite'
            ? 'Your password is saved — use it with this email to sign in next time.'
            : 'Your new password is saved and you’re signed in.'}
        </p>
        <button
          type="button"
          onClick={() => onAuthed?.()}
          className="mt-6 w-full rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim"
        >
          Continue
        </button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <header className="mb-8">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {title}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {mode === 'signup'
            ? 'Email and password — one account per person.'
            : mode === 'forgot'
              ? 'We’ll email you a reset link.'
              : mode === 'recovery'
                ? 'Choose a new password for your account.'
                : mode === 'invite'
                  ? `${inviterName ? `${inviterName} invited you` : 'You’ve been invited'} to Workout Tracker. Choose a password so you can sign in next time.`
                  : 'Sign in to see your program and logs.'}
        </p>
      </header>

      <form onSubmit={handleSubmit} className="space-y-4">
        {!setsPassword && (
          <label className="block space-y-1">
            <span className="text-sm font-medium">Email</span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded border border-orange-dim/50 bg-surface px-3 py-2 text-ink placeholder:text-muted"
            />
          </label>
        )}

        {(mode === 'login' || mode === 'signup' || setsPassword) && (
          <label className="block space-y-1">
            <span className="text-sm font-medium">
              {mode === 'recovery' ? 'New password' : 'Password'}
            </span>
            <input
              type="password"
              autoComplete={mode === 'signup' || setsPassword ? 'new-password' : 'current-password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded border border-orange-dim/50 bg-surface px-3 py-2 text-ink"
            />
          </label>
        )}

        {setsPassword && (
          <label className="block space-y-1">
            <span className="text-sm font-medium">Confirm password</span>
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={6}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="w-full rounded border border-orange-dim/50 bg-surface px-3 py-2 text-ink"
            />
          </label>
        )}

        {error || noticeError ? (
          <p
            role="alert"
            className="rounded bg-danger-bg px-3 py-2 text-sm text-danger"
          >
            {error || noticeError}
          </p>
        ) : null}

        {info ? (
          <p className="rounded border border-success-border/55 bg-surface-alt px-3 py-2 text-sm text-success">
            {info}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-orange py-3 text-sm font-medium text-on-orange hover:bg-orange-dim disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy
            ? 'Please wait…'
            : mode === 'signup'
              ? 'Sign up'
              : mode === 'forgot'
                ? 'Send reset link'
                : mode === 'recovery'
                  ? 'Update password'
                  : mode === 'invite'
                    ? 'Save password'
                    : 'Sign in'}
        </button>
      </form>

      <div className="mt-6 space-y-2 text-center text-sm text-muted">
        {!setsPassword && onBackToRoles ? (
          <div>
            <button
              type="button"
              className="underline hover:text-ink"
              onClick={() => {
                setMode('login')
                setError(null)
                setInfo(null)
                onBackToRoles()
              }}
            >
              ← Back
            </button>
          </div>
        ) : null}
        {mode === 'login' && (
          <>
            <button
              type="button"
              className="underline hover:text-ink"
              onClick={() => {
                setMode('forgot')
                setError(null)
                setInfo(null)
              }}
            >
              Forgot password?
            </button>
            <div>
              No account?{' '}
              <button
                type="button"
                className="underline hover:text-ink"
                onClick={() => {
                  setMode('signup')
                  setError(null)
                  setInfo(null)
                }}
              >
                Sign up
              </button>
            </div>
          </>
        )}
        {mode === 'signup' && (
          <button
            type="button"
            className="underline hover:text-ink"
            onClick={() => {
              setMode('login')
              setError(null)
              setInfo(null)
            }}
          >
            Already have an account? Sign in
          </button>
        )}
        {mode === 'login' && onTryDemo ? (
          <div>
            Just looking?{' '}
            <button
              type="button"
              className="underline hover:text-ink disabled:opacity-60"
              disabled={demoBusy}
              onClick={handleTryDemo}
            >
              {demoBusy ? 'Opening the demo…' : 'Try the demo'}
            </button>
            {demoError ? (
              <p role="alert" className="mt-2 text-danger">
                {demoError}
              </p>
            ) : null}
          </div>
        ) : null}
        {setsPassword && onCancel && (
          <button
            type="button"
            disabled={busy}
            className="underline hover:text-ink disabled:opacity-60"
            onClick={() => onCancel()}
          >
            Cancel and sign out
          </button>
        )}
        {mode === 'forgot' && (
          <button
            type="button"
            className="underline hover:text-ink"
            onClick={() => {
              setMode('login')
              setError(null)
              setInfo(null)
            }}
          >
            Back to sign in
          </button>
        )}
      </div>
    </div>
  )
}
