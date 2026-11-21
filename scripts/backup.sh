#!/bin/sh
# Nightly Postgres backup. Keeps 14 daily + 8 weekly dumps in /backups.
set -eu
while true; do
  day=$(date +%Y%m%d)
  out="/backups/daily-$day.dump"
  if pg_dump -h db -U accountant -Fc accountant_v2 > "$out.tmp"; then
    mv "$out.tmp" "$out"
    # Sunday copy becomes the weekly dump
    if [ "$(date +%u)" = "7" ]; then cp "$out" "/backups/weekly-$(date +%G%V).dump"; fi
    find /backups -name 'daily-*.dump' -mtime +14 -delete
    find /backups -name 'weekly-*.dump' -mtime +56 -delete
    echo "backup ok: $out"
  else
    rm -f "$out.tmp"
    echo "backup FAILED at $(date)" >&2
  fi
  sleep 86400
done
