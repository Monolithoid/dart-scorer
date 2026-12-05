"""The board read by a vision model (OpenAI), on request.

Off unless VISION_API_KEY is set. The browser sends the rectified view of the
board; the model says what each dart scores, and on request where it is. Nothing
is stored here: the player checks the darts that the page enters from the answer.
"""

import base64
import binascii
import logging
import time
from typing import Annotated, Literal

import openai
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app import config, vision_settings
from app.auth import current_user

# Largest accepted image, in base64 characters: a JPEG of the view is far smaller.
MAX_IMAGE = 2_000_000
TIMEOUT_SECONDS = 60.0
# Includes the reasoning of the model, not only its short answer.
MAX_TOKENS = 16000
# Side of the rectified view in pixels, as in the prompt.
VIEW_SIZE = 800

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

# Added to the prompt when positions are wanted.
POSITIONS_PROMPT = """

For each dart also give two positions in image pixels: tip_x and tip_y, where the
point enters the board, even if you have to estimate it behind the barrel; and
tail_x and tail_y, the back end of the dart (its flight) as it appears in the
image."""

# Added to the prompt when the earlier images of the volley come with the board.
SEQUENCE_PROMPT = """

The images are successive views of the same volley, in the order they were taken,
each meant to show one more dart than the one before. Report the darts of the
last image, listed in the order in which they appear across the images. Any
positions asked for are those in the last image."""

log = logging.getLogger("uvicorn.error")
router = APIRouter(prefix="/api/vision", dependencies=[Depends(current_user)])


class Status(BaseModel):
    enabled: bool
    model: str


class Image(BaseModel):
    # JPEG of the rectified view, in base64.
    image: str = Field(min_length=1, max_length=MAX_IMAGE)
    # The views before it in the volley, oldest first, to tell the order of the darts.
    earlier: list[Annotated[str, Field(min_length=1, max_length=MAX_IMAGE)]] = Field(
        default_factory=list, max_length=2
    )


class Dart(BaseModel):
    # A strict schema allows no other property.
    model_config = ConfigDict(extra="forbid")

    ring: Literal["bull", "outer-bull", "single", "triple", "double", "miss"]
    # 1 to 20, or 0 when the ring has no sector.
    sector: int


class Darts(BaseModel):
    """What the model is asked to answer."""

    model_config = ConfigDict(extra="forbid")

    darts: list[Dart]


class PlacedDart(Dart):
    tip_x: int
    tip_y: int
    tail_x: int
    tail_y: int


class PlacedDarts(BaseModel):
    """The answer asked for when positions are wanted."""

    model_config = ConfigDict(extra="forbid")

    darts: list[PlacedDart]


class Point(BaseModel):
    # In view pixels.
    x: int
    y: int


class Score(BaseModel):
    ring: str
    sector: int | None
    points: int
    # Absent when not asked for, or outside the image.
    tip: Point | None = None
    tail: Point | None = None


class Reading(BaseModel):
    darts: list[Score]
    model: str
    # Empty when the model chooses.
    effort: str
    seconds: float
    input_tokens: int
    output_tokens: int


def point(x: int, y: int) -> Point | None:
    """A position of the answer, if it falls in the image."""
    return Point(x=x, y=y) if 0 <= x <= VIEW_SIZE and 0 <= y <= VIEW_SIZE else None


def score(dart: Dart) -> Score:
    """The score of a dart of the answer; ValueError if it makes no sense."""
    places = {}
    if isinstance(dart, PlacedDart):
        places = {
            "tip": point(dart.tip_x, dart.tip_y),
            "tail": point(dart.tail_x, dart.tail_y),
        }
    fixed = {"bull": 50, "outer-bull": 25, "miss": 0}
    if dart.ring in fixed:
        return Score(ring=dart.ring, sector=None, points=fixed[dart.ring], **places)
    if not 1 <= dart.sector <= 20:
        raise ValueError(f"No sector {dart.sector}")
    factor = {"single": 1, "double": 2, "triple": 3}[dart.ring]
    points = factor * dart.sector
    return Score(ring=dart.ring, sector=dart.sector, points=points, **places)


def ask(images: list[str]) -> Reading:
    settings = vision_settings.load()
    model, effort = settings.model, settings.effort
    asked = PlacedDarts if settings.positions else Darts
    prompt = PROMPT + POSITIONS_PROMPT if settings.positions else PROMPT
    if len(images) > 1:
        prompt += SEQUENCE_PROMPT
    # No retry: the player waits, and can ask again.
    client = openai.OpenAI(
        api_key=config.vision_api_key(), timeout=TIMEOUT_SECONDS, max_retries=0
    )
    start = time.monotonic()
    response = client.responses.create(
        model=model,
        **({"reasoning": {"effort": effort}} if effort else {}),
        max_output_tokens=MAX_TOKENS,
        # Not kept by the API for later retrieval.
        store=False,
        input=[
            {
                "role": "user",
                "content": [
                    *(
                        {
                            "type": "input_image",
                            "image_url": f"data:image/jpeg;base64,{image}",
                            # Not reduced: the prompt gives positions in pixels.
                            "detail": "high",
                        }
                        for image in images
                    ),
                    {"type": "input_text", "text": prompt},
                ],
            }
        ],
        text={
            "format": {
                "type": "json_schema",
                "name": "darts",
                "schema": asked.model_json_schema(),
                "strict": True,
            }
        },
    )
    seconds = time.monotonic() - start
    # Checked first: a truncated answer is not the JSON asked for.
    if response.status != "completed":
        raise ValueError(f"Status {response.status}, {response.incomplete_details}")
    # Empty after a refusal, which is then rejected as any other text.
    answer = asked.model_validate_json(response.output_text)
    if len(answer.darts) > 3:
        raise ValueError(f"{len(answer.darts)} darts")
    return Reading(
        darts=[score(dart) for dart in answer.darts],
        model=response.model,
        effort=effort,
        seconds=round(seconds, 1),
        input_tokens=response.usage.input_tokens,
        output_tokens=response.usage.output_tokens,
    )


@router.get("")
def status() -> Status:
    return Status(enabled=bool(config.vision_api_key()), model=vision_settings.load().model)


@router.post("")
def read_board(body: Image) -> Reading:
    if not config.vision_api_key():
        raise HTTPException(503, "The vision model is not configured.")
    images = [*body.earlier, body.image]
    for image in images:
        try:
            content = base64.b64decode(image, validate=True)
        except binascii.Error as error:
            raise HTTPException(422, "Not a JPEG image.") from error
        if not content.startswith(b"\xff\xd8\xff"):
            raise HTTPException(422, "Not a JPEG image.")
    try:
        return ask(images)
    except openai.APITimeoutError as error:
        raise HTTPException(504, "The vision model took too long.") from error
    except openai.APIStatusError as error:
        # The details stay in the server log: they may describe the account.
        log.warning("Vision API error %s: %s", error.status_code, error.message)
        raise HTTPException(502, f"The vision API refused the call ({error.status_code}).") from error
    except openai.APIConnectionError as error:
        raise HTTPException(502, "The vision API is unreachable.") from error
    except ValueError as error:
        log.warning("Vision answer rejected: %s", error)
        raise HTTPException(502, "The vision model gave no usable answer.") from error
    except openai.OpenAIError as error:
        log.warning("Vision API failure: %s", error)
        raise HTTPException(502, "The vision API call failed.") from error
