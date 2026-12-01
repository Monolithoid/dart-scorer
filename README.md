# dart-scorer

A web app that scores steel-tip darts from a single webcam.

The page has three tabs: **Camera** (camera and calibration), **Players** (game,
players and teams) and **Game** (the game in progress). Players are added once
and kept in the browser; each game picks among them.

Status: camera and calibration work, and Around the clock, Tug of war, 501 and
Killer can be played by touching each dart on the board: a drawn
one, or the view of a calibrated camera. Automatic dart
detection is experimental and still to be tuned on real images.

A calibration is adjusted on the rectified view of the **Camera** tab: drag each
of the 4 yellow points to where the board shows it.

**Capture** downloads one JSON file with the full camera image, the rectified
view and the calibration. These files may show the room: keep them out of the
repository.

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
4. Create the data directory on the server, writable by the container user:

   ```bash
   sudo mkdir -p /var/lib/dart-scorer
   sudo chown 10001 /var/lib/dart-scorer
   ```

5. Set the domain on the `dart-scorer` service (HTTPS is required for the webcam),
   then deploy.

| Variable | Default | Purpose |
|---|---|---|
| `DATA_PATH` | `/var/lib/dart-scorer` | Data directory on the server (use it in step 4) |
| `IMAGE_TAG` | `latest` | Image version to deploy |

There is no authentication yet: do not add an API key to a public deployment.
