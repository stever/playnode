# Builds Playnode: the program and the page's code, and nothing of any site. A site's name and themes, its
# tracks, its visuals' presets and its users are all in the PostgreSQL database that DATABASE_URL names.
# docker-compose.yaml runs it with a database beside it.

FROM node:16 AS web
WORKDIR /project
COPY . .
RUN npm install --force
RUN npm run build:min

FROM golang:1.25 AS server
WORKDIR /src
COPY server .
RUN CGO_ENABLED=0 go build -o /playnode-server .

FROM debian:trixie-slim
# Certificates, to send mail over TLS; PostgreSQL's own tools (17), which "backup" and "restore" run.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates postgresql-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# The source is kept beside the program: it is what /source hands out.
COPY . .
COPY --from=web /project/static/dist ./static/dist
COPY --from=server /playnode-server /usr/local/bin/playnode-server
# Which build this is, where it is not a release: the last release, how many changes since, and the change
# (as "git describe" says it, such as 0.1.0-3-g1a2b3c4). The pages show it as the player's version.
ARG PLAYNODE_BUILD=
ENV PLAYER_DIR=/app LISTEN=0.0.0.0:80 PLAYNODE_BUILD=${PLAYNODE_BUILD}
EXPOSE 80
CMD ["playnode-server"]
