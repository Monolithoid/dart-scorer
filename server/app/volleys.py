"""The volleys of the administrators, kept in the data directory as future
training and test data. Nothing is kept for the other accounts.

One directory per volley: the camera frames and their rectified views as JPEG,
and one JSON file per revision. Nothing is ever rewritten or deleted: a
correction made later adds a revision. Names starting with a dot are writes that
did not finish: readers skip them.
"""

import base64
import binascii
import json
import logging
import secrets
import shutil
import threading
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Path as PathParameter
from pydantic import BaseModel, Field, model_validator

from app import config
from app.auth import administrator
from app.training import registry as training

# Change it whenever the content of a record changes meaning.
VERSION = 2
# Largest accepted image, in base64 characters.
MAX_IMAGE = 8_000_000
ID = r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"

router = APIRouter(prefix="/api/volleys", dependencies=[Depends(administrator)])
# Serialises the writes; the server runs as a single process.
_lock = threading.Lock()


class Point(BaseModel):
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)


class Dart(BaseModel):
    # In board millimetres; null for a miss.
    tip: Point | None
    # Who put the dart there. "llm-zone": the middle of the zone read by the
    # vision model, which is not where the dart is.
    origin: Literal["hand", "detected", "llm", "llm-zone"]


class Revision(BaseModel):
    time: datetime
    # "corrected": a human changed what was proposed, or changed the volley later.
    mark: Literal["validated", "corrected"]
    darts: list[Dart] = Field(max_length=3)
    # The rules took no more darts: the board may hold more than are listed.
    closed: bool
    # Whether the darts are listed as they were thrown; absent if nothing tells.
    orderCertain: bool | None = None


class Shot(BaseModel):
    """What the camera showed at one moment."""

    time: datetime
    # JPEG images in base64: the whole frame and the rectified view.
    camera: str = Field(max_length=MAX_IMAGE)
    view: str = Field(max_length=MAX_IMAGE)
    # Camera, frame size and clicked points, in camera pixels.
    calibration: dict[str, Any]
    # The correction applied: from board millimetres to camera pixels, row major.
    boardToCamera: list[float] = Field(min_length=9, max_length=9)
    # State of the auto detection; "off" without it.
    detection: str = Field(max_length=20)


class Shots(BaseModel):
    # When the last dart was entered; absent if none was.
    entry: Shot | None = None
    # When the volley was validated: the darts may already be out.
    validation: Shot | None = None
    # When the vision model was asked: its positions refer to this view.
    reading: Shot | None = None


class Throw(BaseModel):
    """A dart of a volley guided by the auto detection, when it was entered."""

    # By the auto detection, or by hand: on the board, or as a miss.
    signal: Literal["detected", "hand", "miss"]
    shot: Shot | None = None


class Volley(Revision):
    id: str = Field(pattern=ID)
    game: str = Field(max_length=20)
    # Size in pixels and span in millimetres of the rectified view.
    view: dict[str, float]
    # Every dart proposed by the detection or the vision model.
    proposed: list[Dart] = Field(max_length=12)
    # The last answer of the vision model about this volley, as received.
    reading: dict[str, Any] | None = None
    shots: Shots
    # One per dart, in the order of `darts`; absent without auto detection.
    throws: list[Throw] | None = Field(default=None, max_length=3)

    @model_validator(mode="after")
    def one_throw_per_dart(self) -> "Volley":
        if self.throws is not None and len(self.throws) != len(self.darts):
            raise ValueError("One throw per dart.")
        return self


def _directory() -> Path:
    return config.data_dir() / "volleys"


def _jpeg(text: str) -> bytes:
    try:
        content = base64.b64decode(text, validate=True)
    except binascii.Error as error:
        raise HTTPException(422, "Not a JPEG image.") from error
    if not content.startswith(b"\xff\xd8\xff"):
        raise HTTPException(422, "Not a JPEG image.")
    return content


def _write(path: Path, record: dict[str, Any]) -> None:
    with path.open("x", encoding="utf-8") as file:
        json.dump(record, file)


@router.post("", status_code=204)
def add_volley(volley: Volley) -> None:
    record = volley.model_dump(mode="json")
    images: dict[str, bytes] = {}
    thrown = {f"dart-{n}": t["shot"] for n, t in enumerate(record["throws"] or [], 1)}
    for name, shot in (record["shots"] | thrown).items():
        if shot:
            for kind in ("camera", "view"):
                file = f"{name}-{kind}.jpg"
                images[file] = _jpeg(shot[kind])
                shot[kind] = file
    if not images:
        raise HTTPException(422, "No image.")
    target = _directory() / volley.id
    with _lock:
        if target.exists():
            raise HTTPException(409, "This volley is already recorded.")
        # Complete or absent: written aside, then renamed.
        aside = _directory() / f".{volley.id}.{secrets.token_hex(4)}"
        aside.mkdir(parents=True)
        try:
            for file, content in images.items():
                (aside / file).write_bytes(content)
            _write(aside / "revision-001.json", {"version": VERSION, **record})
            aside.rename(target)
        finally:
            shutil.rmtree(aside, ignore_errors=True)
    # Enough new volleys start a reinforcement, if the administrator asked for it.
    try:
        training.maybe_reinforce()
    except Exception:  # noqa: BLE001 - the volley is recorded, whatever happens next
        logging.getLogger(__name__).exception("The reinforcement did not start.")


@router.post("/{volley_id}/revisions", status_code=204)
def add_revision(volley_id: Annotated[str, PathParameter(pattern=ID)], revision: Revision) -> None:
    target = _directory() / volley_id
    with _lock:
        if not target.is_dir():
            raise HTTPException(404, "This volley is not recorded.")
        number = len(list(target.glob("revision-*.json"))) + 1
        record = {"version": VERSION, "id": volley_id, **revision.model_dump(mode="json")}
        # Complete or absent, like the volley itself.
        aside = target / ".revision"
        aside.unlink(missing_ok=True)
        _write(aside, record)
        aside.rename(target / f"revision-{number:03}.json")
