#!/usr/bin/env bash
# Copy the two built files to a Home Assistant running on another machine.
#
# The compose file in .docker/ bind-mounts dist/ into a container on this
# machine, which needs nothing from this script. This is for an instance that
# lives elsewhere and is reached over ssh.
#
# Env:  HA_DEV_SSH         ssh target, e.g. user@host
#       HA_DEV_CONFIG      Home Assistant's config directory on that host
#       HA_DEV_RSYNC_PATH  optional, rsync on the far side, e.g. "sudo -n rsync"
#                          when the config directory is root-owned
#       RSYNC_RSH          optional, read by rsync itself: the ssh command,
#                          e.g. "ssh -i ~/.ssh/some_key"
#
# No restart: Home Assistant serves /config/www straight from disk. Hard-reload
# the browser.
set -euo pipefail

: "${HA_DEV_SSH:?set HA_DEV_SSH to the ssh target, e.g. user@host}"
: "${HA_DEV_CONFIG:?set HA_DEV_CONFIG to the config directory on that host}"

cd "$(dirname "$0")/.."

rsync ${HA_DEV_RSYNC_PATH:+--rsync-path="$HA_DEV_RSYNC_PATH"} \
  dist/weather-alerts-card.js dist/weather-alerts-card-editor.js \
  "$HA_DEV_SSH:$HA_DEV_CONFIG/www/"

echo "deployed to $HA_DEV_SSH:$HA_DEV_CONFIG/www/"
