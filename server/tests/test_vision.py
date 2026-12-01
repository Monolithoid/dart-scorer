import base64
import json
from types import SimpleNamespace

import httpx2
import openai
import pytest

from app import vision
from test_auth import ADMIN, browser, settings, signed_in  # noqa: F401 (fixture)

JPEG = base64.b64encode(b"\xff\xd8\xff and the rest").decode()


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv("VISION_API_KEY", "key")
    monkeypatch.delenv("VISION_MODEL", raising=False)
    monkeypatch.delenv("VISION_EFFORT", raising=False)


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
        {"ring": "triple", "sector": 14, "points": 42},
        {"ring": "outer-bull", "sector": None, "points": 25},
        {"ring": "single", "sector": 2, "points": 2},
    ]
    assert response.json()["input_tokens"] == 1000
    assert calls[0]["model"] == "gpt-6.2-astra"
    assert calls[0]["store"] is False
    sent = calls[0]["input"][0]["content"][0]
    assert sent["image_url"] == f"data:image/jpeg;base64,{JPEG}"
    schema = calls[0]["text"]["format"]["schema"]
    assert schema["additionalProperties"] is False
    assert schema["$defs"]["Dart"]["additionalProperties"] is False


def test_model_is_a_setting(monkeypatch) -> None:
    monkeypatch.setenv("VISION_MODEL", "gpt-6-luna")
    calls = model(monkeypatch)

    assert read().json()["darts"] == []
    assert calls[0]["model"] == "gpt-6-luna"


def test_effort_is_a_setting(monkeypatch) -> None:
    calls = model(monkeypatch)

    assert read().json()["effort"] == ""
    assert "reasoning" not in calls[0]
    monkeypatch.setenv("VISION_EFFORT", " Low ")
    assert read().json()["effort"] == "low"
    assert calls[1]["reasoning"] == {"effort": "low"}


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
