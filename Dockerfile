# syntax=docker/dockerfile:1
#
# All of Accretion in one image: the app at "/" and its API under "/api",
# served by one Go process with reminders running in the same process. This
# is what render.yaml deploys (see DEPLOY.md). docker-compose.yml runs the
# pieces as separate services instead.

FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM golang:1.25-alpine AS api
WORKDIR /src
COPY backend/ ./
# The core module has no third-party dependencies; the image links the pgx
# Postgres driver (build tag "postgres"). `go get` pins it and verifies it
# against the Go checksum database. pgx 5.9+ understands the
# channel_binding option in the connection strings Neon hands out.
ARG PGX_VERSION=v5.13.0
RUN go get github.com/jackc/pgx/v5@${PGX_VERSION} && go mod tidy
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -tags postgres -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/api ./cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/keygen ./cmd/keygen

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=api /out/ /usr/local/bin/
COPY --from=web /web/dist /srv/web
ENV ACCRETION_WEB_DIR=/srv/web \
    ACCRETION_RUN_WORKER=true
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/api"]
