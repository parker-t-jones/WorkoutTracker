/**
 * Which training-side screen an athlete gets (pure; see App.jsx).
 *
 * users.training_mode (2026-12-coach-invites.sql):
 *   'ai'      → AI trainer: onboarding, generate / next week
 *   'coached' → trains with a coach (invited, or accepted a coach). Stays
 *               'coached' after a link ends until they opt into the AI.
 *   null      → hasn't chosen yet
 *   undefined → column missing (migration not run): behave as before.
 *
 * Returns one of
 *   'coached'  active coach — the coach's calendar, no AI anywhere
 *   'invite'   pending invite and not an AI-trainer user — Accept / Decline
 *   'ai'       AI trainer (onboarding when there is no program yet)
 *   'no-coach' was coached, no coach now — opt into AI or wait for an invite
 *   'choose'   new self-signup — "Use the AI trainer" / "I have a coach"
 *   'waiting'  picked "I have a coach" — ask your coach to invite you
 *   'unknown'  coach links couldn't be loaded — no AI, no onboarding
 */
export function trainingGate({
  trainingMode,
  metaTrainingMode = null,
  links = [],
  hasProgram = false,
  awaitingCoach = false,
}) {
  const legacy = trainingMode === undefined
  if (links == null) {
    if (legacy || trainingMode === 'ai') return 'ai'
    return 'unknown'
  }
  const mine = links.filter((l) => l.role === 'athlete')
  if (mine.some((l) => l.status === 'active')) return 'coached'

  // Invited by email but the profile row predates the column / mode.
  const mode =
    trainingMode ?? (metaTrainingMode === 'coached' ? 'coached' : null)

  if (mine.some((l) => l.status === 'pending') && mode !== 'ai') {
    if (!legacy || !hasProgram) return 'invite'
  }
  if (legacy) return 'ai'
  if (mode === 'ai') return 'ai'
  if (mode === 'coached') return 'no-coach'
  // null: workouts from a former coach and no choice yet → treat as no coach.
  if (hasProgram) return 'no-coach'
  return awaitingCoach ? 'waiting' : 'choose'
}

/** Pending invites addressed to this athlete (newest first). */
export function pendingInvites(links) {
  return (links ?? []).filter((l) => l.role === 'athlete' && l.status === 'pending')
}
