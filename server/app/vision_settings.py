"""What is asked to the vision model, and how, chosen by an administrator.

Kept in the data directory.
"""

import json
from typing import Literal, get_args

from pydantic import BaseModel

from app import config

# The first of each is the default. An empty effort leaves it to the model.
Model = Literal["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]
# Not every model accepts every effort: the API refuses the others.
Effort = Literal["", "none", "low", "medium", "high", "xhigh", "max"]


class Settings(BaseModel):
    model: Model = get_args(Model)[0]
    effort: Effort = ""
    # Also ask where the tip and the back of each dart are.
    positions: bool = False


def _path():
    return config.data_dir() / "vision.json"


def load() -> Settings:
    try:
        text = _path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return Settings()
    try:
        return Settings.model_validate(json.loads(text))
    except ValueError:
        # Damaged, or a model no longer offered: the next save replaces it.
        return Settings()


def save(settings: Settings) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(settings.model_dump_json(), encoding="utf-8")
    temporary.replace(path)
