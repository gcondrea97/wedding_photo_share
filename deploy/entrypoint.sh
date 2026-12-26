#!/bin/sh
set -eu
umask 077
# The mounted volume may be root-owned on first boot. Only manage the app's subdirectory.
if [ "$(id -u)" = 0 ]; then
  install -d -m 0700 -o node -g node /data/wedding
  exec gosu node "$@"
fi
exec "$@"
