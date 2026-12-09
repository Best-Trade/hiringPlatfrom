#!/usr/bin/env bash
# A throwaway local PostgreSQL for development, built from the migration chain. Needs Docker.
#   bash scripts/local-db.sh up      start (or create) the container and make sure the database is ready
#   bash scripts/local-db.sh reset   drop the database and rebuild it from the migrations
#   bash scripts/local-db.sh psql    open a psql shell as the migration owner
#   bash scripts/local-db.sh down    remove the container and everything in it
# The password below is for this local container only. It is not a secret and is never used anywhere else.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NAME="${LOCAL_DB_CONTAINER:-hiring-local-pg}"
PORT="${LOCAL_DB_PORT:-54317}"
IMAGE="postgres:${PG_VERSION:-16}"
DB=hiring
LOCAL_ONLY=local-only

psql_owner() { docker exec -i -e PGOPTIONS="--client-min-messages=warning" "$NAME" psql -U postgres -X -v ON_ERROR_STOP=1 "$@"; }

wait_ready() {
  # The image starts a temporary server, restarts, and only then is the real one up: wait for the second "ready" line.
  for i in $(seq 1 60); do
    if [ "$(docker logs "$NAME" 2>&1 | grep -c 'ready to accept connections')" -ge 2 ] && docker exec "$NAME" psql -U postgres -Atc 'select 1' >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  docker logs "$NAME" | tail -20
  echo "PostgreSQL did not start" >&2
  exit 1
}

build_database() {
  psql_owner -q -c "CREATE DATABASE $DB" >/dev/null
  for f in "$ROOT"/supabase/migrations/*.sql; do
    psql_owner -q -d "$DB" < "$f" >/dev/null || { echo "migration failed: $(basename "$f")" >&2; exit 1; }
  done
  psql_owner -q -d "$DB" -c "INSERT INTO app.environment_marker(env) VALUES ('local')" >/dev/null
  psql_owner -q -d "$DB" < "$ROOT/supabase/roles/app_api.sql" >/dev/null
  psql_owner -q -c "ALTER ROLE app_api PASSWORD '$LOCAL_ONLY'" >/dev/null
  psql_owner -q -d "$DB" < "$ROOT/supabase/roles/app_cron.sql" >/dev/null
  psql_owner -q -c "ALTER ROLE app_cron PASSWORD '$LOCAL_ONLY'" >/dev/null
  echo "database '$DB' ready on 127.0.0.1:$PORT (logins app_api and app_cron, local-only password; see apps/api/.env.example)"
}

case "${1:-}" in
  up)
    if ! docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
      docker run -d --name "$NAME" -e POSTGRES_PASSWORD="$LOCAL_ONLY" -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
    elif ! docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
      docker start "$NAME" >/dev/null
    fi
    wait_ready
    if [ -z "$(psql_owner -Atc "SELECT 1 FROM pg_database WHERE datname='$DB'")" ]; then build_database; else echo "database '$DB' already there (use 'reset' to rebuild it)"; fi
    ;;
  reset)
    psql_owner -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
    build_database
    ;;
  psql) exec docker exec -it "$NAME" psql -U postgres -d "$DB" ;;
  down) docker rm -f "$NAME" >/dev/null && echo "removed $NAME" ;;
  *) sed -n 2,7p "${BASH_SOURCE[0]}"; exit 2 ;;
esac
