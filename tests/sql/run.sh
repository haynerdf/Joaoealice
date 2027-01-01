#!/usr/bin/env bash
# Sobe um Postgres descartável, aplica a migração 020 duas vezes e roda os testes.
set -euo pipefail
cd "$(dirname "$0")/../.."
BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1); D=$(mktemp -d)
run() { if [ "$(id -u)" = 0 ]; then chown -R postgres "$D"; su postgres -s /bin/bash -c "$1"; else bash -c "$1"; fi; }
run "$BIN/initdb -D $D/db -A trust >/dev/null && $BIN/pg_ctl -D $D/db -o \"-k $D -h ''\" -w start >/dev/null"
trap 'run "$BIN/pg_ctl -D $D/db -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
U=$([ "$(id -u)" = 0 ] && echo postgres || id -un)
psql -h "$D" -U "$U" -d postgres -q -f tests/sql/unitec.sql 2>&1 | grep -E "PASS|FALHOU|ERROR|error" | sed 's/.*NOTICE: *//'
exit "${PIPESTATUS[0]}"
