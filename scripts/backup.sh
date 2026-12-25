#!/usr/bin/env bash
# Writes a compressed dump to ./backups (or $BACKUP_DIR). Usage: DATABASE_URL=... scripts/backup.sh
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL}"
dir="${BACKUP_DIR:-backups}"; mkdir -p "$dir"; umask 077
file="$dir/crestfield-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --file "$file" "$DATABASE_URL"
pg_restore --list "$file" > /dev/null   # fails if the dump cannot be read
echo "$file"
