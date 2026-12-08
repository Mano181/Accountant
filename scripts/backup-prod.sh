#!/bin/sh
# Production backup service (docker-compose.prod.yml). Usage: backup-prod.sh [loop|once]
#
# Each run: pg_dump -Fc -> /backups (14 daily + 8 weekly kept) -> age-encrypt with the owner's PUBLIC
# key -> rclone to the off-site remote (14 daily + 8 weekly + 12 monthly kept) -> /backups/status.json.
# Weekly: restore the latest dump into a scratch database as a self-test.
# The server holds only the public key, so it cannot decrypt what it uploads.
# A failed upload never deletes anything local and is retried on the next run.
set -u

BACKUPS=${BACKUPS_DIR:-/backups}
STATUS="$BACKUPS/status.json"
DB=${PGDATABASE:?PGDATABASE is required}
RECIPIENT=${BACKUP_AGE_RECIPIENT:-}
REMOTE=${RCLONE_REMOTE:-}
export RCLONE_CONFIG=${RCLONE_CONFIG:-/secrets/rclone.conf}
HOUR=${BACKUP_HOUR:-2}
SCRATCH_DB=backup_selftest
WORK=/tmp/backup-work

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "$(now) $*" >&2; }

# Merge a JSON object into status.json atomically (temp file in the same directory, then rename).
status_merge() {
  cur='{}'
  [ -s "$STATUS" ] && cur=$(cat "$STATUS")
  printf '%s' "$cur" | jq -c --argjson n "$1" '(if type == "object" then . else {} end) + $n' > "$STATUS.tmp" \
    && chmod 644 "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
}

# Secrets must never reach logs or status.json: strip anything that looks like a token or key.
scrub() { printf '%s' "$1" | tr '\n' ' ' | sed -E 's/age1[a-z0-9]+/<recipient>/g; s/"?(access_token|refresh_token|token|client_secret)"?[ :=]+[^ ,}]+/<redacted>/g' | cut -c1-300; }

local_backup() {
  day=$(date +%Y%m%d)
  out="$BACKUPS/daily-$DB-$day.dump"
  if ! pg_dump -Fc "$DB" > "$out.tmp" 2> "$WORK/pg_dump.err"; then
    rm -f "$out.tmp"
    log "pg_dump FAILED: $(scrub "$(cat "$WORK/pg_dump.err")")"
    return 1
  fi
  if ! pg_restore -l "$out.tmp" > /dev/null 2>&1; then
    rm -f "$out.tmp"; log "dump failed verification (pg_restore -l)"; return 1
  fi
  chmod 644 "$out.tmp"; mv "$out.tmp" "$out"
  # Sunday's dump also becomes the weekly one
  if [ "$(date +%u)" = "7" ]; then cp "$out" "$BACKUPS/weekly-$DB-$(date +%G%V).dump"; chmod 644 "$BACKUPS/weekly-$DB-$(date +%G%V).dump"; fi
  find "$BACKUPS" -maxdepth 1 -name 'daily-*.dump' -mtime +14 -delete
  find "$BACKUPS" -maxdepth 1 -name 'weekly-*.dump' -mtime +56 -delete
  bytes=$(wc -c < "$out" | tr -d ' ')
  status_merge "$(jq -nc --arg t "$(now)" --arg f "$(basename "$out")" --argjson b "$bytes" '{lastLocalAt:$t,lastLocalFile:$f,lastLocalBytes:$b}')"
  log "local backup ok: $out ($bytes bytes)"
}

# Encrypt one local dump and copy it to the remote. Unless $2 is "force", skip it when it is already there.
# (Today's dump is forced: a second run on the same day replaces the earlier copy.)
upload_one() {
  f=$1; name=$(basename "$f")
  if [ "${2:-}" != force ] && [ -n "$(rclone lsf "$REMOTE/$name.age" 2>/dev/null)" ]; then return 0; fi
  age -r "$RECIPIENT" -o "$WORK/$name.age" "$f" || return 1
  rclone copyto "$WORK/$name.age" "$REMOTE/$name.age" 2> "$WORK/rclone.err" || { rm -f "$WORK/$name.age"; return 1; }
  rm -f "$WORK/$name.age"
  log "uploaded $name.age"
}

offsite() {
  [ -n "$RECIPIENT" ] || { echo "BACKUP_AGE_RECIPIENT is not set"; return 1; }
  [ -n "$REMOTE" ] || { echo "RCLONE_REMOTE is not set"; return 1; }
  [ -s "$RCLONE_CONFIG" ] || { echo "rclone config not found at $RCLONE_CONFIG"; return 1; }
  : > "$WORK/rclone.err"
  # Newest first: today's daily, any earlier ones still missing after a failed night, and the weeklies.
  first=force
  for f in $(ls -1t "$BACKUPS"/daily-*.dump 2>/dev/null | head -3) $(ls -1t "$BACKUPS"/weekly-*.dump 2>/dev/null | head -2); do
    upload_one "$f" $first || { scrub "upload of $(basename "$f") failed: $(cat "$WORK/rclone.err" 2>/dev/null)"; return 1; }
    first=
  done
  # Monthly copy: made on the remote itself from the newest daily upload.
  newest=$(ls -1t "$BACKUPS"/daily-*.dump 2>/dev/null | head -1)
  if [ -n "$newest" ]; then
    n=$(basename "$newest"); m="monthly-$DB-$(date +%Y%m).dump.age"
    if [ -z "$(rclone lsf "$REMOTE/$m" 2>/dev/null)" ]; then
      rclone copyto "$REMOTE/$n.age" "$REMOTE/$m" 2> "$WORK/rclone.err" || { scrub "monthly copy failed: $(cat "$WORK/rclone.err")"; return 1; }
    fi
  fi
  # Retention on the remote, only after a good upload: 14 daily, 8 weekly, 12 monthly.
  rclone delete "$REMOTE" --include 'daily-*.dump.age' --min-age 15d 2> "$WORK/rclone.err" \
    && rclone delete "$REMOTE" --include 'weekly-*.dump.age' --min-age 57d 2>> "$WORK/rclone.err" \
    && rclone delete "$REMOTE" --include 'monthly-*.dump.age' --min-age 366d 2>> "$WORK/rclone.err" \
    || { scrub "remote cleanup failed: $(cat "$WORK/rclone.err")"; return 1; }
  return 0
}

restore_test() {
  latest=$(ls -1t "$BACKUPS"/daily-*.dump 2>/dev/null | head -1)
  [ -n "$latest" ] || return 1
  psql -d postgres -qc "DROP DATABASE IF EXISTS $SCRATCH_DB" -c "CREATE DATABASE $SCRATCH_DB" > /dev/null 2>&1 || return 1
  ok=1
  if pg_restore -d "$SCRATCH_DB" --no-owner "$latest" > "$WORK/restore.err" 2>&1; then
    for t in '"User"' '"Business"' '"Invoice"' '"JournalEntry"'; do
      psql -d "$SCRATCH_DB" -Atqc "SELECT count(*) FROM $t" > /dev/null 2>&1 || { ok=0; echo "table $t missing or unreadable" > "$WORK/restore.err"; }
    done
  else
    ok=0
  fi
  psql -d postgres -qc "DROP DATABASE IF EXISTS $SCRATCH_DB" > /dev/null 2>&1
  [ "$ok" = 1 ] && return 0
  log "restore test FAILED: $(scrub "$(head -c 300 "$WORK/restore.err")")"
  return 1
}

maybe_restore_test() {
  # Weekly: run when never run, the last one failed (retry every cycle), or it is 6+ days old
  if jq -e '(.lastRestoreTestOk != true) or ((.lastRestoreTestAt // "") < (now - 6 * 86400 | todate))' "$STATUS" > /dev/null 2>&1; then
    if restore_test; then okv=true; else okv=false; fi
    status_merge "$(jq -nc --arg t "$(now)" --argjson ok "$okv" '{lastRestoreTestAt:$t,lastRestoreTestOk:$ok}')"
    log "restore test ok=$okv"
  fi
}

run_once() {
  mkdir -p "$WORK" "$BACKUPS"
  if local_backup; then
    if err=$(offsite); then
      status_merge "$(jq -nc --arg t "$(now)" '{lastOffsiteAt:$t,lastOffsiteOk:true,lastOffsiteError:null}')"
    else
      log "off-site FAILED: $err"
      status_merge "$(jq -nc --arg e "$err" '{lastOffsiteOk:false,lastOffsiteError:$e}')"
    fi
    maybe_restore_test
  fi
  status_merge "$(jq -nc --arg t "$(now)" '{lastRunAt:$t}')"
}

locked_run() {
  ( flock -n 9 || { log "another backup is running"; exit 0; }; run_once ) 9> /tmp/backup.lock
}

secs_until_hour() {
  now_s=$(date +%s)
  target=$(date -d "$(date +%Y-%m-%d) $HOUR:00:00" +%s)
  [ "$target" -le "$now_s" ] && target=$(( target + 86400 ))
  echo $(( target - now_s ))
}

case "${1:-loop}" in
  once) locked_run ;;
  loop)
    # First start: back up now if today has no dump yet, so a new install is covered at once.
    [ -e "$BACKUPS/daily-$DB-$(date +%Y%m%d).dump" ] || locked_run
    while true; do
      sleep "$(secs_until_hour)"
      locked_run
    done
    ;;
  *) echo "usage: backup-prod.sh [loop|once]" >&2; exit 2 ;;
esac
