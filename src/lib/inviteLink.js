/**
 * Coach email invites — pure helpers (no Supabase import, so node tests can
 * load this file).
 *
 * Invite emails come from auth.admin.inviteUserByEmail() in the
 * invite-athlete Edge Function, with redirectTo = APP_URL/?invite=1.
 * Supabase verifies the token and redirects back with the session in the URL
 * hash (#access_token=…&type=invite) — the same implicit-flow handling
 * supabase-js already does for password-recovery links. supabase-js clears
 * the hash once it has read it, so src/lib/supabase.js captures the landing
 * URL before creating the client.
 */

function params(raw, lead) {
  const text = String(raw ?? '')
  return new URLSearchParams(text.startsWith(lead) ? text.slice(1) : text)
}

/**
 * What the page was opened with.
 * → { invite: boolean, error: string | null }
 * invite: ?invite=1 (our redirect) or #…type=invite (Supabase's redirect).
 * error:  a user-facing message when Supabase redirected with an error
 *         (expired / already-used link).
 */
export function parseAuthLanding(search = '', hash = '') {
  const q = params(search, '?')
  const h = params(hash, '#')
  const invite = q.get('invite') === '1' || h.get('type') === 'invite' || q.get('type') === 'invite'
  const errorCode = h.get('error_code') || q.get('error_code')
  const errorDesc = h.get('error_description') || q.get('error_description')
  const hasError = Boolean(errorCode || h.get('error') || q.get('error'))
  let error = null
  if (hasError) {
    const expired = /expired|invalid/i.test(`${errorCode ?? ''} ${errorDesc ?? ''}`)
    if (invite) {
      error = expired
        ? 'This invite link has expired or was already used. Ask your coach to send a new invite — or, if you already set a password, sign in.'
        : 'This invite link didn’t work. Ask your coach to send a new invite.'
    } else {
      error = expired
        ? 'That email link has expired or was already used. Request a new one.'
        : errorDesc || 'That email link didn’t work. Try again.'
    }
  }
  return { invite, error }
}

/** The current URL without ?invite=1 (and any leftover auth hash). */
export function stripInviteParams(href) {
  try {
    const url = new URL(href)
    url.searchParams.delete('invite')
    url.hash = ''
    return url.toString()
  } catch {
    return href
  }
}

/** Coach-side confirmation for a successful invite-athlete call. */
export function inviteResultMessage(result, fallbackEmail = '') {
  const email = result?.email || String(fallbackEmail).trim()
  if (result?.link_status === 'active') {
    return `${email} is already one of your athletes.`
  }
  switch (result?.status) {
    case 'invited_new':
      return `Invite sent to ${email} — they’ll get an email to join under you.`
    case 'resent':
      return `Invite re-sent to ${email} — they’ll get a new email to join under you.`
    case 'linked_existing':
      return `Invite sent to ${email}. They already have an account, so they’ll see it the next time they open the app.`
    default:
      return `Invite sent to ${email}.`
  }
}
