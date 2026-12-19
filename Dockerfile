# disklens in a container: the CLI and the MCP server. It installs the published npm package, which brings the gdu
# binary for the image's architecture (@disklens/gdu-linux-x64 or -arm64), so the image and npm stay the same build.
# Build: docker buildx build --build-arg VERSION=0.0.2 -t rachitasthana/disklens:0.0.2 .
FROM node:22-bookworm-slim
ARG VERSION=latest
RUN npm install -g disklens@${VERSION} && npm cache clean --force \
 && mkdir -p /data && chown node:node /data
LABEL org.opencontainers.image.title="disklens" \
      org.opencontainers.image.description="Explains where your disk space went, for people and AI agents: a CLI and an MCP server, built on gdu. Read-only." \
      org.opencontainers.image.source="https://github.com/racstan/disklens" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"
USER node
# Snapshots and settings are kept in /data: mount a volume there to keep them between runs.
ENV DISKLENS_DATA_DIR=/data
WORKDIR /data
VOLUME /data
# Mount the folder to scan read-only, such as `-v "$HOME:/scan:ro"`, and scan /scan.
# The Dashboard (`disklens ui`) listens on 127.0.0.1 inside the container and answers only to localhost, so it
# cannot be reached from outside: use `npm install -g disklens` or `pipx install disklens` for it.
ENTRYPOINT ["disklens"]
# `docker run -i --rm -v "$HOME:/scan:ro" -v disklens:/data rachitasthana/disklens mcp` runs the MCP server on stdio.
CMD ["--help"]
