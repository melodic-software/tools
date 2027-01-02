#!/usr/bin/env bash
set -uo pipefail
unset HOST_GATE_SLOTS HOST_GATE_MIN_FREE_MIB HOST_GATE_MINUTES HOST_GATE_HELD

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENGINE="$SCRIPT_DIR/host-gate.sh"

FAILED=0
CASE_NUM=0
pass() {
  CASE_NUM=$((CASE_NUM + 1))
  printf 'ok %d - %s\n' "$CASE_NUM" "$1"
}
fail() {
  CASE_NUM=$((CASE_NUM + 1))
  FAILED=$((FAILED + 1))
  printf 'not ok %d - %s\n' "$CASE_NUM" "$1"
  if [[ -n "${2:-}" ]]; then printf '  %s\n' "$2"; fi
}

for tool in flock timeout; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "1..0 # SKIP $tool not available"
    exit 0
  fi
done

WORK="$(mktemp -d)" || exit 2
# shellcheck disable=SC2329 # false-positive: the EXIT trap calls it
cleanup() {
  touch "$WORK"/release.{a,b,c,held,low,stopped}
  wait
  rm -rf "$WORK"
}
trap cleanup EXIT
export XDG_RUNTIME_DIR="$WORK/runtime" HOST_GATE_MIN_FREE_MIB=0
mkdir -p "$XDG_RUNTIME_DIR"
LOCK_DIR="$XDG_RUNTIME_DIR/host-gate-$(id -u)"

run() {
  timeout 30 bash "$ENGINE" "$@" >"$WORK/out" 2>"$WORK/err" </dev/null
  RC=$?
  OUT="$(<"$WORK/out")"
  ERR="$(<"$WORK/err")"
}
within() {
  local tenths="$1"
  shift
  while ! "$@"; do
    ((tenths-- > 0)) || return 1
    sleep 0.1
  done
}
says() { grep -qF -- "$2" "$1"; }
has_ended() { ! kill -0 "$1" 2>/dev/null; }

cat >"$WORK/hold.sh" <<'EOF'
touch "$1/started.$2"
until [ -e "$1/release.$2" ]; do sleep 0.05; done
EOF
hold() {
  bash "$ENGINE" sh "$WORK/hold.sh" "$WORK" "$1" >/dev/null 2>"$WORK/err.$1" </dev/null &
}
started() { [[ -e "$WORK/started.$1" ]]; }

run --help
if ((RC == 0)) && [[ "$OUT" == usage:*HOST_GATE_SLOTS*HOST_GATE_MIN_FREE_MIB*HOST_GATE_MINUTES* ]]; then
  pass "--help prints usage with every setting and exits 0"
else
  fail "--help should exit 0 with usage" "rc=$RC out=$OUT err=$ERR"
fi

HOST_GATE_SLOTS=3 run --status
if ((RC == 0)) && [[ "$OUT" == "slots: 3"*"locked slots: 0"*"lock directory: $LOCK_DIR"*"available MiB: "* ]]; then
  pass "--status prints slots, locked slots, lock directory and available memory"
else
  fail "--status should describe the gate" "rc=$RC out=$OUT err=$ERR"
fi

run
rc_none=$RC err_none=$ERR
run --
rc_separator=$RC
run --bogus
rc_option=$RC
if ((rc_none == 2 && rc_separator == 2 && rc_option == 2)) && [[ "$err_none" == *"usage:"* ]]; then
  pass "a missing command or an unknown option exits 2 with usage"
else
  fail "usage errors should exit 2" "none=$rc_none separator=$rc_separator option=$rc_option err=$err_none"
fi

refuses() {
  local setting="$1" value
  shift
  for value in "$@"; do
    (
      export "$setting=$value"
      run touch "$WORK/ran"
      [[ "$RC" == 2 && "$ERR" == *"$setting must be"* && ! -e "$WORK/ran" ]]
    ) || {
      fail "$setting=$value should exit 2 and not run the command"
      return
    }
  done
  pass "an invalid $setting exits 2 and does not run the command"
}
refuses HOST_GATE_SLOTS 0 -1 two 1.5 '1 2' 08
refuses HOST_GATE_MINUTES 0 0.0 -1 soon 5m
refuses HOST_GATE_MIN_FREE_MIB -1 2G 010

run -- sh -c 'printf "%s|" "$@"; exit 7' sh 'two words' '' --status
if ((RC == 7)) && [[ "$OUT" == 'two words||--status|' ]]; then
  pass "the exit code and the arguments pass through"
else
  fail "exit code and arguments should pass through" "rc=$RC out=$OUT err=$ERR"
fi
run sh -c 'exit 75'
if ((RC == 75)); then
  pass "a command that exits with the code for a taken slot is not run again"
else
  fail "exit 75 should pass through" "rc=$RC err=$ERR"
fi
if [[ "$(printf 'words' | bash "$ENGINE" cat)" == words ]]; then
  pass "the command reads standard input"
else
  fail "standard input should reach the command"
fi

run sh -c 'nice; printf "%s\n" "$UseSharedCompilation"; ls -l /proc/self/fd 2>/dev/null'
if ((RC == 0)) && [[ "$OUT" == 19$'\n'false* && "$OUT" != *slot-* ]]; then
  pass "the command runs at nice 19, without a shared compiler or the lock descriptor"
else
  fail "the command should run idle and without the lock" "rc=$RC out=$OUT err=$ERR"
fi
if [[ "$(stat -c %a "$LOCK_DIR")" == 700 ]]; then
  pass "only this user can open the lock directory"
else
  fail "lock directory should have mode 700" "$(stat -c %a "$LOCK_DIR")"
fi

HOST_GATE_SLOTS=1 run bash "$ENGINE" echo nested
if ((RC == 0)) && [[ "$OUT" == nested && -z "$ERR" ]]; then
  pass "a gated command that uses the gate again does not wait for itself"
else
  fail "nested use should not take a second slot" "rc=$RC out=$OUT err=$ERR"
fi

HOST_GATE_MINUTES=0.005 run sleep 30
if ((RC == 124)) && [[ "$ERR" == *"timed out after 0.005 minutes"*HOST_GATE_MINUTES* ]]; then
  pass "a command over the limit exits 124 and names HOST_GATE_MINUTES"
else
  fail "timeout should exit 124 with a diagnostic" "rc=$RC err=$ERR"
fi

export HOST_GATE_SLOTS=2
hold a
pid_a=$!
hold b
if within 100 started a && within 100 started b && [[ ! -s "$WORK/err.a" && ! -s "$WORK/err.b" ]]; then
  pass "two slots run two commands at once"
else
  fail "two commands should run at once" "$(cat "$WORK"/err.?)"
fi
hold c
if within 100 says "$WORK/err.c" "all slots are taken (2)" && ! started c; then
  pass "a third command waits while both slots are taken"
else
  fail "a third command should wait" "$(<"$WORK/err.c")"
fi
run --status
if [[ "$OUT" == *"locked slots: 2"* ]]; then
  pass "--status counts the locked slots"
else
  fail "--status should count 2 locked slots" "$OUT"
fi
touch "$WORK/release.b"
if within 100 started c && ! has_ended "$pid_a"; then
  pass "the third command starts when either slot frees"
else
  fail "the third command should take the slot that freed" "$(<"$WORK/err.c")"
fi
touch "$WORK"/release.{a,c}
wait

hold held
within 100 started held
HOST_GATE_MIN_FREE_MIB=999999999 hold low
if within 100 says "$WORK/err.low" "waiting 1s for memory" && ! started low; then
  pass "a command waits for memory while another slot is locked"
else
  fail "low memory should delay the start" "$(<"$WORK/err.low")"
fi
touch "$WORK/release.held"
if within 100 started low; then
  pass "it starts once no other slot is locked"
else
  fail "the start should follow the release of the other slot" "$(<"$WORK/err.low")"
fi
touch "$WORK/release.low"
wait

HOST_GATE_SLOTS=1 hold stopped
pid=$!
within 100 started stopped
kill -TERM "$pid"
if within 100 has_ended "$pid"; then
  wait "$pid"
  rc_stopped=$?
  run --status
  if ((rc_stopped == 143 && RC == 0)) && [[ "$OUT" == *"locked slots: 0"* ]] && ! pgrep -f "hold.sh $WORK stopped" >/dev/null; then
    pass "stopping the gate stops its command and frees the slot"
  else
    fail "a stopped gate should leave nothing behind" "rc_stopped=$rc_stopped rc_status=$RC out=$OUT"
  fi
else
  fail "the gate should end when it is stopped"
fi
if [[ -z "$(find "$LOCK_DIR" -name 'ticket.*')" ]]; then
  pass "no ticket is left behind"
else
  fail "tickets should be removed" "$(ls "$LOCK_DIR")"
fi

mkdir "$WORK/foreign"
ln -s "$WORK" "$WORK/foreign/host-gate-$(id -u)"
XDG_RUNTIME_DIR="$WORK/foreign" run true
if ((RC == 2)) && [[ "$ERR" == *"lock directory"* ]]; then
  pass "a symbolic link in place of the lock directory exits 2"
else
  fail "a linked lock directory should be refused" "rc=$RC err=$ERR"
fi
XDG_RUNTIME_DIR="$WORK/foreign" run --status
if ((RC == 2)) && [[ "$ERR" == *"lock directory"* ]]; then
  pass "--status refuses a symbolic link in place of the lock directory"
else
  fail "--status should refuse a linked lock directory" "rc=$RC err=$ERR"
fi

if command -v python3 >/dev/null 2>&1; then
  pty_out="$(python3 "$SCRIPT_DIR/pty-check.py" read "$ENGINE")"
  rc_pty=$?
  if ((rc_pty == 0)) && [[ "$pty_out" == *"got:hello"* ]]; then
    pass "a command on an interactive terminal reads from the terminal"
  else
    fail "an interactive terminal command should read without SIGTTIN" "rc=$rc_pty out=$pty_out"
  fi

  python3 "$SCRIPT_DIR/pty-check.py" timeout "$ENGINE" "$WORK/pty-timeout.pid" >/dev/null 2>&1
  rc_pty_timeout=$?
  if ((rc_pty_timeout == 124)); then
    pass "a terminal command reaching the time limit ends its descendants and exits 124"
  else
    fail "a terminal timeout should end descendants and exit 124" "rc=$rc_pty_timeout"
  fi

  python3 "$SCRIPT_DIR/pty-check.py" stop "$ENGINE" "$WORK/pty-stop.pid" >/dev/null 2>&1
  rc_pty_stop=$?
  if ((rc_pty_stop == 143)); then
    pass "stopping a terminal gate ends its descendants and exits 143"
  else
    fail "stopping a terminal gate should end descendants and exit 143" "rc=$rc_pty_stop"
  fi

  python3 "$SCRIPT_DIR/pty-check.py" orphan "$ENGINE" "$WORK/pty-orphan.pid" >/dev/null 2>&1
  rc_pty_orphan=$?
  if ((rc_pty_orphan == 7)); then
    pass "a terminal command with a background child returns its own exit code promptly"
  else
    fail "a terminal command with a background child should exit 7 promptly" "rc=$rc_pty_orphan"
  fi

  pty_ctrlz="$(python3 "$SCRIPT_DIR/pty-check.py" ctrlz "$ENGINE")"
  rc_pty_ctrlz=$?
  if ((rc_pty_ctrlz == 0)) && [[ "$pty_ctrlz" == *"got:hello"* ]]; then
    pass "Ctrl-Z does not freeze a terminal gate"
  else
    fail "Ctrl-Z should leave the terminal usable" "rc=$rc_pty_ctrlz out=$pty_ctrlz"
  fi

  python3 "$SCRIPT_DIR/pty-check.py" background "$ENGINE" "$WORK/pty-bg.started" >/dev/null 2>&1
  rc_pty_bg=$?
  if ((rc_pty_bg == 0)); then
    pass "a background gate does not take the foreground terminal group"
  else
    fail "a background gate should not steal the foreground terminal group" "rc=$rc_pty_bg"
  fi
fi

cat >"$WORK/probe.sh" <<'EOF'
source "$1"
shift
while [[ "$1" == *=* ]]; do
  declare "$1"
  shift
done
"$@"
EOF
probe() { bash "$WORK/probe.sh" "$ENGINE" "$@"; }

sizes="$(
  probe slots_for 4 65536
  probe slots_for 32 65536
  probe slots_for 64 20480
  probe slots_for 64 1024
  probe slots_for "" 65536
  probe slots_for 64 ""
)"
if [[ "${sizes//$'\n'/ }" == "1 4 3 1 1 1" ]]; then
  pass "the slot count follows cores and memory, and is 1 when either is unknown"
else
  fail "automatic slot counts are wrong" "${sizes//$'\n'/ }"
fi

printf 'MemTotal: 9 kB\nMemAvailable:    4096 kB\n' >"$WORK/meminfo"
known="$(probe "meminfo=$WORK/meminfo" available_mib)"
unknown="$(probe "meminfo=$WORK/missing" available_mib)"
if [[ "$known" == 4 && -z "$unknown" ]]; then
  pass "available memory is read in MiB, and is empty when unknown"
else
  fail "available memory is wrong" "known=$known unknown=$unknown"
fi

inode="$(stat -c %i "$LOCK_DIR/slot-1.lock")"
printf '1: FLOCK  ADVISORY  WRITE 9 00:01:%s 0 EOF\n1: -> FLOCK  ADVISORY  WRITE 9 00:01:%s 0 EOF\n' \
  "$inode" "$inode" >"$WORK/locks"
contended="$(probe "locks_table=$WORK/locks" slots_by_contention 3)"
rotated="$(probe "locks_table=$WORK/missing" slots_by_contention 3)"
if [[ "${contended//$'\n'/ }" == "2 3 1" && "$(sort <<<"$rotated")" == $'1\n2\n3' ]]; then
  pass "the least contended slot comes first, and every slot is tried without /proc/locks"
else
  fail "slot order is wrong" "contended=${contended//$'\n'/ } rotated=${rotated//$'\n'/ }"
fi

if ((FAILED > 0)); then
  printf '%d of %d failed\n' "$FAILED" "$CASE_NUM"
  exit 1
fi
printf 'all %d passed\n' "$CASE_NUM"
