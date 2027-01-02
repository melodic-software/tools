from __future__ import annotations

import contextlib
import os
import signal
import subprocess
import sys
import time
from dataclasses import dataclass

POLL_INTERVAL_SECONDS = 0.05
EXIT_TIMEOUT = 124
EXIT_KILLED = 137
EXIT_STOPPED = 143
EXIT_SIGNAL_BASE = 128


@dataclass
class RunState:
    stop_requested: bool = False
    killed: bool = False
    child_reaped: bool = False
    child_code: int = 0


def group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def signal_group(pgid: int, sig: signal.Signals) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(pgid, sig)


def status_to_exit_code(status: int) -> int:
    if os.WIFEXITED(status):
        return os.WEXITSTATUS(status)
    if os.WIFSIGNALED(status):
        return EXIT_SIGNAL_BASE + os.WTERMSIG(status)
    return 1


def poll_child(pid: int, pgid: int, state: RunState) -> bool:
    if state.child_reaped:
        return True
    try:
        waited, status = os.waitpid(pid, os.WNOHANG | os.WUNTRACED)
    except ChildProcessError:
        state.child_reaped = True
        return True
    if waited == 0:
        return False
    if os.WIFSTOPPED(status):
        signal_group(pgid, signal.SIGCONT)
        return False
    state.child_reaped = True
    state.child_code = status_to_exit_code(status)
    return True


def terminate_group(
    pid: int, pgid: int, kill_after_seconds: float, state: RunState
) -> None:
    signal_group(pgid, signal.SIGTERM)
    signal_group(pgid, signal.SIGCONT)
    kill_deadline = time.monotonic() + kill_after_seconds
    while not poll_child(pid, pgid, state) or group_alive(pgid):
        if time.monotonic() >= kill_deadline:
            state.killed = True
            signal_group(pgid, signal.SIGKILL)
            break
        time.sleep(POLL_INTERVAL_SECONDS)
    while not poll_child(pid, pgid, state) or group_alive(pgid):
        time.sleep(POLL_INTERVAL_SECONDS)


def wait_for_child(
    pid: int,
    pgid: int,
    timeout_seconds: float,
    kill_after_seconds: float,
    state: RunState,
) -> int:
    deadline = time.monotonic() + timeout_seconds
    while not poll_child(pid, pgid, state):
        if state.stop_requested:
            terminate_group(pid, pgid, kill_after_seconds, state)
            return EXIT_STOPPED
        if time.monotonic() >= deadline:
            terminate_group(pid, pgid, kill_after_seconds, state)
            return EXIT_KILLED if state.killed else EXIT_TIMEOUT
        time.sleep(POLL_INTERVAL_SECONDS)
    if group_alive(pgid):
        terminate_group(pid, pgid, kill_after_seconds, state)
    return state.child_code


def read_foreground_group() -> int | None:
    try:
        return os.tcgetpgrp(0)
    except OSError:
        return None


def set_foreground_group(pgid: int) -> None:
    with contextlib.suppress(OSError):
        os.tcsetpgrp(0, pgid)


def main() -> int:
    if len(sys.argv) < 5:
        return 2
    timeout_seconds = float(sys.argv[1])
    kill_after_seconds = float(sys.argv[2])
    gate_pgrp = int(sys.argv[3])
    command = sys.argv[4:]

    state = RunState()

    def handle_stop(_signum: int, _frame: object) -> None:
        state.stop_requested = True

    signal.signal(signal.SIGTTOU, signal.SIG_IGN)
    signal.signal(signal.SIGTTIN, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, handle_stop)
    signal.signal(signal.SIGHUP, handle_stop)
    signal.signal(signal.SIGINT, handle_stop)

    orig_pgrp = read_foreground_group()
    restore_pgrp = orig_pgrp if orig_pgrp == gate_pgrp else None
    proc = subprocess.Popen(  # noqa: S603  # false-positive: executes user-specified command for host-gate
        command, preexec_fn=os.setpgrp
    )
    pgid = proc.pid
    if restore_pgrp is not None:
        set_foreground_group(pgid)
    try:
        return wait_for_child(
            proc.pid, pgid, timeout_seconds, kill_after_seconds, state
        )
    finally:
        if restore_pgrp is not None and read_foreground_group() == pgid:
            set_foreground_group(restore_pgrp)


if __name__ == "__main__":
    raise SystemExit(main())
