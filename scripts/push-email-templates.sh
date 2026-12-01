#!/usr/bin/env bash
# Push the branded auth email templates in supabase/templates/ (and their
# subjects) to a HOSTED Supabase project via the Management API.
#
#   SUPABASE_ACCESS_TOKEN=sbp_...  PROJECT_REF=yevcoowbywijhlrhejun \
#     scripts/push-email-templates.sh
#
# SUPABASE_ACCESS_TOKEN: a personal access token from
# https://supabase.com/dashboard/account/tokens (NOT the anon/service key).
# Field names (mailer_subjects_* / mailer_templates_*_content) are the
# Management API's auth-config names as of late 2025; if the API rejects
# one, compare with GET /v1/projects/$PROJECT_REF/config/auth.
# Needs: curl, node (already required for the app).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${SUPABASE_ACCESS_TOKEN:?Set SUPABASE_ACCESS_TOKEN (personal access token)}"
: "${PROJECT_REF:?Set PROJECT_REF (e.g. yevcoowbywijhlrhejun)}"

payload="$(node --input-type=module -e '
import { readFileSync } from "node:fs"
const t = (f) => readFileSync(`supabase/templates/${f}.html`, "utf8")
const body = {
  mailer_subjects_invite: "{{ if .Data.coach_name }}{{ .Data.coach_name }} invited you to Workout Tracker{{ else }}You're invited to Workout Tracker{{ end }}",
  mailer_templates_invite_content: t("invite"),
  mailer_subjects_confirmation: "Confirm your Workout Tracker account",
  mailer_templates_confirmation_content: t("confirmation"),
  mailer_subjects_recovery: "Reset your Workout Tracker password",
  mailer_templates_recovery_content: t("recovery"),
  mailer_subjects_magic_link: "Your Workout Tracker sign-in link",
  mailer_templates_magic_link_content: t("magic_link"),
  mailer_subjects_email_change: "Confirm your new Workout Tracker email",
  mailer_templates_email_change_content: t("email_change"),
}
process.stdout.write(JSON.stringify(body))
')"

status="$(curl -sS -o /tmp/wt-push-templates.out -w '%{http_code}' -X PATCH \
  "https://api.supabase.com/v1/projects/${PROJECT_REF}/config/auth" \
  -H "Authorization: Bearer ${SUPABASE_ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary "$payload")"

if [[ "$status" =~ ^2 ]]; then
  echo "Email templates updated (HTTP $status)."
else
  echo "Management API returned HTTP $status:" >&2
  cat /tmp/wt-push-templates.out >&2; echo >&2
  exit 1
fi
