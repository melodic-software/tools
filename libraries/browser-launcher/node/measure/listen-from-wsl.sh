#!/usr/bin/env bash
set -euo pipefail
cd ~/tools/libraries/browser-launcher
xvfb-run -a -s "-screen 0 1100x800x24" node/measure/who-listens.sh
