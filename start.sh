#!/bin/sh
# Starts the bot in Docker. A mounted data folder often belongs to root, so hand
# it to the "node" user first, then give up root before the bot runs.
set -e
if [ "$(id -u)" = 0 ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR" || echo "Could not change the owner of $DATA_DIR. Trying to start anyway."
  exec setpriv --reuid=node --regid=node --init-groups node /app/bot.js
fi
exec node /app/bot.js
