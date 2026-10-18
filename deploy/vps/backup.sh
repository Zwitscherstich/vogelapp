#!/usr/bin/env bash
# Rolling backup: one file per weekday, so each backup overwrites the one from
# a week ago and there are never more than 7. Run daily from cron, e.g.
#   15 3 * * * /opt/vogelapp/backup.sh
# Restore steps are in README.md.
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p backups
day=$(date +%a)   # Mon, Tue, ...

# Database: the app tables (public) and the photo index (storage). Dumped as
# the superuser because the storage tables belong to the storage service.
docker compose exec -T db pg_dump -U supabase_admin -Fc -n public -n storage postgres \
  > "backups/db-$day.dump.tmp"
mv "backups/db-$day.dump.tmp" "backups/db-$day.dump"

# Photo files themselves.
tar -czf "backups/photos-$day.tar.gz.tmp" -C volumes storage
mv "backups/photos-$day.tar.gz.tmp" "backups/photos-$day.tar.gz"
