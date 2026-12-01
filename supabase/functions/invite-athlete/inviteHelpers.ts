// Pure helpers for the invite-athlete Edge Function (no Deno / network
// APIs, so tests/inviteHelpers.test.js can import this file under Node).

const MAX_EMAIL_LENGTH = 254
const MAX_LOCAL_LENGTH = 64

/**
 * Trim + lowercase an email address and check it looks deliverable.
 * Returns null when it isn't a plausible single address.
 */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const email = raw.trim().toLowerCase()
  if (!email || email.length > MAX_EMAIL_LENGTH) return null
  if (/[\s,;<>()[\]\\"]/.test(email)) return null
  const at = email.indexOf("@")
  if (at <= 0 || at !== email.lastIndexOf("@")) return null
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  if (local.length > MAX_LOCAL_LENGTH) return null
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null
  const labels = domain.split(".")
  if (labels.length < 2) return null
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return null
  }
  if (!/^[a-z]{2,}$|^xn--[a-z0-9-]+$/.test(labels[labels.length - 1])) return null
  return email
}

/** "http(s)://host[:port]" with no trailing slash, or null. */
export function normalizeOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * Base URL the invite email links back to:
 *   1. APP_URL (secret), if set and valid;
 *   2. else the request's Origin, only if it is listed in ALLOWED_ORIGINS
 *      (comma-separated);
 *   3. else null → no redirectTo, so Supabase uses the project's Site URL.
 */
export function resolveAppUrl(opts: {
  appUrl?: string | null
  allowedOrigins?: string | null
  origin?: string | null
}): string | null {
  const configured = typeof opts.appUrl === "string" ? opts.appUrl.trim() : ""
  if (configured) {
    try {
      const url = new URL(configured)
      if (url.protocol === "https:" || url.protocol === "http:") {
        return `${url.origin}${url.pathname}`.replace(/\/+$/, "")
      }
    } catch {
      // fall through to the Origin allowlist
    }
  }
  const origin = normalizeOrigin(opts.origin)
  if (!origin) return null
  const allowed = String(opts.allowedOrigins ?? "")
    .split(",")
    .map((o) => normalizeOrigin(o))
    .filter((o): o is string => Boolean(o))
  return allowed.includes(origin) ? origin : null
}

/** Where the invite link lands: the app with ?invite=1 (see src/lib/inviteLink.js). */
export function inviteRedirectUrl(appUrl: string | null): string | undefined {
  return appUrl ? `${appUrl}/?invite=1` : undefined
}

export type InviteErrorKind = "email_exists" | "rate_limited" | "other"

/** Classify an error from auth.admin.inviteUserByEmail(). */
export function classifyInviteError(err: unknown): InviteErrorKind {
  if (!err || typeof err !== "object") return "other"
  const e = err as { status?: unknown; code?: unknown; message?: unknown }
  const code = String(e.code ?? "")
  const message = String(e.message ?? "").toLowerCase()
  if (code === "email_exists" || code === "user_already_exists" ||
      message.includes("already been registered") || message.includes("already registered")) {
    return "email_exists"
  }
  if (Number(e.status) === 429 || code.startsWith("over_") ||
      message.includes("rate limit") || message.includes("for security purposes")) {
    return "rate_limited"
  }
  return "other"
}
