import base64
import json
from types import SimpleNamespace

import httpx2
import openai
import pytest

from app import vision
from test_auth import ADMIN, PLAYER, browser, settings, signed_in  # noqa: F401 (fixture)

JPEG = base64.b64encode(b"\xff\xd8\xff and the rest").decode()


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv("VISION_API_KEY", "key")


def model(monkeypatch, darts=(), status="completed", text=None, error=None) -> list[dict]:
    """Stands for the API; returns the requests it receives."""
    calls: list[dict] = []
    answer = json.dumps({"darts": [{"ring": r, "sector": s} for r, s in darts]})

    def create(**request):
        calls.append(request)
        if error:
            raise error
        return SimpleNamespace(
            status=status,
            incomplete_details=None,
            output_text=text if text is not None else answer,
            model=request["model"],
            usage=SimpleNamespace(input_tokens=1000, output_tokens=50),
        )

    def client(**options):
        assert options["api_key"] == "key"
        return SimpleNamespace(responses=SimpleNamespace(create=create))

    monkeypatch.setattr(vision.openai, "OpenAI", client)
    return calls


def read(image: str = JPEG):
    return signed_in(ADMIN).post("/api/vision", json={"image": image})


def test_reads_the_darts(monkeypatch) -> None:
    calls = model(monkeypatch, [("triple", 14), ("outer-bull", 0), ("single", 2)])

    response = read()

    assert response.status_code == 200
    assert response.json()["darts"] == [
        {"ring": "triple", "sector": 14, "points": 42, "tip": None, "tail": None},
        {"ring": "outer-bull", "sector": None, "points": 25, "tip": None, "tail": None},
        {"ring": "single", "sector": 2, "points": 2, "tip": None, "tail": None},
    ]
    assert response.json()["input_tokens"] == 1000
    assert calls[0]["model"] == "gpt-6.2-astra"
    assert calls[0]["store"] is False
    sent = calls[0]["input"][0]["content"][0]
    assert sent["image_url"] == f"data:image/jpeg;base64,{JPEG}"
    schema = calls[0]["text"]["format"]["schema"]
    assert schema["additionalProperties"] is False
    assert schema["$defs"]["Dart"]["additionalProperties"] is False


def choose(model_name: str, effort: str, positions: bool = False):
    body = {"model": model_name, "effort": effort, "positions": positions}
    return signed_in(ADMIN).put("/api/admin/vision", json=body)


def test_admin_chooses_the_model_and_effort(monkeypatch) -> None:
    calls = model(monkeypatch)

    assert read().json()["effort"] == ""
    assert "reasoning" not in calls[0]
    assert choose("gpt-6-luna", "low").status_code == 200
    assert read().json()["effort"] == "low"
    assert calls[1]["model"] == "gpt-6-luna"
    assert calls[1]["reasoning"] == {"effort": "low"}


def test_positions_are_an_option(monkeypatch) -> None:
    placed = {"tip_x": 600, "tip_y": 375, "tail_x": 740, "tail_y": 801}
    text = json.dumps({"darts": [{"ring": "triple", "sector": 6, **placed}]})
    calls = model(monkeypatch, text=text)
    choose("gpt-6-luna", "low", positions=True)

    dart = read().json()["darts"][0]

    assert dart["tip"] == {"x": 600, "y": 375}
    # Outside the image.
    assert dart["tail"] is None
    assert "tip_x" in calls[0]["input"][0]["content"][1]["text"]
    schema = calls[0]["text"]["format"]["schema"]
    placed_dart = schema["$defs"]["PlacedDart"]
    assert placed_dart["additionalProperties"] is False
    assert set(placed_dart["required"]) == {"ring", "sector", *placed}


def test_no_positions_by_default(monkeypatch) -> None:
    calls = model(monkeypatch, [("single", 5)])

    assert read().json()["darts"][0]["tip"] is None
    assert "tip_x" not in calls[0]["input"][0]["content"][1]["text"]


def test_vision_settings(monkeypatch) -> None:
    monkeypatch.delenv("VISION_API_KEY")
    admin = signed_in(ADMIN)
    initial = admin.get("/api/admin/vision").json()
    assert (initial["model"], initial["effort"], initial["enabled"]) == ("gpt-6.2-astra", "", False)
    assert initial["models"][0] == "gpt-6.2-astra"

    saved = choose("gpt-6.2-sol", "high").json()

    assert (saved["model"], saved["effort"]) == ("gpt-6.2-sol", "high")
    assert admin.get("/api/vision").json()["model"] == "gpt-6.2-sol"


@pytest.mark.parametrize(("name", "effort"), [("other", ""), ("gpt-6-luna", "huge")])
def test_refuses_unknown_settings(name: str, effort: str) -> None:
    assert choose(name, effort).status_code == 422


def test_damaged_settings_fall_back_to_the_default(tmp_path) -> None:
    (tmp_path / "vision.json").write_text("{")

    assert signed_in(ADMIN).get("/api/admin/vision").json()["model"] == "gpt-6.2-astra"


def test_only_admins_choose() -> None:
    signed_in(ADMIN).post("/api/admin/accounts", json={"email": PLAYER})
    body = {"model": "gpt-6-luna", "effort": "low"}

    for client, status in ((browser(), 401), (signed_in(PLAYER), 403)):
        assert client.get("/api/admin/vision").status_code == status
        assert client.put("/api/admin/vision", json=body).status_code == status


def test_status(monkeypatch) -> None:
    client = signed_in(ADMIN)
    assert client.get("/api/vision").json() == {"enabled": True, "model": "gpt-6.2-astra"}
    monkeypatch.delenv("VISION_API_KEY")
    assert client.get("/api/vision").json()["enabled"] is False


def test_off_without_a_key(monkeypatch) -> None:
    calls = model(monkeypatch)
    monkeypatch.setenv("VISION_API_KEY", " ")

    assert read().status_code == 503
    assert not calls


def test_closed_to_visitors(monkeypatch) -> None:
    calls = model(monkeypatch)
    visitor = browser()

    assert visitor.get("/api/vision").status_code == 401
    assert visitor.post("/api/vision", json={"image": JPEG}).status_code == 401
    assert not calls


@pytest.mark.parametrize(
    "image",
    ["", "not base64!", base64.b64encode(b"\x89PNG").decode(), "A" * (vision.MAX_IMAGE + 1)],
)
def test_refuses_anything_but_a_jpeg(monkeypatch, image: str) -> None:
    calls = model(monkeypatch)

    assert read(image).status_code == 422
    assert not calls


@pytest.mark.parametrize(
    "answer",
    [
        {"darts": [("single", 0)]},
        {"darts": [("double", 21)]},
        {"darts": [("miss", 0)] * 4},
        {"text": ""},
        {"status": "incomplete", "text": '{"darts": ['},
        {"text": "I cannot tell."},
    ],
)
def test_unusable_answer(monkeypatch, answer: dict) -> None:
    model(monkeypatch, **answer)

    assert read().status_code == 502


REQUEST = httpx2.Request("POST", "https://api.openai.com/v1/responses")


def status_error() -> openai.APIStatusError:
    response = httpx2.Response(401, request=REQUEST)
    return openai.AuthenticationError("secret detail", response=response, body=None)


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (status_error(), 502),
        (openai.APITimeoutError(request=REQUEST), 504),
        (openai.APIConnectionError(request=REQUEST), 502),
        (openai.OpenAIError("secret detail"), 502),
    ],
)
def test_api_failure(monkeypatch, error: Exception, status: int) -> None:
    model(monkeypatch, error=error)

    response = read()

    assert response.status_code == status
    assert "secret" not in response.text


def test_reads_a_volley_from_its_successive_images(monkeypatch) -> None:
    calls = model(monkeypatch)
    images = [base64.b64encode(b"\xff\xd8\xff" + bytes([n])).decode() for n in range(3)]

    body = {"image": images[2], "earlier": images[:2]}
    assert signed_in(ADMIN).post("/api/vision", json=body).status_code == 200

    content = calls[0]["input"][0]["content"]
    assert [part["image_url"].split(",")[1] for part in content[:3]] == images
    assert "successive views" in content[3]["text"]


def test_refuses_too_many_or_unusable_earlier_images(monkeypatch) -> None:
    calls = model(monkeypatch)
    client = signed_in(ADMIN)

    for earlier in ([JPEG] * 3, ["bm90IGFuIGltYWdl"]):
        assert client.post("/api/vision", json={"image": JPEG, "earlier": earlier}).status_code == 422
    assert not calls
