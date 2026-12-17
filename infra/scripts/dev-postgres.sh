#!/usr/bin/env bash
# Project-local PostgreSQL for development: data in .dev/pgdata, port 54329,
# trust auth on 127.0.0.1 only. Does not touch any system PostgreSQL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="$ROOT/.dev/pgdata"
SOCK="$ROOT/.dev/pgsock"
LOG="$ROOT/.dev/postgres.log"
PORT="${CF_PG_PORT:-54329}"

case "${1:-start}" in
  start)
    mkdir -p "$SOCK"
    if [ ! -f "$DATA/PG_VERSION" ]; then
      initdb -D "$DATA" -U circuitforge --auth=trust --encoding=UTF8 --locale=C >/dev/null
      echo "listen_addresses = '127.0.0.1'" >> "$DATA/postgresql.conf"
    fi
    if pg_ctl -D "$DATA" status >/dev/null 2>&1; then
      echo "postgres already running on 127.0.0.1:$PORT"
    else
      pg_ctl -D "$DATA" -l "$LOG" -o "-p $PORT -k $SOCK" -w start >/dev/null
      echo "postgres started on 127.0.0.1:$PORT"
    fi
    for db in circuitforge circuitforge_test; do
      psql -h 127.0.0.1 -p "$PORT" -U circuitforge -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 \
        || psql -h 127.0.0.1 -p "$PORT" -U circuitforge -d postgres -qc "CREATE DATABASE $db"
    done
    ;;
  stop)
    pg_ctl -D "$DATA" -m fast stop || true
    ;;
  status)
    pg_ctl -D "$DATA" status
    ;;
  *)
    echo "usage: $0 start|stop|status" >&2
    exit 2
    ;;
esac
