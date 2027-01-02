#!/usr/bin/env bash
set -uo pipefail
sudo apt-get install -y --no-install-recommends xvfb xauth xdotool imagemagick openbox
mkdir -p "${TRIAL_SCREEN:?}"
xvfb-run -a -s "-screen 0 1100x800x24" bash -c 'openbox & node node/persistent-profile/drag-out.ts'
