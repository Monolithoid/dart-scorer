# dart-scorer

A web app that scores steel-tip darts from a single webcam.

Status: skeleton. Scoring is not implemented yet.

## Development

Server (Python 3.12+):

```bash
cd server
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest
.venv/bin/uvicorn app.main:app --reload
```

Web (Node 24), in another terminal:

```bash
cd web
npm install
npm run dev
```

Vite forwards `/api` to the server on port 8000.

## Deployment with Coolify

1. A push to `main` builds the image and publishes it to
   `ghcr.io/monolithoid/dart-scorer`.
2. Once, after the first build: make the GitHub package public.
3. In Coolify, create a resource from this repository with the **Docker Compose**
   build pack (`/docker-compose.yaml`).
4. Set the domain on the `dart-scorer` service (HTTPS is required for the webcam),
   then deploy.

Set `IMAGE_TAG` to deploy a version other than `latest`.

There is no authentication yet: do not add an API key to a public deployment.
