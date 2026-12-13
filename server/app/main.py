"""Dart Scorer server: JSON API plus the built web app."""

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app import admin, auth, vision, volleys
from app.training import routes as training

# No generated documentation: it would describe the API to anyone.
app = FastAPI(title="Dart Scorer", docs_url=None, redoc_url=None, openapi_url=None)
# Any other API route must depend on auth.current_user.
app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(vision.router)
app.include_router(volleys.router)
app.include_router(training.admin)
app.include_router(training.public)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# In the Docker image the web build is served by this process. In development
# the directory is absent and Vite serves the app instead. The files are the
# public code of the repository: the sign-in protects the API, and the page
# shows only the sign-in screen without a session.
static_dir = Path(os.environ.get("STATIC_DIR", Path(__file__).parent.parent / "static"))
if static_dir.is_dir():
    app.mount("/", StaticFiles(directory=static_dir, html=True), name="web")
