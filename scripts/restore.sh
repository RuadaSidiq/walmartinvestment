#!/usr/bin/env bash
# Restores a dump into an EMPTY database. Usage: DATABASE_URL=... scripts/restore.sh file.dump
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL}"; file="${1:?Name the dump file}"
n="$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")"
if [ "$n" != 0 ]; then echo "The target database already has $n tables. Create an empty one and restore into that." >&2; exit 1; fi
pg_restore --no-owner --exit-on-error --single-transaction --dbname "$DATABASE_URL" "$file"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select case when coalesce(sum(amount) filter (where side='D'),0)=coalesce(sum(amount) filter (where side='C'),0) then 'Restored. Ledger balances.' else 'WARNING: ledger does not balance' end from ledger_entries"
