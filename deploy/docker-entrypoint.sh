#!/bin/sh
# Platforms such as Fly.io mount volumes owned by root. Fix ownership of the data
# directory, then drop privileges and run the server as the unprivileged "node" user.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R node:node /data
  exec su-exec node "$@"
fi
exec "$@"
