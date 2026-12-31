#!/bin/sh
# One encrypted backup of a cloud database, restore-tested before it is kept. Runs inside the
# Dockerfile.backup image; .github/workflows/backup.yml calls it weekly.
#   DATABASE_URL           the database to copy
#   BACKUP_AGE_RECIPIENT   the age PUBLIC key; the private key stays offline with the owner
#   writes /out/accountant-YYYYMMDD-HHMM.dump.age
set -eu
: "${DATABASE_URL:?}" "${BACKUP_AGE_RECIPIENT:?}"
umask 077
work=$(mktemp -d)
chown postgres "$work"

pg_dump -Fc --no-owner --no-privileges -f "$work/db.dump" "$DATABASE_URL"
chown postgres "$work/db.dump"

# Restore into a throwaway Postgres in this container; any error stops the backup
su=$(command -v gosu || command -v su-exec) # which one the image has depends on the Postgres version
as_pg() { "$su" postgres "$@"; }
as_pg initdb -D "$work/pg" -A trust > /dev/null
as_pg pg_ctl -D "$work/pg" -o "-k $work -c listen_addresses=''" -l "$work/pg.log" -w start > /dev/null
as_pg createdb -h "$work" restore_test
as_pg pg_restore -h "$work" -d restore_test --no-owner --exit-on-error "$work/db.dump"
as_pg psql -h "$work" -d restore_test -v ON_ERROR_STOP=1 -Atc \
  "SELECT 'Restore test: ' || (SELECT count(*) FROM \"Business\") || ' businesses, ' || (SELECT count(*) FROM \"Invoice\") || ' invoices, ' || (SELECT count(*) FROM \"JournalEntry\") || ' ledger entries'"
as_pg pg_ctl -D "$work/pg" -m immediate stop > /dev/null

out="/out/accountant-$(date +%Y%m%d-%H%M).dump.age"
age -r "$BACKUP_AGE_RECIPIENT" -o "$out" "$work/db.dump"
rm -rf "$work"
chmod 644 "$out"
echo "Backup written: $(basename "$out") ($(stat -c %s "$out") bytes)"
