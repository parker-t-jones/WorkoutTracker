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

payload="$(node scripts/email-templates-payload.mjs)"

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
