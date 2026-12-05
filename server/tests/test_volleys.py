import base64
import json

from test_auth import ADMIN, PLAYER, browser, settings, signed_in  # noqa: F401 (fixture)

JPEG = base64.b64encode(b"\xff\xd8\xff and the rest").decode()
ID = "0b0e6c1e-1111-4222-8333-123456789abc"
DART = {"tip": {"x": 1.5, "y": -103}, "origin": "detected"}


def shot(image: str = JPEG) -> dict:
    return {
        "time": "2026-12-05T10:00:00Z",
        "camera": image,
        "view": image,
        "calibration": {"clicks": [], "darts": []},
        "boardToCamera": [1, 0, 0, 0, 1, 0, 0, 0, 1],
        "dartsInView": [],
        "detection": "off",
    }


def volley(**changes) -> dict:
    return {
        "id": ID,
        "time": "2026-12-05T10:00:05Z",
        "mark": "validated",
        "darts": [DART],
        "closed": False,
        "game": "501",
        "view": {"size": 800, "spanMm": 400},
        "proposed": [DART],
        "reading": None,
        "shots": {"entry": shot(), "validation": shot()},
        **changes,
    }


def revision(**changes) -> dict:
    return {"time": "2026-12-05T10:01:00Z", "mark": "corrected", "darts": [], "closed": False, **changes}


def test_records_a_volley_and_its_images(tmp_path) -> None:
    assert signed_in(ADMIN).post("/api/volleys", json=volley()).status_code == 204

    directory = tmp_path / "volleys" / ID
    assert sorted(file.name for file in directory.iterdir()) == [
        "entry-camera.jpg",
        "entry-view.jpg",
        "revision-001.json",
        "validation-camera.jpg",
        "validation-view.jpg",
    ]
    assert (directory / "entry-camera.jpg").read_bytes() == base64.b64decode(JPEG)
    record = json.loads((directory / "revision-001.json").read_text())
    assert record["version"] == 2
    assert record["shots"]["entry"]["camera"] == "entry-camera.jpg"
    assert record["darts"] == [DART]


def test_a_correction_adds_a_revision(tmp_path) -> None:
    client = signed_in(ADMIN)
    client.post("/api/volleys", json=volley())
    directory = tmp_path / "volleys" / ID
    first = (directory / "revision-001.json").read_text()

    for _ in range(2):
        assert client.post(f"/api/volleys/{ID}/revisions", json=revision()).status_code == 204

    assert (directory / "revision-001.json").read_text() == first
    assert json.loads((directory / "revision-003.json").read_text())["mark"] == "corrected"


def test_never_rewrites_a_volley(tmp_path) -> None:
    client = signed_in(ADMIN)
    client.post("/api/volleys", json=volley())

    assert client.post("/api/volleys", json=volley(darts=[])).status_code == 409
    assert [path.name for path in (tmp_path / "volleys").iterdir()] == [ID]


def test_refuses_what_is_not_a_volley(tmp_path) -> None:
    client = signed_in(ADMIN)
    bad = [
        volley(id="../../session"),
        volley(shots={}),
        volley(shots={"entry": shot(base64.b64encode(b"GIF89a").decode())}),
        volley(darts=[DART] * 4),
    ]

    for body in bad:
        assert client.post("/api/volleys", json=body).status_code == 422
    assert client.post(f"/api/volleys/{ID}/revisions", json=revision()).status_code == 404
    assert not (tmp_path / "volleys").exists()


def test_only_administrators_are_recorded(tmp_path) -> None:
    client = signed_in(ADMIN)
    client.post("/api/admin/accounts", json={"email": PLAYER})

    for other, status in ((signed_in(PLAYER), 403), (browser(), 401)):
        assert other.post("/api/volleys", json=volley()).status_code == status
        assert other.post(f"/api/volleys/{ID}/revisions", json=revision()).status_code == status
    assert not (tmp_path / "volleys").exists()


def test_records_an_image_per_throw(tmp_path) -> None:
    throws = [{"signal": "detected", "shot": shot()}]
    body = volley(throws=throws, orderCertain=True)

    assert signed_in(ADMIN).post("/api/volleys", json=body).status_code == 204

    directory = tmp_path / "volleys" / ID
    assert (directory / "dart-1-view.jpg").read_bytes() == base64.b64decode(JPEG)
    record = json.loads((directory / "revision-001.json").read_text())
    assert record["throws"][0]["shot"]["camera"] == "dart-1-camera.jpg"
    assert record["orderCertain"] is True


def test_refuses_throws_that_do_not_match_the_darts(tmp_path) -> None:
    body = volley(throws=[{"signal": "miss"}] * 2)

    assert signed_in(ADMIN).post("/api/volleys", json=body).status_code == 422
    assert not (tmp_path / "volleys").exists()
