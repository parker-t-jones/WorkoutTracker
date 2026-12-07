// Supabase Edge Function: invite-athlete
// A coach invites an athlete by email — whether or not they have an account.
//
//   POST { "email": "athlete@example.com" }  with the coach's JWT
//   → { status: "linked_existing" | "invited_new" | "resent",
//       email, link_id, link_status }
//
// 1. Caller verified with auth.getUser(); must have users.is_coach = true.
// 2. Email normalised/validated; self-invites refused.
// 3. Rate limit: 25 invites per coach per rolling 24 h (coach_invite_claim).
// 4. Account lookup (service role, coach_invite_lookup):
//    - confirmed account  → no email; the pending link appears in the app.
//    - no account         → auth.admin.inviteUserByEmail() sends Supabase's
//                           "Invite user" email (custom SMTP + template, see
//                           README) with redirect APP_URL/?invite=1 and
//                           user_metadata { invited_by_coach_id, coach_name,
//                           signup_role: 'athlete', training_mode: 'coached' }.
//    - account never confirmed (invited before, or signed up without
//      confirming) → inviteUserByEmail() again: Supabase re-sends the invite
//      for unconfirmed users → "resent".
// 5. A minimal public.users row is ensured (coach_invite_ensure_profile;
//    new invitees get training_mode 'coached'), then the pending
//    coach_athletes row is created by the existing invite_athlete_by_email
//    RPC called WITH THE COACH'S JWT, so its security-definer checks apply.
//
// Secrets / env:
//   APP_URL          e.g. https://workouts.example.com (where invite links land)
//   ALLOWED_ORIGINS  optional, comma-separated; used only when APP_URL is
//                    unset: the request Origin is used if it is listed.
//   Neither → redirectTo is omitted and Supabase uses the project Site URL.
//   SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
//   provided to Edge Functions automatically.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { DEMO_REFUSAL, isDemoUser } from "../_shared/demo.ts"
import {
  classifyInviteError,
  inviteRedirectUrl,
  normalizeEmail,
  resolveAppUrl,
} from "./inviteHelpers.ts"

const MAX_BODY_BYTES = 2_000
const DAILY_INVITE_LIMIT = 25

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

/** Error text safe to log: never a token, just the message / code. */
function describeError(err: unknown): string {
  if (!err) return "unknown error"
  if (typeof err === "string") return err
  const e = err as { message?: unknown; code?: unknown; status?: unknown }
  const parts = [e.message, e.code, e.status].filter((p) => p != null && p !== "")
  return parts.length ? parts.map(String).join(" | ") : "unknown error"
}

// deno-lint-ignore no-explicit-any
type Client = any

type Caller = { id: string; email: string | null; client: Client }

/** Resolve the signed-in user and a client that acts as them. */
async function requireUser(req: Request): Promise<Caller | null> {
  const authHeader = req.headers.get("Authorization") ?? ""
  const token = authHeader.replace(/^Bearer\s+/i, "").trim()
  if (!token) return null

  const url = Deno.env.get("SUPABASE_URL")
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")
  if (!url || !anonKey) {
    throw new Error("SUPABASE_URL / SUPABASE_ANON_KEY are not available")
  }

  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  // The anon key is a valid JWT but has no user, so getUser() rejects it.
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user?.id) return null
  return { id: data.user.id, email: data.user.email ?? null, client }
}

async function readEmail(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === "object" ? parsed.email : null
  } catch {
    return null
  }
}

/** Pending link via the existing RPC, as the coach. Returns id + status. */
async function linkAsCoach(caller: Caller, email: string) {
  const { data: linkId, error } = await caller.client.rpc("invite_athlete_by_email", {
    p_email: email,
  })
  if (error) return { error }
  const { data: row } = await caller.client
    .from("coach_athletes")
    .select("status")
    .eq("id", linkId)
    .maybeSingle()
  return { linkId: linkId as string, linkStatus: (row?.status as string) ?? "pending" }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405)
  }

  let caller: Caller | null
  try {
    caller = await requireUser(req)
  } catch (err) {
    console.error("invite-athlete: auth check misconfigured:", describeError(err))
    return jsonResponse({ error: "Server auth is not configured" }, 500)
  }
  if (!caller) return jsonResponse({ error: "Sign in required" }, 401)

  // The public demo account never sends email (it isn't a coach either).
  try {
    if (await isDemoUser(caller.client, caller.id)) {
      return jsonResponse(DEMO_REFUSAL, 403)
    }
  } catch (err) {
    console.error("invite-athlete: demo check failed:", describeError(err))
    return jsonResponse({ error: "Could not check your account — try again" }, 500)
  }

  // Coach check with the caller's own JWT (users RLS: own row only).
  const { data: me, error: meErr } = await caller.client
    .from("users")
    .select("id, name, is_coach")
    .eq("id", caller.id)
    .maybeSingle()
  if (meErr) {
    console.error("invite-athlete: users lookup failed:", describeError(meErr))
    return jsonResponse({ error: "Could not check your account — try again" }, 500)
  }
  if (!me?.is_coach) {
    return jsonResponse({ error: "Only coaches can invite athletes" }, 403)
  }

  const email = normalizeEmail(await readEmail(req))
  if (!email) return jsonResponse({ error: "Enter a valid email address." }, 400)
  if (caller.email && normalizeEmail(caller.email) === email) {
    return jsonResponse({ error: "You can’t invite yourself." }, 400)
  }

  const url = Deno.env.get("SUPABASE_URL")
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  if (!url || !serviceKey) {
    console.error("invite-athlete: SUPABASE_SERVICE_ROLE_KEY is not available")
    return jsonResponse({ error: "Invites are not configured on the server" }, 500)
  }
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // Rate limit (also re-checks is_coach server-side).
  const claim = await admin.rpc("coach_invite_claim", {
    p_coach: caller.id,
    p_email: email,
    p_limit: DAILY_INVITE_LIMIT,
  })
  if (claim.error) {
    const code = String(claim.error.code ?? "")
    if (code === "54000") {
      return jsonResponse(
        { error: `You’ve sent ${DAILY_INVITE_LIMIT} invites today — try again tomorrow.` },
        429,
      )
    }
    if (code === "42501") return jsonResponse({ error: "Only coaches can invite athletes" }, 403)
    if (code === "PGRST202" || code === "42883") {
      return jsonResponse(
        { error: "Invites aren’t set up yet — run supabase/2026-12-coach-invites.sql." },
        503,
      )
    }
    console.error("invite-athlete: claim failed:", describeError(claim.error))
    return jsonResponse({ error: "Could not send invite — try again" }, 500)
  }

  const lookup = await admin.rpc("coach_invite_lookup", { p_email: email })
  if (lookup.error) {
    console.error("invite-athlete: lookup failed:", describeError(lookup.error))
    return jsonResponse({ error: "Could not send invite — try again" }, 500)
  }
  const existing = (lookup.data ?? [])[0] as
    | { user_id: string; confirmed: boolean; has_profile: boolean }
    | undefined

  // Never link (or email) the demo account. The database refuses the link
  // anyway (coach_athletes_demo_isolation); this keeps the reply clean.
  if (existing?.user_id) {
    try {
      if (await isDemoUser(admin, existing.user_id)) {
        return jsonResponse({ error: "This account can’t be linked to a coach." }, 403)
      }
    } catch (err) {
      console.error("invite-athlete: invitee demo check failed:", describeError(err))
      return jsonResponse({ error: "Could not send invite — try again" }, 500)
    }
  }

  let status: "linked_existing" | "invited_new" | "resent"
  let athleteId: string

  if (existing?.confirmed) {
    status = "linked_existing"
    athleteId = existing.user_id
  } else {
    const appUrl = resolveAppUrl({
      appUrl: Deno.env.get("APP_URL"),
      allowedOrigins: Deno.env.get("ALLOWED_ORIGINS"),
      origin: req.headers.get("Origin"),
    })
    const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo: inviteRedirectUrl(appUrl),
      data: {
        invited_by_coach_id: caller.id,
        coach_name: me.name ?? null,
        signup_role: "athlete",
        training_mode: "coached",
      },
    })
    if (inviteErr || !invited?.user?.id) {
      const kind = classifyInviteError(inviteErr)
      if (kind === "email_exists" && existing) {
        // Confirmed between the lookup and the invite: just link.
        status = "linked_existing"
        athleteId = existing.user_id
      } else if (kind === "rate_limited") {
        return jsonResponse(
          {
            error:
              "An invite email was sent to this address very recently, or the project’s email limit was hit — wait a bit and try again.",
          },
          429,
        )
      } else {
        console.error("invite-athlete: inviteUserByEmail failed:", describeError(inviteErr))
        return jsonResponse({ error: "Couldn’t send the invite email — try again" }, 502)
      }
    } else {
      status = existing ? "resent" : "invited_new"
      athleteId = invited.user.id
    }
  }

  // coach_athletes.athlete_id → public.users: make sure the row exists.
  const ensured = await admin.rpc("coach_invite_ensure_profile", {
    p_user: athleteId,
    p_name: null,
    p_training_mode: status === "invited_new" ? "coached" : null,
  })
  if (ensured.error) {
    console.error("invite-athlete: ensure profile failed:", describeError(ensured.error))
    return jsonResponse({ error: "Could not set up the athlete’s account — try again" }, 500)
  }

  const linked = await linkAsCoach(caller, email)
  if ("error" in linked) {
    const message = typeof linked.error?.message === "string" ? linked.error.message : ""
    console.error("invite-athlete: invite_athlete_by_email failed:", describeError(linked.error))
    return jsonResponse(
      { error: message || "Could not create the invite — try again" },
      String(linked.error?.code ?? "") === "42501" ? 403 : 500,
    )
  }

  return jsonResponse({
    status,
    email,
    link_id: linked.linkId,
    link_status: linked.linkStatus,
  })
})
