#!/usr/bin/env bash
# Replaces the local docker database with a fresh snapshot of production,
# so local dev shows the same numbers as the live backoffice.
set -euo pipefail

SERVER="${MPK_SERVER:-root@134.209.29.101}"
TMP=$(mktemp -t mpk_snapshot).sql.gz

echo "==> Dumping production database"
ssh "$SERVER" 'pg_dump "$(grep -o "postgresql://[^\"]*" /opt/mpk-backoffice/.env.local | head -1)" --no-owner --no-privileges | gzip' > "$TMP"

echo "==> Restoring into local docker postgres (mpk-backoffice-db-1)"
docker exec mpk-backoffice-db-1 psql -U admin mpk_backoffice -q -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' 2>/dev/null
gunzip -c "$TMP" | docker exec -i mpk-backoffice-db-1 psql -U admin mpk_backoffice -q
rm -f "$TMP"

docker exec mpk-backoffice-db-1 psql -U admin mpk_backoffice -tAc \
  'SELECT count(*) || '"'"' transactions, latest '"'"' || to_char(max(date), '"'"'DD.MM.YYYY'"'"') FROM "Transaction"'
echo "Local database now mirrors production. Restart the dev server if it was running."
