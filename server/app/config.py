"""Settings read from the environment, at each use."""

import os
from pathlib import Path


def google_client_id() -> str:
    return os.environ.get("GOOGLE_CLIENT_ID", "").strip()


def admin_emails() -> set[str]:
    """Accounts that are always allowed and that manage the others."""
    names = os.environ.get("ADMIN_EMAILS", "").split(",")
    return {name.strip().lower() for name in names if name.strip()}


def vision_api_key() -> str:
    """Key of the vision API; empty turns the vision model off."""
    return os.environ.get("VISION_API_KEY", "").strip()


def vision_model() -> str:
    return os.environ.get("VISION_MODEL", "").strip() or "gpt-6.2-astra"


def vision_effort() -> str:
    """Reasoning effort of the vision model; empty leaves it to the model."""
    return os.environ.get("VISION_EFFORT", "").strip().lower()


def data_dir() -> Path:
    return Path(os.environ.get("DATA_DIR") or Path(__file__).parents[2] / "data")
