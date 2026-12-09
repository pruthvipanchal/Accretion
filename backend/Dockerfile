# syntax=docker/dockerfile:1

FROM golang:1.25-alpine AS build
WORKDIR /src
COPY . .
# The core module has no third-party dependencies. The production image links
# the pgx Postgres driver (build tag "postgres"); `go get` pins it here and
# verifies it against the Go checksum database. pgx 5.9+ understands the
# channel_binding option in hosted Postgres URLs (Neon) and needs Go 1.25.
ARG PGX_VERSION=v5.13.0
RUN go get github.com/jackc/pgx/v5@${PGX_VERSION} && go mod tidy
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -tags postgres -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/api ./cmd/api \
 && CGO_ENABLED=0 go build -tags postgres -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/worker ./cmd/worker \
 && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/keygen ./cmd/keygen

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ /usr/local/bin/
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/api"]
