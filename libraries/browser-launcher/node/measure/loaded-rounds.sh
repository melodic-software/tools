#!/usr/bin/env bash
set -uo pipefail
together=$1 kind=$2
readonly ROUND_LIMIT_SECONDS=300
folder=$(mktemp -d "${TMPDIR:-/tmp}/rounds-XXXXXX")
bad=0
run_one() {
  REACH_STAGES=$folder/$1.stages timeout "$ROUND_LIMIT_SECONDS" node --test --test-timeout=60000 --test-name-pattern="in every window|same moment|site is cleared|after clearing" "node/persistent-profile/persistent-profile.$kind.ts" >"$folder/$1" 2>&1
}
for one in 1 2 3 4 5 6 7 8; do
  copies=()
  for two in $(seq "$together"); do
    run_one "$one-$two" &
    copies+=("$!")
  done
  for index in "${!copies[@]}"; do
    name=$one-$((index + 1))
    wait "${copies[$index]}"
    code=$?
    echo "ROUND $name ended with $code"
    if [[ $code -eq 0 ]]; then
      grep -E "^  [✖✔]" "$folder/$name"
    else
      bad=$((bad + 1))
      cat "$folder/$name"
      sed 's/^/STAGE /' "$folder/$name.stages"
    fi
  done
done
echo "LOADED ROUNDS THAT FAILED: $bad of $((8 * together))"
exit "$bad"
