#!/bin/sh
# Nightly Postgres backup. Keeps 14 daily + 8 weekly dumps in /backups.
set -eu
while true; do
  day=$(date +%Y%m%d)
  for db in accountant_dev accountant_v2; do
    out="/backups/daily-$db-$day.dump"
    if pg_dump -h db -U accountant -Fc "$db" > "$out.tmp"; then
      mv "$out.tmp" "$out"
      # Sunday copy becomes the weekly dump
      if [ "$(date +%u)" = "7" ]; then cp "$out" "/backups/weekly-$db-$(date +%G%V).dump"; fi
      echo "backup ok: $out"
    else
      rm -f "$out.tmp"
      echo "backup FAILED for $db at $(date)" >&2
    fi
  done
  find /backups -name 'daily-*.dump' -mtime +14 -delete
  find /backups -name 'weekly-*.dump' -mtime +56 -delete
  sleep 86400
done
