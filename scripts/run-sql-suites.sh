#!/usr/bin/env bash
# Runs every SQL suite against real PostgreSQL in a throwaway docker container. Never point this at a shared database.
# Usage: bash scripts/run-sql-suites.sh <container> [migrations_dir] [tests_dir] [skip_migration_regex] [only_suite_regex]
# Defaults: supabase/migrations and supabase/tests, relative to the repository root.
# Each suite gets its own empty database (the specs require it: suites create their own data).
# Exit code 0 only if every suite applied every migration and ran with no ERROR.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
C="${1:?usage: run-sql-suites.sh <container> [migrations_dir] [tests_dir]}"; MIG="${2:-$ROOT/supabase/migrations}"; TESTS="${3:-$ROOT/supabase/tests}"; SKIP="${4:-^$}"; ONLY="${5:-.}"
MIG_USER="${MIG_USER:-postgres}"; TEST_USER="${TEST_USER:-postgres}"   # on Supabase images: MIG_USER=postgres (not superuser, like Supabase CLI), TEST_USER=supabase_admin
PSQL=(docker exec -i "$C" psql -U "$MIG_USER" -v ON_ERROR_STOP=1 -X)
PSQLT=(docker exec -i "$C" psql -U "$TEST_USER" -v ON_ERROR_STOP=1 -X)
ver=$(docker exec "$C" psql -U postgres -Atc "show server_version")
echo "PostgreSQL $ver | migrations: $(ls "$MIG" | grep -Ev "$SKIP" | tr '\n' ' ')"
fail=0
for t in $(ls "$TESTS"/*.sql | sort); do
  name=$(basename "$t")
  echo "$name" | grep -Eq "$ONLY" || continue
  db="s_$(echo "$name" | tr -c 'a-z0-9\n' '_' | cut -c1-40)"
  docker exec "$C" psql -U postgres -qAtc "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" >/dev/null 2>&1
  ok=1
  for m in $(ls "$MIG"/*.sql | sort); do
    bn=$(basename "$m"); echo "$bn" | grep -Eq "$SKIP" && continue
    if ! out=$("${PSQL[@]}" -d "$db" -q < "$m" 2>&1); then echo "FAIL  $name: migration $bn: $(echo "$out" | grep -m1 -E 'ERROR|FATAL')"; ok=0; break; fi
  done
  [ $ok = 1 ] || { fail=$((fail+1)); continue; }
  if [ -n "${PRE_SQL:-}" ]; then docker exec "$C" psql -U "${PRE_USER:-postgres}" -d "$db" -qAt -c "$PRE_SQL" >/dev/null 2>&1 || echo "WARN pre-suite SQL failed"; fi   # e.g. Supabase image: let the non-superuser migration role SET ROLE to the suite login role
  out=$("${PSQLT[@]}" -d "$db" < "$t" 2>&1); rc=$?
  pass=$(echo "$out" | grep -c 'NOTICE:  PASS')
  if [ $rc -ne 0 ]; then echo "FAIL  $name: after $pass PASS: $(echo "$out" | grep -m1 -E 'ERROR|FATAL')"; fail=$((fail+1));
  else echo "OK    $name: $pass PASS"; fi
  docker exec "$C" psql -U postgres -qAtc "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1
done
[ $fail -eq 0 ] && echo "ALL SUITES PASSED" || echo "$fail SUITE(S) FAILED"
exit $fail
