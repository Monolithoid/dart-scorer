"""A second opinion on the board, asked to a vision model (Claude).

Off unless VISION_API_KEY is set. The browser sends the rectified view of the
board; the model says what each dart scores. Nothing is stored, and the answer
changes no score: the player compares it with the darts entered.
"""

import base64
import binascii
import logging
import time
from typing import Literal

import anthropic
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import config
from app.auth import current_user

# Largest accepted image, in base64 characters: a JPEG of the view is far smaller.
MAX_IMAGE = 2_000_000
TIMEOUT_SECONDS = 60.0
MAX_TOKENS = 16000
# Models for which the API can retry a declined request on another model.
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}

# The geometry of the view: see web/src/view.ts and web/src/board.ts.
PROMPT = """\
This 800 x 800 image is a steel-tip dartboard, rectified from a webcam so that
the board plane is seen from the front. Find the darts planted in the board and
say what each one scores.

Geometry of the image, in pixels:
- The centre of the bull is at (400, 400). x goes right, y goes down.
- Sectors clockwise from the top: 20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7,
  16, 8, 11, 14, 9, 12, 5. Each spans 18 degrees; the 20 is centred on the top.
- Distance from the centre: bull up to 12.7; outer bull (25) up to 31.8; single
  up to 198; triple from 198 to 214; single from 214 to 324; double from 324 to
  340; beyond 340 the dart scores nothing.
- Plain black areas without any board detail may lie outside the camera image.

Only the board plane is rectified. A dart sticks out of that plane, so its barrel
and flight appear stretched or shifted, possibly over other sectors, and it casts
shadows. The score is where the point of the dart enters the board, not where the
flight or a shadow is.

Report one entry per dart you can actually see, at most three, and none for an
empty board. Do not guess darts that are not visible. For the bull, the outer
bull and a miss, the sector is 0."""

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/vision", dependencies=[Depends(current_user)])


class Status(BaseModel):
    enabled: bool
    model: str


class Image(BaseModel):
    # JPEG of the rectified view, in base64.
    image: str = Field(min_length=1, max_length=MAX_IMAGE)


class Dart(BaseModel):
    ring: Literal["bull", "outer-bull", "single", "triple", "double", "miss"]
    # 1 to 20, or 0 when the ring has no sector.
    sector: int


class Darts(BaseModel):
    """What the model is asked to answer."""

    darts: list[Dart]


class Score(BaseModel):
    ring: str
    sector: int | None
    points: int


class Reading(BaseModel):
    darts: list[Score]
    model: str
    seconds: float
    input_tokens: int
    output_tokens: int


def score(dart: Dart) -> Score:
    """The score of a dart of the answer; ValueError if it makes no sense."""
    fixed = {"bull": 50, "outer-bull": 25, "miss": 0}
    if dart.ring in fixed:
        return Score(ring=dart.ring, sector=None, points=fixed[dart.ring])
    if not 1 <= dart.sector <= 20:
        raise ValueError(f"No sector {dart.sector}")
    factor = {"single": 1, "double": 2, "triple": 3}[dart.ring]
    return Score(ring=dart.ring, sector=dart.sector, points=factor * dart.sector)


def ask(image: str) -> Reading:
    model = config.vision_model()
    # No retry: the player waits, and can ask again.
    client = anthropic.Anthropic(
        api_key=config.vision_api_key(), timeout=TIMEOUT_SECONDS, max_retries=0
    )
    fallback = (
        {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        if model in FALLBACK_MODELS
        else {}
    )
    start = time.monotonic()
    response = client.beta.messages.create(
        model=model,
        max_tokens=MAX_TOKENS,
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": {"type": "base64", "media_type": "image/jpeg", "data": image},
                    },
                    {"type": "text", "text": PROMPT},
                ],
            }
        ],
        output_config={
            "format": {"type": "json_schema", "schema": anthropic.transform_schema(Darts)}
        },
        **fallback,
    )
    seconds = time.monotonic() - start
    # Checked first: a refused or truncated answer is not the JSON asked for.
    if response.stop_reason != "end_turn":
        raise ValueError(f"Stop reason {response.stop_reason}")
    text = "".join(block.text for block in response.content if block.type == "text")
    answer = Darts.model_validate_json(text)
    if len(answer.darts) > 3:
        raise ValueError(f"{len(answer.darts)} darts")
    return Reading(
        darts=[score(dart) for dart in answer.darts],
        # The one that answered, which a fallback may have changed.
        model=response.model,
        seconds=round(seconds, 1),
        input_tokens=response.usage.input_tokens,
        output_tokens=response.usage.output_tokens,
    )


@router.get("")
def status() -> Status:
    return Status(enabled=bool(config.vision_api_key()), model=config.vision_model())


@router.post("")
def read_board(body: Image) -> Reading:
    if not config.vision_api_key():
        raise HTTPException(503, "The vision model is not configured.")
    try:
        content = base64.b64decode(body.image, validate=True)
    except binascii.Error as error:
        raise HTTPException(422, "Not a JPEG image.") from error
    if not content.startswith(b"\xff\xd8\xff"):
        raise HTTPException(422, "Not a JPEG image.")
    try:
        return ask(body.image)
    except anthropic.APITimeoutError as error:
        raise HTTPException(504, "The vision model took too long.") from error
    except anthropic.APIStatusError as error:
        # The details stay in the server log: they may describe the account.
        log.warning("Vision API error %s: %s", error.status_code, error.message)
        raise HTTPException(502, f"The vision API refused the call ({error.status_code}).") from error
    except anthropic.APIConnectionError as error:
        raise HTTPException(502, "The vision API is unreachable.") from error
    except ValueError as error:
        log.warning("Vision answer rejected: %s", error)
        raise HTTPException(502, "The vision model gave no usable answer.") from error
    except anthropic.AnthropicError as error:
        log.warning("Vision API failure: %s", error)
        raise HTTPException(502, "The vision API call failed.") from error
