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


@dataclass
class RunState:
    stop_requested: bool = False
    killed: bool = False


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


def terminate_group(
    proc: subprocess.Popen[bytes], pgid: int, kill_after_seconds: float, state: RunState
) -> None:
    signal_group(pgid, signal.SIGTERM)
    kill_deadline = time.monotonic() + kill_after_seconds
    while proc.poll() is None or group_alive(pgid):
        if time.monotonic() >= kill_deadline:
            state.killed = True
            signal_group(pgid, signal.SIGKILL)
            break
        time.sleep(POLL_INTERVAL_SECONDS)
    while proc.poll() is None or group_alive(pgid):
        time.sleep(POLL_INTERVAL_SECONDS)


def wait_for_group(
    proc: subprocess.Popen[bytes],
    pgid: int,
    timeout_seconds: float,
    kill_after_seconds: float,
    state: RunState,
) -> int:
    deadline = time.monotonic() + timeout_seconds
    while proc.poll() is None or group_alive(pgid):
        if state.stop_requested:
            terminate_group(proc, pgid, kill_after_seconds, state)
            return EXIT_STOPPED
        if time.monotonic() >= deadline:
            terminate_group(proc, pgid, kill_after_seconds, state)
            return EXIT_KILLED if state.killed else EXIT_TIMEOUT
        time.sleep(POLL_INTERVAL_SECONDS)
    code = 0 if proc.returncode is None else proc.returncode
    return 128 - code if code < 0 else code


def read_foreground_group() -> int | None:
    try:
        return os.tcgetpgrp(0)
    except OSError:
        return None


def set_foreground_group(pgid: int) -> None:
    with contextlib.suppress(OSError):
        os.tcsetpgrp(0, pgid)


def main() -> int:
    timeout_seconds = float(sys.argv[1])
    kill_after_seconds = float(sys.argv[2])
    command = sys.argv[3:]
    if not command:
        return 2

    state = RunState()

    def handle_stop(_signum: int, _frame: object) -> None:
        state.stop_requested = True

    signal.signal(signal.SIGTTOU, signal.SIG_IGN)
    signal.signal(signal.SIGTTIN, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, handle_stop)
    signal.signal(signal.SIGHUP, handle_stop)
    signal.signal(signal.SIGINT, handle_stop)

    orig_pgrp = read_foreground_group()
    proc = subprocess.Popen(  # noqa: S603  # false-positive: executes user-specified command for host-gate
        command, process_group=0
    )
    pgid = proc.pid
    if orig_pgrp is not None:
        set_foreground_group(pgid)
    try:
        return wait_for_group(proc, pgid, timeout_seconds, kill_after_seconds, state)
    finally:
        if orig_pgrp is not None:
            set_foreground_group(orig_pgrp)


if __name__ == "__main__":
    raise SystemExit(main())
