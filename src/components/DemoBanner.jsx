import { useState } from 'react'
import { Eye } from 'lucide-react'

/**
 * Shown on every screen while the public demo account is signed in.
 * onCreateAccount / onSignOut both sign this device out of the demo
 * (local scope — other visitors keep their demo sessions).
 */
export default function DemoBanner({ onCreateAccount, onSignOut }) {
  const [busy, setBusy] = useState(false)

  async function run(fn) {
    if (busy) return
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="status"
      className="sticky top-0 z-30 border-b border-orange-dim/40 bg-surface-alt/95 backdrop-blur-sm"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="mx-auto flex max-w-lg items-center gap-2 px-4 py-2 text-xs sm:text-sm">
        <Eye aria-hidden className="h-4 w-4 shrink-0 text-orange" />
        <p className="min-w-0 flex-1 font-medium text-ink">
          Demo — changes aren’t saved
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(onCreateAccount)}
          className="shrink-0 rounded bg-orange px-2.5 py-1 font-medium text-on-orange hover:bg-orange-dim disabled:opacity-60"
        >
          Create account
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(onSignOut)}
          className="shrink-0 rounded px-2 py-1 text-muted underline hover:text-ink disabled:opacity-60"
        >
          Sign out
        </button>
      </div>
    </div>
  )
}
