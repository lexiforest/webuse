# Crawler worker payload. The host supplies isolation, credentials and a project.
FROM ghcr.io/astral-sh/uv:python3.13-trixie-slim AS build
WORKDIR /build
ENV UV_PROJECT_ENVIRONMENT=/opt/webuse UV_LINK_MODE=copy
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-install-project
# Use the pyproject package definition without the standalone UI build hooks.
COPY src/webuse src/webuse
COPY docs/src/content/docs src/webuse/_docs
RUN uv sync --locked --no-editable

FROM python:3.13-slim-trixie
ARG WEBUSE_REVISION
ARG WEBUSE_VERSION
ARG WEBUSE_PROTOCOL
LABEL org.opencontainers.image.revision=$WEBUSE_REVISION \
      org.opencontainers.image.version=$WEBUSE_VERSION \
      pro.impersonate.webuse.protocol=$WEBUSE_PROTOCOL
ENV PATH=/opt/webuse/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/webuse /opt/webuse
RUN useradd --create-home --uid 10001 crawler && install -d -o crawler -g crawler /workspace
WORKDIR /workspace
USER crawler
CMD ["webuse", "crawl"]
