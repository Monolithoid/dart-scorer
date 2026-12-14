"""The training image's only job: looks for a waiting run and does it.

It takes no request. It looks at the data directory, and when the site asked for a
run it starts the training in a process of its own, which ends with the run: so
PyTorch is loaded, and the processor and the memory used, only while a run goes on.
Between two runs it only sleeps.
"""

import os
import subprocess
import sys
import time

from app.training import registry

POLL_SECONDS = 15
# The run is touched this often while it goes on, so that it is seen alive.
BEAT_SECONDS = 60


def interrupt_stale() -> None:
    """At the start: a run still going on was the one of a worker that is gone."""
    for record in registry.list_runs():
        if record["status"] == "running":
            registry.update_run(record["id"], status="interrupted", error="The training stopped during the run.")


def work(record: dict) -> int:
    run_id = record["id"]
    # Cancelled since it was seen: nothing to do.
    if not registry.claim(run_id):
        return 0
    # The pretrained weights are downloaded once, into the data directory.
    env = {**os.environ, "TORCH_HOME": str(registry.directory() / "torch")}
    child = subprocess.Popen([sys.executable, "-m", "app.training.trainer", run_id], env=env)
    while True:
        try:
            return child.wait(timeout=BEAT_SECONDS)
        except subprocess.TimeoutExpired:
            if registry.read_run(run_id)["status"] == "running":
                registry.update_run(run_id)


def main() -> None:
    interrupt_stale()
    print("Waiting for runs.", flush=True)
    while True:
        record = registry.next_queued()
        if record is None:
            time.sleep(POLL_SECONDS)
            continue
        code = work(record)
        # The trainer says what became of the run, unless it was killed.
        if registry.read_run(record["id"])["status"] == "running":
            registry.update_run(record["id"], status="failed", error=f"The training ended with code {code}.")


if __name__ == "__main__":
    main()
