from __future__ import annotations

import os
import pty
import select
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

WAIT_TIMEOUT_SECONDS = 5.0
START_DELAY_SECONDS = 0.25
POLL_INTERVAL_SECONDS = 0.05
READ_CHUNK_BYTES = 4096
MIN_DESCENDANT_ARGS = 4


def read_chunk(master: int) -> bytes:
    ready, _, _ = select.select([master], [], [], POLL_INTERVAL_SECONDS)
    if not ready:
        return b""
    try:
        return os.read(master, READ_CHUNK_BYTES)
    except OSError:
        return b""


def read_until(master: int, proc: subprocess.Popen[bytes], marker: bytes) -> bytes:
    buf = b""
    deadline = time.monotonic() + WAIT_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        chunk = read_chunk(master)
        buf += chunk
        if marker in buf or (not chunk and proc.poll() is not None):
            break
    return buf


def wait_for_pid_file(pid_file: Path) -> int | None:
    deadline = time.monotonic() + WAIT_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        if pid_file.is_file():
            text = pid_file.read_text(encoding="utf-8").strip()
            if text.isdigit():
                return int(text)
        time.sleep(POLL_INTERVAL_SECONDS)
    return None


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def spawn_in_pty(
    command: list[str], env: dict[str, str] | None = None
) -> tuple[int, subprocess.Popen[bytes]]:
    master, slave = pty.openpty()
    proc = subprocess.Popen(  # noqa: S603  # false-positive: test helper runs validated local host-gate.sh
        command,
        stdin=slave,
        stdout=slave,
        stderr=slave,
        close_fds=True,
        start_new_session=True,
        env=env,
    )
    os.close(slave)
    return master, proc


def run_read_case(bash_path: str, engine: Path, send_ctrlz: bool) -> int:
    env = {**os.environ, "HOST_GATE_MINUTES": "0.1"}
    command = [
        bash_path,
        str(engine),
        "sh",
        "-c",
        'read answer; printf "got:%s\\n" "$answer"',
    ]
    master, proc = spawn_in_pty(command, env)
    time.sleep(START_DELAY_SECONDS)
    if send_ctrlz:
        os.write(master, b"\x1a")
        time.sleep(START_DELAY_SECONDS)
    os.write(master, b"hello\n")
    buf = read_until(master, proc, b"got:hello")
    rc = proc.wait(timeout=WAIT_TIMEOUT_SECONDS)
    os.close(master)
    sys.stdout.write(buf.decode("utf-8", "replace"))
    return rc


def run_descendant_case(bash_path: str, engine: Path, pid_file: Path, mode: str) -> int:
    minutes = "0.005" if mode == "timeout" else "0.5"
    env = {**os.environ, "HOST_GATE_MINUTES": minutes}
    if mode == "orphan":
        script = f'sleep 30 & printf "%d\\n" "$!" >"{pid_file}"; exit 7'
    else:
        script = f'sleep 30 & printf "%d\\n" "$!" >"{pid_file}"; wait'
    master, proc = spawn_in_pty([bash_path, str(engine), "sh", "-c", script], env)
    child_pid = wait_for_pid_file(pid_file)
    if child_pid is None:
        proc.kill()
        os.close(master)
        return 99
    if mode == "stop":
        proc.send_signal(signal.SIGTERM)
    rc = proc.wait(timeout=WAIT_TIMEOUT_SECONDS)
    os.close(master)
    time.sleep(START_DELAY_SECONDS)
    if pid_alive(child_pid):
        os.kill(child_pid, signal.SIGKILL)
        return 98
    return rc


def run_background_case(bash_path: str, engine: Path, flag_file: Path) -> int:
    script = (
        f'set -m; "{bash_path}" "{engine}" sh -c \'touch "{flag_file}"; sleep 0.6\' & '
        f"bg=$!; "
        f'until [ -e "{flag_file}" ]; do sleep 0.05; done; '
        f"sleep 0.15; "
        f'fg="$(python3 -c "import os; print(os.tcgetpgrp(0))")"; '
        f'own="$(ps -o pgid= -p "$$" | tr -d " ")"; '
        f'wait "$bg"; '
        f'[ "$fg" = "$own" ]'
    )
    env = {**os.environ, "HOST_GATE_MINUTES": "0.1"}
    master, proc = spawn_in_pty([bash_path, "-c", script], env)
    rc = proc.wait(timeout=WAIT_TIMEOUT_SECONDS)
    os.close(master)
    return rc


def main() -> int:
    if len(sys.argv) < 3:
        return 2
    mode = sys.argv[1]
    engine = Path(sys.argv[2]).resolve()
    bash_path = shutil.which("bash")
    if not engine.is_file() or bash_path is None:
        return 2
    if mode == "read":
        return run_read_case(bash_path, engine, send_ctrlz=False)
    if mode == "ctrlz":
        return run_read_case(bash_path, engine, send_ctrlz=True)
    if mode in ("timeout", "stop", "orphan") and len(sys.argv) >= MIN_DESCENDANT_ARGS:
        return run_descendant_case(bash_path, engine, Path(sys.argv[3]), mode)
    if mode == "background" and len(sys.argv) >= MIN_DESCENDANT_ARGS:
        return run_background_case(bash_path, engine, Path(sys.argv[3]))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
