// Demo-account guard shared by the Edge Functions (bundled into each one by
// `supabase functions deploy`). The public demo account's password ships in
// the web bundle, so anything an Edge Function does with the service role
// key or an Anthropic key must refuse it: the database's demo triggers
// (supabase/2026-12-demo-mode.sql) don't apply to the service role.
// Pure — no Deno / jsr imports — so tests/demoMode.test.js can run it.

export const DEMO_REFUSAL = {
  error:
    "This is the read-only demo — create a free account to use this feature.",
  code: "demo_read_only",
} as const

// deno-lint-ignore no-explicit-any
type Client = any

/**
 * True when users.is_demo is set for `userId`. `client` may act as the
 * caller (users RLS: own row) or be a service-role client.
 * The column missing (2026-12-demo-mode.sql not run yet) means no demo
 * account can exist → false. Any other error throws, so callers fail closed.
 */
export async function isDemoUser(client: Client, userId: string): Promise<boolean> {
  const { data, error } = await client
    .from("users")
    .select("is_demo")
    .eq("id", userId)
    .maybeSingle()
  if (error) {
    const code = String(error.code ?? "")
    if (code === "42703" || code === "PGRST204") return false
    const message = typeof error.message === "string" ? error.message : "unknown error"
    throw new Error(`is_demo check failed: ${code} ${message}`.trim())
  }
  return data?.is_demo === true
}
