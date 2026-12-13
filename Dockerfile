FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.14-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data
WORKDIR /srv
COPY server/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server/app ./app
# A new named volume takes the ownership of this directory.
RUN useradd --system --uid 10001 app && mkdir /data && chown app /data

# The training: the same code with PyTorch, in an image of its own that the site
# does not need. It watches the data directory and trains when a run is waiting.
FROM base AS training
COPY server/requirements-training.txt ./
RUN pip install --no-cache-dir -r requirements-training.txt
USER app
CMD ["python", "-m", "app.training.worker"]

# The site; the last stage, so that it is what a plain build gives.
FROM base AS site
COPY --from=web /web/dist ./static
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
