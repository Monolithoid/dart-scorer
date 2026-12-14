"""Settings, runs and published models, kept as files in the data directory.

    training/
      settings.json     the parameters and the pace of the reinforcements
      published.json    the models published, the last one is in use
      runs/<id>/        run.json, model.pt, model.onnx

Nothing is ever deleted: a run stays, whatever became of it. The site asks for a
run by writing it as "queued"; the worker of the training image, which shares the
data directory, does it and keeps the run up to date. One run at a time.
"""

import fcntl
import json
import secrets
import threading
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from app import config
from app.training import samples
from app.training.params import Settings

Kind = Literal["scratch", "reinforce"]
_lock = threading.Lock()


class Stopped(Exception):
    """A run was asked to stop."""


class Busy(Exception):
    """A run is going on."""


def directory() -> Path:
    return config.data_dir() / "training"


def run_directory(run_id: str) -> Path:
    return directory() / "runs" / run_id


# A run that has not been touched for so long is dead: the worker beats every minute.
STALE_SECONDS = 300


_held = threading.local()


@contextmanager
def locked():
    """Excludes the other threads, and the other containers: the site and the training
    share the directory, and each change of a run is read, changed and written."""
    if getattr(_held, "depth", 0):
        # Already held by this thread.
        yield
        return
    with _lock:
        directory().mkdir(parents=True, exist_ok=True)
        with (directory() / ".lock").open("a") as file:
            fcntl.flock(file, fcntl.LOCK_EX)
            _held.depth = 1
            try:
                yield
            finally:
                _held.depth = 0
                fcntl.flock(file, fcntl.LOCK_UN)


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
    with locked():
        _write(directory() / "settings.json", settings.model_dump(mode="json"))


# Runs.


def read_run(run_id: str) -> dict[str, Any]:
    return json.loads((run_directory(run_id) / "run.json").read_text("utf-8"))


def update_run(run_id: str, **changes: Any) -> None:
    with locked():
        record = read_run(run_id)
        record.update(changes, updated=_now())
        _write(run_directory(run_id) / "run.json", record)


def claim(run_id: str) -> bool:
    """For the worker: takes a run that still waits. False if it was cancelled."""
    with locked():
        record = read_run(run_id)
        if record["status"] != "queued":
            return False
        _write(run_directory(run_id) / "run.json", {**record, "status": "running", "updated": _now()})
        return True


def list_runs() -> list[dict[str, Any]]:
    """The runs, the latest first."""
    found = []
    for path in sorted((directory() / "runs").glob("*/run.json"), reverse=True):
        try:
            found.append(json.loads(path.read_text("utf-8")))
        except (OSError, ValueError):
            continue
    return found


def _age(record: dict[str, Any]) -> float:
    try:
        return (datetime.now(UTC) - datetime.fromisoformat(record["updated"])).total_seconds()
    except (KeyError, ValueError):
        return float("inf")


def running() -> dict[str, Any] | None:
    """The run waiting or going on, if any. One that nothing has touched for long
    is dead, and is marked so. A waiting run is not: the worker may be starting."""
    for record in list_runs():
        if record["status"] == "queued":
            return record
        if record["status"] == "running":
            if _age(record) <= STALE_SECONDS:
                return record
            update_run(record["id"], status="interrupted", error="The training stopped during the run.")
    return None


def stop_requested(run_id: str) -> bool:
    return (run_directory(run_id) / "stop").exists()


def stop() -> bool:
    record = running()
    if record is None:
        return False
    with locked():
        # Read again: the worker may have taken the run since.
        if read_run(record["id"])["status"] == "queued":
            update_run(record["id"], status="stopped")
        else:
            (run_directory(record["id"]) / "stop").write_text("stop")
    return True


# Models.


def published(strict: bool = False) -> list[dict[str, Any]]:
    """The models put in use, the latest last. Unreadable: empty, or an error if strict,
    so that a damaged list is never replaced by a list of one."""
    path = directory() / "published.json"
    if not path.exists():
        return []
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        if strict:
            raise
        return []


def published_run() -> str | None:
    history = published()
    return history[-1]["run"] if history else None


def publish(run_id: str, reason: str) -> None:
    """Puts a finished run in use. Earlier ones stay in the list, to go back to."""
    record = read_run(run_id)
    if record["status"] != "done":
        raise ValueError("Only a finished run can be published.")
    with locked():
        _write(
            directory() / "published.json",
            [*published(strict=True), {"run": run_id, "time": _now(), "reason": reason}],
        )


def better(candidate: dict[str, Any] | None, current: dict[str, Any] | None) -> bool:
    """Whether test results (measured together, on the same volleys) favour the candidate."""
    if not candidate:
        return False
    if not current:
        return True
    if candidate["f1"] != current["f1"]:
        return candidate["f1"] > current["f1"]
    return (candidate["error_mm"] or 1e9) < (current["error_mm"] or 1e9)


def publish_if_better(run_id: str, baseline: dict[str, Any] | None = None) -> bool:
    """The first model is published. A later one only if it does better than the one in
    use, both measured now, on the same test volleys: `baseline` is the one in use."""
    if published_run() is None:
        publish(run_id, "first model")
        return True
    if better(read_run(run_id)["result"]["test"], baseline):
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
    """Volleys that can train the model and that no run was started with. A run that
    failed or was stopped counts: nothing starts again until new volleys come."""
    seen: set[str] = set()
    for record in list_runs():
        seen.update(record.get("volleys", []))
    train, _ = samples.split(samples.all_samples())
    return len({s.volley for s in train} - seen)


def start(kind: Kind, trigger: str) -> dict[str, Any]:
    """Asks for a run, that the training image does. Raises Busy if one is going on."""
    with locked():
        if running() is not None:
            raise Busy
        settings = read_settings()
        # Reinforcing needs a model to start from.
        if kind == "reinforce" and published_run() is None and not any(r["status"] == "done" for r in list_runs()):
            kind = "scratch"
        train, _ = samples.split(samples.all_samples())
        when = datetime.now(UTC)
        # The id is the second; a run asked within the same second takes the next one.
        while (run_directory(run_id := f"{when:%Y%m%d-%H%M%S}")).exists():
            when += timedelta(seconds=1)
        record = {
            "id": run_id,
            "kind": kind,
            "trigger": trigger,
            "status": "queued",
            "created": _now(),
            "updated": _now(),
            "params": settings.params.model_dump(mode="json"),
            "volleys": sorted({s.volley for s in train}),
        }
        _write(run_directory(run_id) / "run.json", record)
        return record


def next_queued() -> dict[str, Any] | None:
    """For the worker: the oldest run that waits."""
    waiting = [r for r in list_runs() if r["status"] == "queued"]
    return waiting[-1] if waiting else None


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
