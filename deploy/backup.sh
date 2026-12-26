#!/bin/sh
set -eu
data=/srv/wedding/data
disk=/mnt/wedding-backup
exec 9>/run/wedding-backup.lock
flock -n 9 || exit 0
trap 'if [ "$?" -ne 0 ]; then rm -f "$data/backup.status"; fi' EXIT
mountpoint -q "$disk"
test -d "$disk/snapshots"
test "$(findmnt -no UUID -T "$disk")" = "$(cat /srv/wedding/config/backup.uuid)"
docker run --rm --network none --user node --cpus=1 --memory=512m \
  --mount "type=bind,src=$data,dst=/data/wedding" \
  --mount "type=bind,src=$disk/snapshots,dst=/backup" \
  wedding-photo-share:local node dist/server/backup.js
