import { createClient } from '@supabase/supabase-js'
import { parseAuthLanding } from './inviteLink'

function normalizeSupabaseUrl(raw) {
  if (!raw) return null
  // Accept either project URL or accidental /rest/v1/ suffix from API docs.
  return raw.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '')
}

const url = normalizeSupabaseUrl(
  import.meta.env.VITE_SUPABASE_URL || import.meta.env.SUPABASE_URL,
)
const anonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.SUPABASE_ANON_KEY

// Read BEFORE createClient: supabase-js consumes and clears the URL hash
// (#access_token=…&type=invite|recovery) while it restores the session.
export const authLanding =
  typeof window !== 'undefined'
    ? parseAuthLanding(window.location.search, window.location.hash)
    : { invite: false, error: null }

// Implicit flow (the supabase-js default) on purpose: admin-sent invite
// links (auth.admin.inviteUserByEmail) come back with the session in the
// hash and carry no PKCE code verifier, so a PKCE client couldn't use them.
export const supabase =
  url && anonKey ? createClient(url, anonKey) : null
