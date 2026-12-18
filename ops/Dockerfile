FROM node:22-trixie-slim

# brimp-webkit requires glibc 2.39+ and a display/D-Bus session on Linux.
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash git ripgrep fd-find \
      ca-certificates xvfb xauth dbus-x11 bubblewrap xdg-dbus-proxy \
      fonts-dejavu-core fontconfig libgl1-mesa-dri libegl1 libegl-mesa0 libgles2 \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -m 700 /tmp/webuse-runtime

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV UV_PYTHON=3.13
ENV WEBUSE_PYTHON_COMMAND=/app/.venv/bin/python
ENV WEBUSE_DB_PATH=/opt/webuse/webuse.db
ENV WEBUSE_WORKSPACE_DIR=/opt/webuse/projects
ENV WEBUSE_CONFIG_PATH=/opt/webuse/config.yaml
ENV WEBUSE_MEMORY_DIR=/opt/webuse/memory
ENV HOST=0.0.0.0
ENV PORT=2951
ENV XDG_RUNTIME_DIR=/tmp/webuse-runtime

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

WORKDIR /app

COPY pyproject.toml uv.lock README.md vendors.json /app/
COPY src /app/src
RUN uv sync --frozen

COPY ui/package.json ui/package-lock.json /app/ui/
WORKDIR /app/ui
RUN npm ci

COPY docs/src/content/docs /app/docs/src/content/docs
COPY ui /app/ui
RUN NODE_OPTIONS=--max-old-space-size=8192 npm run build

EXPOSE 2951

CMD ["dbus-run-session", "--", "xvfb-run", "-a", "node", ".output/server/index.mjs"]
