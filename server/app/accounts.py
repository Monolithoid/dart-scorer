"""The accounts allowed by the administrators, kept in the data directory."""

import json
import threading

from app import config

# Serialises the changes; the server runs as a single process.
_lock = threading.Lock()


def _path():
    return config.data_dir() / "accounts.json"


def allowed_emails() -> set[str]:
    """The accounts added by an administrator."""
    try:
        text = _path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return set()
    # A damaged file raises rather than being overwritten by the next change.
    return set(json.loads(text)["allowed"])


def _save(emails: set[str]) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps({"allowed": sorted(emails)}), encoding="utf-8")
    temporary.replace(path)


def allow(email: str) -> None:
    with _lock:
        _save(allowed_emails() | {email})


def revoke(email: str) -> None:
    with _lock:
        _save(allowed_emails() - {email})
