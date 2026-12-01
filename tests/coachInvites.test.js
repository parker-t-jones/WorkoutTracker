// Run: npm test   (node --test tests/*.test.js; .ts imported via type stripping)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyInviteError,
  inviteRedirectUrl,
  normalizeEmail,
  resolveAppUrl,
} from '../supabase/functions/invite-athlete/inviteHelpers.ts'
import {
  inviteResultMessage,
  parseAuthLanding,
  stripInviteParams,
} from '../src/lib/inviteLink.js'
import { pendingInvites, trainingGate } from '../src/lib/trainingGate.js'

test('normalizeEmail trims, lowercases and validates', () => {
  assert.equal(normalizeEmail('  Jane.Doe+lift@Example.COM '), 'jane.doe+lift@example.com')
  assert.equal(normalizeEmail('a@b.co'), 'a@b.co')
  assert.equal(normalizeEmail('x@sub.example.org'), 'x@sub.example.org')
  for (const bad of [
    '', '   ', null, undefined, 42, 'plain', '@example.com', 'a@', 'a@b',
    'a@@b.com', 'a@b@c.com', 'a b@c.com', 'a@b .com', 'a,b@c.com',
    'a@c.com, b@d.com', '.a@b.com', 'a.@b.com', 'a..b@c.com', 'a@-b.com',
    'a@b-.com', 'a@b..com', 'a@b.c', 'a@b.123', '<a@b.com>',
    `${'x'.repeat(65)}@b.com`, `a@${'b'.repeat(250)}.com`,
  ]) {
    assert.equal(normalizeEmail(bad), null, String(bad))
  }
})

test('resolveAppUrl prefers APP_URL, else an allow-listed Origin', () => {
  assert.equal(resolveAppUrl({ appUrl: 'https://app.example.com/' }), 'https://app.example.com')
  assert.equal(resolveAppUrl({ appUrl: 'https://example.com/wt/' }), 'https://example.com/wt')
  assert.equal(
    resolveAppUrl({ appUrl: '', allowedOrigins: 'http://localhost:5173, https://app.example.com', origin: 'http://localhost:5173' }),
    'http://localhost:5173',
  )
  assert.equal(
    resolveAppUrl({ appUrl: null, allowedOrigins: 'https://app.example.com', origin: 'https://evil.example' }),
    null,
  )
  assert.equal(resolveAppUrl({ appUrl: 'not a url', allowedOrigins: '', origin: 'https://x.com' }), null)
  assert.equal(resolveAppUrl({ appUrl: 'javascript:alert(1)' }), null)
  assert.equal(resolveAppUrl({}), null)
  assert.equal(inviteRedirectUrl('https://app.example.com'), 'https://app.example.com/?invite=1')
  assert.equal(inviteRedirectUrl(null), undefined)
})

test('classifyInviteError', () => {
  assert.equal(classifyInviteError({ status: 422, code: 'email_exists', message: 'x' }), 'email_exists')
  assert.equal(
    classifyInviteError({ status: 422, message: 'A user with this email address has already been registered' }),
    'email_exists',
  )
  assert.equal(classifyInviteError({ status: 429, code: 'over_email_send_rate_limit' }), 'rate_limited')
  assert.equal(
    classifyInviteError({ status: 400, message: 'For security purposes, you can only request this after 52 seconds.' }),
    'rate_limited',
  )
  assert.equal(classifyInviteError({ status: 500, message: 'Error sending invite email' }), 'other')
  assert.equal(classifyInviteError(null), 'other')
})

test('parseAuthLanding detects invite links and link errors', () => {
  assert.deepEqual(parseAuthLanding('?invite=1', ''), { invite: true, error: null })
  assert.deepEqual(
    parseAuthLanding('', '#access_token=abc&refresh_token=d&type=invite'),
    { invite: true, error: null },
  )
  assert.deepEqual(parseAuthLanding('', '#access_token=abc&type=recovery'), { invite: false, error: null })
  assert.deepEqual(parseAuthLanding('', ''), { invite: false, error: null })
  const expired = parseAuthLanding(
    '?invite=1',
    '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
  )
  assert.equal(expired.invite, true)
  assert.match(expired.error, /invite link has expired/)
  const resetExpired = parseAuthLanding('', '#error=access_denied&error_code=otp_expired')
  assert.equal(resetExpired.invite, false)
  assert.match(resetExpired.error, /expired/)
})

test('stripInviteParams drops ?invite=1 and the hash, keeps the rest', () => {
  assert.equal(stripInviteParams('https://a.com/?invite=1#x=1'), 'https://a.com/')
  assert.equal(stripInviteParams('https://a.com/?invite=1&tab=2'), 'https://a.com/?tab=2')
})

test('inviteResultMessage', () => {
  assert.match(inviteResultMessage({ status: 'invited_new', email: 'x@y.com' }), /Invite sent to x@y.com — they’ll get an email to join under you/)
  assert.match(inviteResultMessage({ status: 'resent', email: 'x@y.com' }), /re-sent/)
  assert.match(inviteResultMessage({ status: 'linked_existing', email: 'x@y.com', link_status: 'pending' }), /already have an account/)
  assert.match(inviteResultMessage({ status: 'linked_existing', email: 'x@y.com', link_status: 'active' }), /already one of your athletes/)
  assert.match(inviteResultMessage(null, ' a@b.com '), /a@b.com/)
})

const link = (status, role = 'athlete') => ({ id: status + role, role, status, other_name: 'Coach' })

test('trainingGate', () => {
  const g = (o) => trainingGate({ trainingMode: null, links: [], ...o })
  // Active coach always wins.
  assert.equal(g({ trainingMode: 'ai', links: [link('active')] }), 'coached')
  assert.equal(g({ trainingMode: undefined, links: [link('active')] }), 'coached')
  // Invites: invited / undecided users get the invite screen, AI users don't.
  assert.equal(g({ trainingMode: 'coached', links: [link('pending')] }), 'invite')
  assert.equal(g({ trainingMode: null, links: [link('pending')] }), 'invite')
  assert.equal(g({ trainingMode: 'ai', links: [link('pending')], hasProgram: true }), 'ai')
  // A pending link where the user is the COACH is not an invite for them.
  assert.equal(g({ trainingMode: null, links: [link('pending', 'coach')] }), 'choose')
  // Mode decides the rest.
  assert.equal(g({ trainingMode: 'ai' }), 'ai')
  assert.equal(g({ trainingMode: 'coached' }), 'no-coach')
  assert.equal(g({ trainingMode: 'coached', links: [link('revoked')], hasProgram: true }), 'no-coach')
  assert.equal(g({ trainingMode: null }), 'choose')
  assert.equal(g({ trainingMode: null, awaitingCoach: true }), 'waiting')
  assert.equal(g({ trainingMode: null, hasProgram: true }), 'no-coach')
  // Invited (user_metadata) before the profile has a mode.
  assert.equal(g({ trainingMode: null, metaTrainingMode: 'coached' }), 'no-coach')
  // Migration not run: old behaviour (AI), but invites still come first for new users.
  assert.equal(g({ trainingMode: undefined }), 'ai')
  assert.equal(g({ trainingMode: undefined, links: [link('pending')] }), 'invite')
  assert.equal(g({ trainingMode: undefined, links: [link('pending')], hasProgram: true }), 'ai')
  // Links failed to load: never the AI unless already chosen.
  assert.equal(g({ trainingMode: null, links: null }), 'unknown')
  assert.equal(g({ trainingMode: 'ai', links: null }), 'ai')
  assert.deepEqual(pendingInvites([link('pending'), link('active'), link('pending', 'coach')]).map((l) => l.id), ['pendingathlete'])
})
