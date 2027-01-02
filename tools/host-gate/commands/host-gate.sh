#!/usr/bin/env bash
# Exit: 0 the command succeeded, or --help or --status printed,
# 2 usage or environment error,
# 124 the command reached the time limit.
set -euo pipefail
shopt -s inherit_errexit

name="${0##*/}"
self="${BASH_SOURCE[0]}"
lock_dir="${XDG_RUNTIME_DIR:-/tmp}/host-gate-$(id -u)"
meminfo=/proc/meminfo
locks_table=/proc/locks
min_free_mib="${HOST_GATE_MIN_FREE_MIB:-2048}"
minutes="${HOST_GATE_MINUTES:-30}"
cores_per_slot=8
gib_per_slot=6
kill_after_seconds=30
reselect_seconds=2
headroom_delays=(1 2 4 8 16)
slot_busy=75
ticket=""
gate_pid=""
use_job_control=0
stopped=0
interrupted=0

usage() {
  cat <<EOF
usage: $name [--] <command> [<argument>...]
       $name --status
       $name --help

Runs the command in one of a few slots that all sessions of this user share, at
idle priority and with a time limit. Waits while every slot is taken. A command
that already runs in a slot starts others without taking a second one.

  --status  print the slot count, the locked slots, the lock directory and the
            available memory

  HOST_GATE_SLOTS         slots, 1 to 999 (default: one per $cores_per_slot cores or per
                          $gib_per_slot GiB of available memory, whichever is fewer)
  HOST_GATE_MIN_FREE_MIB  with less available memory than this, and another slot
                          taken, wait briefly before the start (default: 2048)
  HOST_GATE_MINUTES       time limit of the command, such as 30 or 0.5 (default: 30)

  exit: that of the command, 124 at the time limit, 2 usage or environment error
EOF
}
say() {
  printf '%s: %s\n' "$name" "$1" >&2
}
die() {
  say "$1"
  exit 2
}
usage_error() {
  say "$1"
  usage >&2
  exit 2
}

check_settings() {
  if [[ -n "${HOST_GATE_SLOTS:-}" && ! "$HOST_GATE_SLOTS" =~ ^[1-9][0-9]{0,2}$ ]]; then
    usage_error "HOST_GATE_SLOTS must be a whole number from 1 to 999: $HOST_GATE_SLOTS"
  fi
  if [[ ! "$min_free_mib" =~ ^(0|[1-9][0-9]{0,8})$ ]]; then
    usage_error "HOST_GATE_MIN_FREE_MIB must be a whole number of MiB: $min_free_mib"
  fi
  if [[ ! "$minutes" =~ ^[0-9]{1,6}(\.[0-9]{1,6})?$ || ! "$minutes" =~ [1-9] ]]; then
    usage_error "HOST_GATE_MINUTES must be a number above 0: $minutes"
  fi
}

available_mib() {
  local key value rest
  [[ -r "$meminfo" ]] || return 0
  while read -r key value rest; do
    if [[ "$key" == MemAvailable: ]]; then
      printf '%d\n' "$((value / 1024))"
      return 0
    fi
  done <"$meminfo"
}

slots_for() {
  local cores="$1" mib="$2" by_cores by_memory
  if [[ -z "$cores" || -z "$mib" ]]; then
    printf '1\n'
    return 0
  fi
  by_cores=$((cores / cores_per_slot))
  by_memory=$((mib / 1024 / gib_per_slot))
  by_cores=$((by_cores > 1 ? by_cores : 1))
  by_memory=$((by_memory > 1 ? by_memory : 1))
  printf '%d\n' "$((by_cores < by_memory ? by_cores : by_memory))"
}

slot_count() {
  if [[ -n "${HOST_GATE_SLOTS:-}" ]]; then
    printf '%d\n' "$HOST_GATE_SLOTS"
  else
    slots_for "$(nproc 2>/dev/null || true)" "$(available_mib)"
  fi
}

lock_of() {
  printf '%s/slot-%d.lock\n' "$lock_dir" "$1"
}

count_locked_except() {
  local own="$1" lock locked=0
  for lock in "$lock_dir"/slot-*.lock; do
    if [[ -f "$lock" && ! -L "$lock" && "$lock" != "$own" ]] && ! flock -n -s "$lock" true; then
      locked=$((locked + 1))
    fi
  done
  printf '%d\n' "$locked"
}

slots_by_contention() {
  local slots="$1" table="" slot lock inode tie
  if [[ -r "$locks_table" ]]; then
    table="$(<"$locks_table")"
  fi
  for ((slot = 1; slot <= slots; slot++)); do
    lock="$(lock_of "$slot")"
    : >>"$lock"
    inode="$(stat -c %i "$lock")"
    tie="$slot"
    [[ -r "$locks_table" ]] || tie=$(((slot + $$) % slots))
    printf '%d %d %d\n' "$(grep -c ":$inode " <<<"$table" || true)" "$tie" "$slot"
  done | sort -n -k1,1 -k2,2 | cut -d ' ' -f 3
}

check_lock_dir() {
  if [[ ! -d "$lock_dir" || -L "$lock_dir" || ! -O "$lock_dir" ]]; then
    die "the lock directory cannot be made, or is not a directory of this user: $lock_dir"
  fi
}

make_lock_dir() {
  mkdir -m 0700 "$lock_dir" 2>/dev/null || true
  check_lock_dir
  chmod 0700 "$lock_dir"
}

await_headroom() {
  local own="$1" delay available others
  for delay in "${headroom_delays[@]}"; do
    available="$(available_mib)"
    others="$(count_locked_except "$own")"
    if [[ -z "$available" ]] || ((available >= min_free_mib || others == 0)); then
      return 0
    fi
    say "$available MiB available, below HOST_GATE_MIN_FREE_MIB=$min_free_mib; waiting ${delay}s for memory"
    sleep "$delay"
  done
  say "still short of memory; starting anyway"
}

start_in_slot() {
  local own="$2" idle=(nice -n 19) timeout_args=("--kill-after=$kill_after_seconds")
  printf '%d' "$$" >"$1"
  shift 2
  await_headroom "$own"
  if ionice -c3 true 2>/dev/null; then
    idle+=(ionice -c3)
  fi
  if [[ -t 0 ]]; then
    timeout_args=(--foreground "${timeout_args[@]}")
  fi
  export UseSharedCompilation=false HOST_GATE_HELD="$lock_dir"
  exec "${idle[@]}" timeout "${timeout_args[@]}" "${minutes}m" "$@"
}

# shellcheck disable=SC2329 # false-positive: the signal trap calls it
stop() {
  local running="" target
  stopped=1
  interrupted=1
  [[ -n "$gate_pid" ]] || exit 143
  running="$(<"$ticket")"
  target="${running:-$gate_pid}"
  if [[ -z "$running" ]] && ((use_job_control == 1)); then
    target="-$gate_pid"
  fi
  kill -TERM -- "$target" 2>/dev/null || true
}

try_slot() {
  local slot="$1" patience="$2" lock code
  shift 2
  lock="$(lock_of "$slot")"
  if [[ -t 0 ]]; then
    use_job_control=0
    flock -o "$patience" -E "$slot_busy" "$lock" "$BASH" "$self" --in-slot "$ticket" "$lock" "$@" <&0 &
  else
    use_job_control=1
    set -m
    flock -o "$patience" -E "$slot_busy" "$lock" "$BASH" "$self" --in-slot "$ticket" "$lock" "$@" &
    set +m
  fi
  gate_pid=$!
  while :; do
    interrupted=0
    code=0
    wait "$gate_pid" || code=$?
    ((interrupted == 1)) || break
  done
  gate_pid=""
  ((stopped == 0)) || exit 143
  if [[ -s "$ticket" ]]; then
    report_limit "$code"
    exit "$code"
  fi
  ((code == slot_busy)) || die "flock failed with exit $code on $lock"
}

report_limit() {
  case "$1" in
    124) say "timed out after $minutes minutes; set HOST_GATE_MINUTES to allow more" ;;
    137) say "the command was killed: it ran out of memory, or ignored the end of its $minutes minutes (HOST_GATE_MINUTES)" ;;
    *) ;;
  esac
}

run_gated() {
  local slots ranked slot announced=0
  make_lock_dir
  ticket="$(mktemp "$lock_dir/ticket.XXXXXX")"
  trap 'rm -f "$ticket"' EXIT
  trap stop TERM INT HUP
  while :; do
    slots="$(slot_count)"
    mapfile -t ranked < <(slots_by_contention "$slots")
    for slot in "${ranked[@]}"; do
      try_slot "$slot" -n "$@"
    done
    if ((announced == 0)); then
      say "all slots are taken ($slots); waiting for one"
      announced=1
    fi
    try_slot "${ranked[0]}" "-w$reselect_seconds" "$@"
  done
}

print_status() {
  local available locked=0
  available="$(available_mib)"
  if [[ -e "$lock_dir" || -L "$lock_dir" ]]; then
    check_lock_dir
    locked="$(count_locked_except "")"
  fi
  printf 'slots: %d\n' "$(slot_count)"
  printf 'locked slots: %d\n' "$locked"
  printf 'lock directory: %s\n' "$lock_dir"
  printf 'available MiB: %s\n' "${available:-unknown}"
}

main() {
  local tool mode=run
  case "${1:-}" in
    -h | --help)
      usage
      exit 0
      ;;
    --status | --in-slot)
      mode="${1#--}"
      shift
      ;;
    --) shift ;;
    -*) usage_error "unknown option: $1" ;;
    *) ;;
  esac
  check_settings
  for tool in flock timeout; do
    command -v "$tool" >/dev/null || die "$tool is required"
  done
  case "$mode" in
    status)
      (($# == 0)) || usage_error "--status takes no argument"
      print_status
      ;;
    in-slot) start_in_slot "$@" ;;
    *)
      (($# > 0)) || usage_error "a command is required"
      if [[ "${HOST_GATE_HELD:-}" == "$lock_dir" ]]; then
        exec -- "$@"
      fi
      run_gated "$@"
      ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
