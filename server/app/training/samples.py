"""Training samples read from the recorded volleys.

A sample is a rectified view and the tips of the darts that are really on the board
in it. Only what the record tells for sure is used: when it does not, the shot is
left out, as a missing label would teach the model to ignore a dart.
"""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from app import config

# Share of the volleys kept for the test, whatever the number of volleys.
TEST_PERCENT = 15


@dataclass(frozen=True)
class Sample:
    volley: str
    shot: str
    image: Path
    # Tips in board millimetres, the bull at (0, 0).
    tips: tuple[tuple[float, float], ...]
    # Size in pixels and span in millimetres of the view.
    size: float
    span: float

    @property
    def key(self) -> str:
        return f"{self.volley}/{self.shot}"


def is_test(volley_id: str) -> bool:
    """The split depends on the id only: it never changes, new volleys included."""
    return int(hashlib.sha256(volley_id.encode()).hexdigest(), 16) % 100 < TEST_PERCENT


def directory() -> Path:
    return config.data_dir() / "volleys"


def _last_revision(folder: Path) -> dict | None:
    for path in sorted(folder.glob("revision-*.json"), reverse=True):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
    return None


def _first_revision(folder: Path) -> dict | None:
    path = folder / "revision-001.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _real(dart: dict) -> bool:
    """A dart whose tip is where the record says; not a miss, not a zone's middle."""
    return dart["tip"] is not None and dart["origin"] != "llm-zone"


def volley_samples(folder: Path) -> list[Sample]:
    """The samples of one volley: none if it was never validated by a person."""
    first = _first_revision(folder)
    last = _last_revision(folder)
    if first is None or last is None or first.get("version") != 2:
        return []
    darts = last["darts"]
    # The rules took no more darts and the board may hold others: labels unknown.
    if (last["closed"] and len(darts) < 3) or not all(
        d["tip"] is None or _real(d) for d in darts
    ):
        return []
    # A dart out of the board is a miss: it is not in the view.
    tips = [(d["tip"]["x"], d["tip"]["y"]) for d in darts if d["tip"] is not None]
    if len(tips) != len(darts):
        # Which dart stayed out decides what each earlier shot shows.
        return []
    view = first["view"]
    size, span = float(view["size"]), float(view["spanMm"])
    found: list[Sample] = []

    def add(shot: str, shown: list[tuple[float, float]], name: str | None) -> None:
        if name and (folder / name).is_file():
            found.append(Sample(folder.name, shot, folder / name, tuple(shown), size, span))

    # One shot per dart, the darts in the order they were thrown.
    throws = first.get("throws")
    # A later revision says nothing of the order: the tips may have been reordered.
    ordered = first.get("orderCertain") is True and last.get("orderCertain") is not False
    if throws and ordered:
        for n, throw in enumerate(throws, 1):
            shot = throw.get("shot")
            if shot:
                add(f"dart-{n}", tips[:n], shot["view"])
    # The entry: the last dart was just entered, every dart is on the board.
    # Taken when the last dart was entered, not when it was seen: by hand, the darts
    # may already be out of the board. Fine if a detection or a reading placed one.
    placed = any(d["origin"] != "hand" for d in first["darts"]) or bool(throws)
    entry = first["shots"].get("entry")
    if entry and placed:
        add("entry", tips, entry["view"])
    return found


def all_samples() -> list[Sample]:
    root = directory()
    if not root.is_dir():
        return []
    found: list[Sample] = []
    for folder in sorted(root.iterdir()):
        if folder.is_dir() and not folder.name.startswith("."):
            found.extend(volley_samples(folder))
    return found


def split(samples: list[Sample]) -> tuple[list[Sample], list[Sample]]:
    """Training samples, then test samples."""
    train = [s for s in samples if not is_test(s.volley)]
    test = [s for s in samples if is_test(s.volley)]
    return train, test
