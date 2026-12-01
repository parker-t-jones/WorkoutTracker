import { supabase } from './supabase'

/**
 * Server side of the training-mode choice (2026-12-coach-invites.sql).
 * users.training_mode can only change through choose_training_mode(); the
 * server refuses 'ai' while the athlete has an active coach.
 */

const AWAITING_KEY = 'wt-awaiting-coach'

function assertSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env',
    )
  }
  return supabase
}

/** 'ai' | 'coached'. Resolves to the saved mode; throws a user-facing Error. */
export async function chooseTrainingMode(mode) {
  const client = assertSupabase()
  const { data, error } = await client.rpc('choose_training_mode', { p_mode: mode })
  if (error) {
    if (/function .* does not exist|could not find the function/i.test(error.message || '')) {
      throw new Error('Training modes aren’t set up yet — run supabase/2026-12-coach-invites.sql.')
    }
    throw new Error(error.message || 'Could not save your choice — try again')
  }
  return data
}

/** Re-read the caller's training_mode (undefined if the column is missing). */
export async function fetchTrainingMode(userId) {
  const client = assertSupabase()
  const { data, error } = await client
    .from('users')
    .select('*')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw error
  return data && Object.hasOwn(data, 'training_mode') ? data.training_mode : undefined
}

/** Update the caller's display name (what their coach sees). */
export async function updateMyName(userId, name) {
  const client = assertSupabase()
  const clean = String(name ?? '').trim().slice(0, 80)
  if (!clean) throw new Error('Enter your name')
  const { error } = await client.from('users').update({ name: clean }).eq('id', userId)
  if (error) throw new Error(error.message || 'Could not save your name')
  return clean
}

/** "I have a coach" — remembered on this device only (mode stays NULL). */
export function getAwaitingCoach() {
  try {
    return localStorage.getItem(AWAITING_KEY) === '1'
  } catch {
    return false
  }
}

export function setAwaitingCoach(on) {
  try {
    if (on) localStorage.setItem(AWAITING_KEY, '1')
    else localStorage.removeItem(AWAITING_KEY)
  } catch {
    /* ignore */
  }
}
