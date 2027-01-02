import os
import pty
import select
import shutil
import subprocess
import sys
import time
from pathlib import Path

WAIT_TIMEOUT_SECONDS = 5.0
START_DELAY_SECONDS = 0.2
POLL_INTERVAL_SECONDS = 0.1
READ_CHUNK_BYTES = 4096


def read_chunk(master: int) -> bytes:
    ready, _, _ = select.select([master], [], [], POLL_INTERVAL_SECONDS)
    if not ready:
        return b""
    try:
        return os.read(master, READ_CHUNK_BYTES)
    except OSError:
        return b""


def read_output(master: int, proc: subprocess.Popen[bytes]) -> bytes:
    buf = b""
    deadline = time.monotonic() + WAIT_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        chunk = read_chunk(master)
        buf += chunk
        if b"got:hello" in buf or (not chunk and proc.poll() is not None):
            break
    return buf


def main() -> int:
    engine = Path(sys.argv[1]).resolve()
    bash_path = shutil.which("bash")
    if not engine.is_file() or bash_path is None:
        return 2
    master, slave = pty.openpty()
    command = [
        bash_path,
        str(engine),
        "sh",
        "-c",
        'read answer; printf "got:%s\\n" "$answer"',
    ]
    proc = subprocess.Popen(  # noqa: S603  # false-positive: test helper runs validated local host-gate.sh
        command,
        stdin=slave,
        stdout=slave,
        stderr=slave,
        close_fds=True,
        start_new_session=True,
    )
    os.close(slave)
    time.sleep(START_DELAY_SECONDS)
    os.write(master, b"hello\n")
    buf = read_output(master, proc)
    rc = proc.wait(timeout=WAIT_TIMEOUT_SECONDS)
    os.close(master)
    sys.stdout.write(buf.decode("utf-8", "replace"))
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
