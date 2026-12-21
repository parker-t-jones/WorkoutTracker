#!/usr/bin/env bash
# Applies every migration (README order) to a throwaway database on a local
# Postgres 15+/16 with a stand-in Supabase auth schema, then runs the SQL
# tests. NEVER point this at a real Supabase database.
#   PGHOST=/tmp PGPORT=5432 PGUSER=postgres scripts/test-sql.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-wt_sqltest}"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
P=(psql -q -X -v ON_ERROR_STOP=1 -d "$DB")
"${P[@]}" -f supabase/tests/stub-supabase.sql
for f in $(grep -E '^\| [0-9]+ \| `supabase/' README.md | grep -o 'supabase/[^`]*\.sql' | grep -v '2026-12-'); do
  "${P[@]}" -f "$f" >/dev/null 2>&1 || { echo "FAILED applying $f"; "${P[@]}" -f "$f"; exit 1; }
done
"${P[@]}" -f supabase/tests/coach-invites.fixtures.sql
"${P[@]}" -f supabase/2026-12-coach-invites.sql 2>&1 | grep -v NOTICE || true
"${P[@]}" -f supabase/2026-12-coach-invites.sql 2>&1 | grep -v NOTICE || true   # idempotent
"${P[@]}" -tA -f supabase/tests/coach-invites.test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /ERROR/p"
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
# 2026-12-warmups.sql is applied (twice) by its own test file.
"${P[@]}" -tA -f supabase/tests/warmups.test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /ERROR/p"
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
# 2026-12-pain-detail.sql is applied (twice) by its own test file.
"${P[@]}" -tA -f supabase/tests/pain-detail.test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /ERROR/p"
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
# 2026-12-arms.sql is applied (twice) by its own test file.
"${P[@]}" -tA -f supabase/tests/arms.test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /ERROR/p"
[ "${PIPESTATUS[0]}" -eq 0 ] || exit 1
# 2026-12-demo-mode.sql and 2026-12-demo-seed.sql are applied (twice each)
# by their own test file, after every other migration.
"${P[@]}" -tA -f supabase/tests/demo-mode.test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /ERROR/p"
exit "${PIPESTATUS[0]}"
