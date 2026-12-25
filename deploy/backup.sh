#!/usr/bin/env bash
# Daily backup on the server, keeping 14 days. Cron: 15 2 * * * /opt/crestfield/deploy/backup.sh
set -euo pipefail
umask 077; cd "$(dirname "$0")"; dir="${BACKUP_DIR:-/var/backups/crestfield}"; mkdir -p "$dir"
file="$dir/crestfield-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose -f compose.yml exec -T db pg_dump -U crestfield --format=custom --no-owner crestfield > "$file.part"
docker compose -f compose.yml exec -T db pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"
find "$dir" -name 'crestfield-*.dump' -mtime +14 -delete
