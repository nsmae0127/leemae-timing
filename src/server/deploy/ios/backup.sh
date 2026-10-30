#!/usr/bin/env bash
set -euo pipefail
umask 077
exec 9>/run/lock/timing-ios-backup.lock
flock -n 9
timing_ios_backup_root=/srv/timing-ios/backups
timing_ios_stamp=$(date -u +%Y%m%dT%H%M%SZ)
timing_ios_pending="$timing_ios_backup_root/.pending-$timing_ios_stamp"
timing_ios_container=$(/usr/bin/docker --host unix:///var/run/docker.sock ps --quiet --filter label=com.docker.compose.project=timing-ios --filter label=com.docker.compose.service=redis)
test -n "$timing_ios_container"
test "$(printf '%s\n' "$timing_ios_container" | wc -l)" -eq 1
mkdir -p "$timing_ios_backup_root"
mkdir "$timing_ios_pending"
trap 'rm -rf -- "$timing_ios_pending"' EXIT
/usr/bin/docker --host unix:///var/run/docker.sock exec "$timing_ios_container" redis-cli --rdb /tmp/timing-ios-backup.rdb >/dev/null
/usr/bin/docker --host unix:///var/run/docker.sock cp "$timing_ios_container:/tmp/timing-ios-backup.rdb" "$timing_ios_pending/dump.rdb"
/usr/bin/docker --host unix:///var/run/docker.sock exec "$timing_ios_container" rm /tmp/timing-ios-backup.rdb
cp -a /srv/timing-ios/data/keys "$timing_ios_pending/keys"
cp /etc/timing/ios/server.env "$timing_ios_pending/server.env"
cp /srv/timing-ios/secrets/apple-signin.p8 "$timing_ios_pending/apple-signin.p8"
chmod -R go-rwx "$timing_ios_pending"
tar -C "$timing_ios_pending" -czf "$timing_ios_backup_root/$timing_ios_stamp.tar.gz" .
sha256sum "$timing_ios_backup_root/$timing_ios_stamp.tar.gz" > "$timing_ios_backup_root/$timing_ios_stamp.sha256"
find "$timing_ios_backup_root" -maxdepth 1 -type f \( -name '20??????T??????Z.tar.gz' -o -name '20??????T??????Z.sha256' \) -mmin +10080 -delete
