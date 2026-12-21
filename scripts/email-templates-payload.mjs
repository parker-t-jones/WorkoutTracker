// Builds the Management API JSON body for scripts/push-email-templates.sh.
// Kept in its own file so template text (apostrophes, quotes) can't break
// the shell's quoting. Run from the repo root.
import { readFileSync } from 'node:fs'

const t = (f) => readFileSync(`supabase/templates/${f}.html`, 'utf8')

const body = {
  mailer_subjects_invite:
    "{{ if .Data.coach_name }}{{ .Data.coach_name }} invited you to Elyte{{ else }}You're invited to Elyte{{ end }}",
  mailer_templates_invite_content: t('invite'),
  mailer_subjects_confirmation: 'Confirm your Elyte account',
  mailer_templates_confirmation_content: t('confirmation'),
  mailer_subjects_recovery: 'Reset your Elyte password',
  mailer_templates_recovery_content: t('recovery'),
  mailer_subjects_magic_link: 'Your Elyte sign-in link',
  mailer_templates_magic_link_content: t('magic_link'),
  mailer_subjects_email_change: 'Confirm your new Elyte email',
  mailer_templates_email_change_content: t('email_change'),
}

process.stdout.write(JSON.stringify(body))
