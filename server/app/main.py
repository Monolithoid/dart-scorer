"""Dart Scorer server: JSON API plus the built web app."""

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="Dart Scorer")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# In the Docker image the web build is served by this process. In development
# the directory is absent and Vite serves the app instead.
static_dir = Path(os.environ.get("STATIC_DIR", Path(__file__).parent.parent / "static"))
if static_dir.is_dir():
    app.mount("/", StaticFiles(directory=static_dir, html=True), name="web")
