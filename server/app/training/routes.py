"""The training page of the administrators, and the model for every signed-in user."""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.auth import administrator, current_user
from app.training import registry, samples
from app.training.params import Params, Settings

admin = APIRouter(prefix="/api/training", dependencies=[Depends(administrator)])
# Whoever plays needs the model in the browser.
public = APIRouter(prefix="/api/model", dependencies=[Depends(current_user)])

RUN_ID = r"^[0-9]{8}-[0-9]{6}$"


class State(BaseModel):
    settings: Settings
    defaults: Params
    # Validated volleys: the ones that train, and the ones kept for the test.
    volleys: int
    test_volleys: int
    # Volleys that came since the last finished run.
    new_volleys: int
    running: dict[str, Any] | None
    runs: list[dict[str, Any]]
    published: str | None
    # The run in use, even when it is no longer among the latest runs.
    model: dict[str, Any] | None
    history: list[dict[str, Any]]


def _summary(record: dict[str, Any]) -> dict[str, Any]:
    """A run without its long lists."""
    short = {k: v for k, v in record.items() if k not in ("volleys", "history")}
    if "result" in record:
        short["result"] = {"test": record["result"].get("test"), "seconds": record["result"].get("seconds")}
    if "history" in record:
        short["losses"] = [h["loss"] for h in record["history"]]
    return short


def _state() -> State:
    train, test = samples.split(samples.all_samples())
    runs = registry.list_runs()
    running = registry.running()
    used = registry.published_run()
    return State(
        settings=registry.read_settings(),
        defaults=Params(),
        volleys=len({s.volley for s in train}),
        test_volleys=len({s.volley for s in test}),
        new_volleys=registry.new_volleys(),
        running=_summary(running) if running else None,
        runs=[_summary(r) for r in runs[:30]],
        published=used,
        model=_summary(registry.read_run(used)) if used else None,
        history=registry.published()[-30:],
    )


@admin.get("")
def read() -> State:
    return _state()


@admin.put("/settings")
def write_settings(settings: Settings) -> State:
    registry.write_settings(settings)
    return _state()


class Start(BaseModel):
    # "scratch": starts again from the pretrained weights, whatever was learned.
    kind: Literal["reinforce", "scratch"]


@admin.post("/runs", status_code=201)
def start(body: Start) -> State:
    try:
        registry.start(body.kind, "administrator")
    except registry.Busy as error:
        raise HTTPException(409, "A run is going on.") from error
    return _state()


@admin.post("/stop")
def stop() -> State:
    registry.stop()
    return _state()


class Publish(BaseModel):
    run: Annotated[str, Field(pattern=RUN_ID)]


@admin.post("/publish")
def publish(body: Publish) -> State:
    try:
        registry.publish(body.run, "administrator")
    except (OSError, ValueError) as error:
        raise HTTPException(422, "This run cannot be published.") from error
    return _state()


@public.get("")
def model() -> FileResponse:
    run = registry.published_run()
    path = registry.run_directory(run) / "model.onnx" if run else None
    if path is None or not path.is_file():
        raise HTTPException(404, "No model yet.")
    return FileResponse(path, media_type="application/octet-stream", headers={"X-Model": run})
