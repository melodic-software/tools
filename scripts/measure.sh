#!/usr/bin/env bash
set -u
: "${RUNNER_TEMP:?}"
sf=tools/screen-feedback
case "$1" in
  repaired) ;;
  audited) git show 6bd1b3ee:$sf/browser/desk/desk.css >$sf/browser/desk/desk.css ;;
  before) git show a08dea38:$sf/browser/desk/desk.css >$sf/browser/desk/desk.css ;;
  *) exit 2 ;;
esac
run() { node --test --test-concurrency=1 "$@" 2>&1 | tee -a "$RUNNER_TEMP/full.txt" | grep -E "^(✔|✖|ℹ (tests|pass|fail))|Error|^ +[+-] " | head -150; }
run $sf/node/conversation-size.browser.test.ts
export PLAY_OUT="$RUNNER_TEMP/out/pictures-$1"
for touch in "" -touch; do
  export CASES=320-480-100-file$touch,320-480-160-file$touch,320-480-160-file-dark$touch,320-480-160-file-forced$touch,320-568-130-file$touch,320-568-160-file$touch,375-553-160-file$touch,320-640-100-file$touch,320-640-160-file$touch,320-640-160-file-dark$touch,320-640-160-file-forced$touch,390-664-100-file$touch,390-844-100-file$touch,390-844-100-file-dark$touch,390-844-100-file-forced$touch,640-400-100-file$touch,640-400-100-dark$touch,640-400-100-forced$touch,1600-900-100-file$touch
  run $sf/node/look-small.browser.test.ts
done
cat "$PLAY_OUT/log.txt"
exit 0
