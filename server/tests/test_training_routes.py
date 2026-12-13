import json

from test_auth import ADMIN, PLAYER, browser, settings, signed_in  # noqa: F401 (fixture)

from app.training import registry


def finished(name: str, f1: float) -> None:
    folder = registry.run_directory(name)
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(
        json.dumps({"id": name, "status": "done", "result": {"test": {"f1": f1, "error_mm": 2}}})
    )
    (folder / "model.onnx").write_bytes(b"onnx " + name.encode())


def test_the_page_is_for_administrators() -> None:
    signed_in(ADMIN).post("/api/admin/accounts", json={"email": PLAYER})
    for other, status in ((signed_in(PLAYER), 403), (browser(), 401)):
        assert other.get("/api/training").status_code == status
        assert other.put("/api/training/settings", json={}).status_code == status
        assert other.post("/api/training/runs", json={"kind": "scratch"}).status_code == status
        assert other.post("/api/training/stop").status_code == status
        assert other.post("/api/training/publish", json={"run": "20260101-000000"}).status_code == status
    assert browser().get("/api/model").status_code == 401


def test_the_settings_are_kept_and_checked() -> None:
    client = signed_in(ADMIN)
    state = client.get("/api/training").json()
    assert state["settings"]["every"] == 10
    assert state["runs"] == [] and state["published"] is None

    settings = state["settings"] | {"every": 25}
    settings["params"] = settings["params"] | {"epochs": 80, "learning_rate": 0.0005}
    assert client.put("/api/training/settings", json=settings).json()["settings"]["every"] == 25
    assert client.get("/api/training").json()["settings"]["params"]["epochs"] == 80

    settings["params"]["input_size"] = 100
    assert client.put("/api/training/settings", json=settings).status_code == 422
    settings["params"]["input_size"] = 200  # not a multiple of 32
    assert client.put("/api/training/settings", json=settings).status_code == 422


def test_the_model_in_use_goes_to_every_player() -> None:
    admin = signed_in(ADMIN)
    admin.post("/api/admin/accounts", json={"email": PLAYER})
    player = signed_in(PLAYER)
    assert player.get("/api/model").status_code == 404

    finished("20260101-000000", 0.7)
    finished("20260102-000000", 0.9)
    assert admin.post("/api/training/publish", json={"run": "20260101-000000"}).json()["published"] == "20260101-000000"
    assert player.get("/api/model").content == b"onnx 20260101-000000"
    # Back and forth: every publication stays in the history.
    admin.post("/api/training/publish", json={"run": "20260102-000000"})
    assert player.get("/api/model").headers["x-model"] == "20260102-000000"
    state = admin.post("/api/training/publish", json={"run": "20260101-000000"}).json()
    assert [h["run"] for h in state["history"]] == ["20260101-000000", "20260102-000000", "20260101-000000"]


def test_an_unfinished_run_cannot_be_published() -> None:
    folder = registry.run_directory("20260101-000000")
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(json.dumps({"id": "20260101-000000", "status": "failed"}))
    assert signed_in(ADMIN).post("/api/training/publish", json={"run": "20260101-000000"}).status_code == 422
    assert signed_in(ADMIN).post("/api/training/publish", json={"run": "../../x"}).status_code == 422


def test_a_run_is_asked_for_and_waits_for_the_worker() -> None:
    client = signed_in(ADMIN)
    state = client.post("/api/training/runs", json={"kind": "scratch"}).json()
    assert state["running"]["status"] == "queued"
    # One run at a time.
    assert client.post("/api/training/runs", json={"kind": "scratch"}).status_code == 409
    assert registry.next_queued()["id"] == state["running"]["id"]
    # A run that waits is cancelled at once; one that goes on is told to stop.
    assert client.post("/api/training/stop").json()["running"] is None
    assert registry.read_run(state["running"]["id"])["status"] == "stopped"


def test_a_run_that_nothing_touches_is_dead() -> None:
    folder = registry.run_directory("20260101-000000")
    folder.mkdir(parents=True)
    old = "2026-01-01T00:00:00+00:00"
    (folder / "run.json").write_text(json.dumps({"id": "20260101-000000", "status": "running", "updated": old}))
    assert registry.running() is None
    assert registry.read_run("20260101-000000")["status"] == "interrupted"
    client = signed_in(ADMIN)
    assert client.post("/api/training/runs", json={"kind": "scratch"}).status_code == 201
