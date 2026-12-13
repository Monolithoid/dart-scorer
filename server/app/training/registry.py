"""Settings, runs and published models, kept as files in the data directory.

    training/
      settings.json     the parameters and the pace of the reinforcements
      published.json    the models published, the last one is in use
      runs/<id>/        run.json, model.pt, model.onnx

Nothing is ever deleted: a run stays, whatever became of it. Only the server
process writes here, one run at a time (the runs are processes of their own).
"""

import json
import os
import secrets
import signal
import subprocess
import sys
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from app import config
from app.training import samples
from app.training.params import Params, Settings

Kind = Literal["scratch", "reinforce"]
_lock = threading.Lock()
_process: subprocess.Popen | None = None


class Stopped(Exception):
    """A run was asked to stop."""


class Busy(Exception):
    """A run is going on."""


def directory() -> Path:
    return config.data_dir() / "training"


def run_directory(run_id: str) -> Path:
    return directory() / "runs" / run_id


def current_pid() -> int:
    return os.getpid()


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _write(path: Path, content: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    aside = path.with_name(f".{path.name}.{secrets.token_hex(4)}")
    aside.write_text(json.dumps(content, indent=1), encoding="utf-8")
    aside.replace(path)


def read_settings() -> Settings:
    try:
        return Settings.model_validate_json((directory() / "settings.json").read_text("utf-8"))
    except (OSError, ValueError):
        return Settings()


def write_settings(settings: Settings) -> None:
    with _lock:
        _write(directory() / "settings.json", settings.model_dump(mode="json"))


# Runs.


def read_run(run_id: str) -> dict[str, Any]:
    return json.loads((run_directory(run_id) / "run.json").read_text("utf-8"))


def update_run(run_id: str, **changes: Any) -> None:
    with _lock:
        record = read_run(run_id)
        record.update(changes)
        _write(run_directory(run_id) / "run.json", record)


def list_runs() -> list[dict[str, Any]]:
    """The runs, the latest first."""
    found = []
    for path in sorted((directory() / "runs").glob("*/run.json"), reverse=True):
        try:
            found.append(json.loads(path.read_text("utf-8")))
        except (OSError, ValueError):
            continue
    return found


def _alive(pid: int | None) -> bool:
    if not pid:
        return False
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def running() -> dict[str, Any] | None:
    """The run going on, if any; a run whose process is gone is marked interrupted."""
    for record in list_runs():
        if record["status"] in ("queued", "running"):
            child = record.get("child")
            if _process is not None and _process.poll() is None and child == _process.pid:
                return record
            if _alive(child) and child != os.getpid():
                return record
            update_run(record["id"], status="interrupted", error="The server stopped during the run.")
    return None


def stop_requested(run_id: str) -> bool:
    return (run_directory(run_id) / "stop").exists()


def stop() -> bool:
    record = running()
    if record is None:
        return False
    (run_directory(record["id"]) / "stop").write_text("stop")
    return True


# Models.


def published() -> list[dict[str, Any]]:
    try:
        return json.loads((directory() / "published.json").read_text("utf-8"))
    except (OSError, ValueError):
        return []


def published_run() -> str | None:
    history = published()
    return history[-1]["run"] if history else None


def publish(run_id: str, reason: str) -> None:
    """Puts a finished run in use. Earlier ones stay in the list, to go back to."""
    record = read_run(run_id)
    if record["status"] != "done":
        raise ValueError("Only a finished run can be published.")
    with _lock:
        _write(directory() / "published.json", [*published(), {"run": run_id, "time": _now(), "reason": reason}])


def _better(candidate: dict[str, Any], current: dict[str, Any]) -> bool:
    new, old = candidate["result"]["test"], current["result"]["test"]
    if not new:
        return False
    if not old:
        return True
    if new["f1"] != old["f1"]:
        return new["f1"] > old["f1"]
    return (new["error_mm"] or 1e9) < (old["error_mm"] or 1e9)


def publish_if_better(run_id: str) -> bool:
    """The first model is published; a later one only if it does better on the test."""
    current = published_run()
    if current is None:
        publish(run_id, "first model")
        return True
    if _better(read_run(run_id), read_run(current)):
        publish(run_id, "better on the test")
        return True
    return False


def _state(run_id: str | None) -> dict | None:
    import torch

    path = run_directory(run_id) / "model.pt" if run_id else None
    return torch.load(path, map_location="cpu") if path and path.is_file() else None


def published_state() -> dict | None:
    return _state(published_run())


def latest_state() -> dict | None:
    for record in list_runs():
        if record["status"] == "done":
            return _state(record["id"])
    return None


# Starting a run.


def new_volleys() -> int:
    """Volleys that can train the model and that no finished run has learned from."""
    learned: set[str] = set()
    for record in list_runs():
        if record["status"] == "done":
            learned.update(record.get("volleys", []))
    train, _ = samples.split(samples.all_samples())
    return len({s.volley for s in train} - learned)


def start(kind: Kind, trigger: str) -> dict[str, Any]:
    """Starts a run in a process of its own. Raises Busy if one is going on."""
    global _process
    if running() is not None:
        raise Busy
    settings = read_settings()
    # Reinforcing needs a model to start from.
    if kind == "reinforce" and published_run() is None and latest_state() is None:
        kind = "scratch"
    run_id = f"{datetime.now(UTC):%Y%m%d-%H%M%S}"
    record = {
        "id": run_id,
        "kind": kind,
        "trigger": trigger,
        "status": "queued",
        "created": _now(),
        "params": settings.params.model_dump(mode="json"),
    }
    _write(run_directory(run_id) / "run.json", record)
    log = (run_directory(run_id) / "log.txt").open("w")
    _process = subprocess.Popen(
        [sys.executable, "-m", "app.training.trainer", run_id],
        stdout=log,
        stderr=subprocess.STDOUT,
        env={**os.environ, "TORCH_HOME": str(directory() / "torch")},
        cwd=Path(__file__).parents[2],
    )
    update_run(run_id, child=_process.pid)
    return read_run(run_id)


def maybe_reinforce() -> dict[str, Any] | None:
    """To call when a volley was recorded: reinforces when enough new ones came."""
    settings = read_settings()
    if settings.every <= 0 or running() is not None:
        return None
    if published_run() is None:
        # No model yet: the first run is the administrator's to start.
        return None
    if new_volleys() < settings.every:
        return None
    try:
        return start("reinforce", f"{settings.every} new volleys")
    except Busy:
        return None


def terminate() -> None:
    if _process is not None and _process.poll() is None:
        _process.send_signal(signal.SIGTERM)


__all__ = ["Params"]
