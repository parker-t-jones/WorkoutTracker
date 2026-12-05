/**
 * Public read-only demo (portfolio link) — pure helpers, no Supabase import,
 * so node tests can load this file.
 *
 * VITE_DEMO_EMAIL / VITE_DEMO_PASSWORD are baked into the bundle on purpose:
 * anyone may sign in as the demo. That is only acceptable because the
 * database refuses every write from it (supabase/2026-12-demo-mode.sql) and
 * the Edge Functions refuse it too. With either variable unset the feature
 * is hidden: no "Try the demo" button, and ?demo=1 does nothing.
 *
 * https://<app>/?demo=1 signs straight into the demo (unless someone is
 * already signed in) and lands on DEMO_LANDING_VIEW.
 */

export const DEMO_LANDING_VIEW = 'progress'

export const DEMO_READ_ONLY_MESSAGE =
  'This is the demo — changes aren’t saved. Create a free account to keep your own data.'

/** { enabled, email, password } from Vite env (or any env-like object). */
export function demoConfig(env) {
  const email = String(env?.VITE_DEMO_EMAIL ?? '').trim()
  const password = String(env?.VITE_DEMO_PASSWORD ?? '')
  return { enabled: Boolean(email && password), email, password }
}

// import.meta.env is undefined under node (tests) → demo disabled.
export const demo = demoConfig(import.meta.env)

/** True when the URL asks for the demo: ?demo, ?demo=1, ?demo=true. */
export function isDemoRequest(search = '') {
  const q = new URLSearchParams(
    String(search ?? '').startsWith('?') ? String(search).slice(1) : String(search ?? ''),
  )
  if (!q.has('demo')) return false
  const v = (q.get('demo') ?? '').trim().toLowerCase()
  return v === '' || v === '1' || v === 'true' || v === 'yes'
}

/** The current URL without ?demo (other params and the hash are kept). */
export function stripDemoParam(href) {
  try {
    const url = new URL(href)
    url.searchParams.delete('demo')
    return url.toString()
  } catch {
    return href
  }
}

/**
 * Is this the configured demo email (case-insensitive)? The app treats an
 * account as the demo only when users.is_demo is also set — an account with
 * the demo email but no flag means 2026-12-demo-mode.sql / the seed haven't
 * been run, so the app signs it straight back out.
 */
export function isDemoEmail(email, demoEmail = demo.email) {
  if (!email || !demoEmail) return false
  return String(email).trim().toLowerCase() === String(demoEmail).trim().toLowerCase()
}
