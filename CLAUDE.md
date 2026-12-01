# dart-scorer

Web app scoring steel-tip darts from one webcam.

## Layout

- `web/`: Vite + TypeScript, no UI framework.
- `server/`: FastAPI; serves the API and, in the image, the web build.
- `Dockerfile`, `docker-compose.yaml`: single image, deployed with Coolify.

## Rules

- Public repository: English, Conventional Commits.
- No secrets, host names, IP addresses or photos in the repository.
- Ask before pushing to `main`.
- Every API route but health and sign-in depends on `auth.current_user`.

## Checks

- `cd server && .venv/bin/pytest`
- `cd web && npm test && npm run build`
