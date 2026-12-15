// Run: npm test   (node --test tests/*.test.js; .ts imported via type stripping)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEMO_LANDING_VIEW,
  demo,
  demoConfig,
  isDemoEmail,
  isDemoRequest,
  stripDemoParam,
} from '../src/lib/demo.js'
import { DEMO_REFUSAL, isDemoUser } from '../supabase/functions/_shared/demo.ts'

test('demoConfig: enabled only when both email and password are set', () => {
  assert.deepEqual(demoConfig({ VITE_DEMO_EMAIL: ' demo@x.com ', VITE_DEMO_PASSWORD: 'pw' }), {
    enabled: true,
    email: 'demo@x.com',
    password: 'pw',
  })
  assert.equal(demoConfig({ VITE_DEMO_EMAIL: 'demo@x.com' }).enabled, false)
  assert.equal(demoConfig({ VITE_DEMO_PASSWORD: 'pw' }).enabled, false)
  assert.equal(demoConfig({ VITE_DEMO_EMAIL: '  ', VITE_DEMO_PASSWORD: 'pw' }).enabled, false)
  assert.equal(demoConfig(undefined).enabled, false)
  assert.equal(demoConfig({}).enabled, false)
})

test('without Vite env (node) the demo is hidden', () => {
  assert.equal(demo.enabled, false)
})

test('isDemoRequest recognises ?demo, ?demo=1 / true / yes only', () => {
  for (const yes of ['?demo=1', 'demo=1', '?demo', '?demo=', '?demo=true', '?demo=YES', '?x=2&demo=1', '?demo=1#top']) {
    assert.equal(isDemoRequest(yes.split('#')[0]), true, yes)
  }
  for (const no of ['', '?', '?demo=0', '?demo=false', '?demos=1', '?invite=1', null, undefined]) {
    assert.equal(isDemoRequest(no), false, String(no))
  }
})

test('stripDemoParam keeps every other param and the hash', () => {
  assert.equal(stripDemoParam('https://app.test/?demo=1'), 'https://app.test/')
  assert.equal(
    stripDemoParam('https://app.test/?a=1&demo=1&b=2#x'),
    'https://app.test/?a=1&b=2#x',
  )
  assert.equal(stripDemoParam('not a url'), 'not a url')
})

test('isDemoEmail compares case-insensitively and needs both values', () => {
  assert.equal(isDemoEmail(' Demo@Site.com ', 'demo@site.com'), true)
  assert.equal(isDemoEmail('other@site.com', 'demo@site.com'), false)
  assert.equal(isDemoEmail(null, 'demo@site.com'), false)
  assert.equal(isDemoEmail('demo@site.com', ''), false)
  // Under node the demo isn't configured, so nothing matches by default.
  assert.equal(isDemoEmail('demo@site.com'), false)
})

test('the demo lands on an existing tab', () => {
  assert.ok(['calendar', 'history', 'progress', 'leaderboard', 'account'].includes(DEMO_LANDING_VIEW))
})

/** Minimal stand-in for supabase-js: from().select().eq().maybeSingle(). */
function fakeClient(result) {
  const calls = []
  const chain = {
    select(cols) {
      calls.push(['select', cols])
      return chain
    },
    eq(col, val) {
      calls.push(['eq', col, val])
      return chain
    },
    async maybeSingle() {
      return result
    },
  }
  return {
    calls,
    from(table) {
      calls.push(['from', table])
      return chain
    },
  }
}

test('Edge Function guard: is_demo true → demo; false / no row → not demo', async () => {
  const yes = fakeClient({ data: { is_demo: true }, error: null })
  assert.equal(await isDemoUser(yes, 'u1'), true)
  assert.deepEqual(yes.calls, [['from', 'users'], ['select', 'is_demo'], ['eq', 'id', 'u1']])
  assert.equal(await isDemoUser(fakeClient({ data: { is_demo: false }, error: null }), 'u1'), false)
  assert.equal(await isDemoUser(fakeClient({ data: null, error: null }), 'u1'), false)
  assert.equal(await isDemoUser(fakeClient({ data: { is_demo: 'true' }, error: null }), 'u1'), false)
})

test('Edge Function guard: missing column (migration not run) → not demo', async () => {
  for (const code of ['42703', 'PGRST204']) {
    assert.equal(
      await isDemoUser(fakeClient({ data: null, error: { code, message: 'column users.is_demo does not exist' } }), 'u1'),
      false,
    )
  }
})

test('Edge Function guard: any other error fails closed (throws)', async () => {
  await assert.rejects(
    isDemoUser(fakeClient({ data: null, error: { code: '57014', message: 'timeout' } }), 'u1'),
    /is_demo check failed: 57014 timeout/,
  )
})

test('Edge Function refusal body is stable for the app', () => {
  assert.equal(DEMO_REFUSAL.code, 'demo_read_only')
  assert.match(DEMO_REFUSAL.error, /demo/i)
})
