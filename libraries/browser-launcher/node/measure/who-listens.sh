#!/usr/bin/env bash
set -uo pipefail
root=$(git rev-parse --show-toplevel)
git worktree add "$root/before" origin/main
run() { node node/persistent-profile/who-listens.ts "$@"; }
run "before, as it comes" "$root/before"
run "now, as it comes" "$root"
run "now, persistentProfile false" "$root" '{"persistentProfile": false}'
run "now, headedBrowsers local-chromium" "$root" '{"headedBrowsers": ["local-chromium"]}'
