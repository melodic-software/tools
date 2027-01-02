#!/usr/bin/env bash
set -uo pipefail
bad=0
for _ in 1 2 3 4 5; do
  node --test --test-timeout=240000 "$@" || bad=$((bad + 1))
done
echo "ROUNDS THAT FAILED: $bad of 5"
exit "$bad"
