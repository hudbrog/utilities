FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
ARG GITHUB_SHA=local
RUN pnpm build && node tools/verify-build.mjs && pnpm parent:build

FROM golang:1.26-bookworm AS backend
WORKDIR /src
COPY parent/go.mod parent/go.sum ./
RUN go mod download && go mod verify
COPY parent/*.go ./
RUN CGO_ENABLED=1 go test ./... && CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /learning-parent .

FROM debian:bookworm-slim
ENV HOST=0.0.0.0 PORT=8787 DATABASE=/data/parent.sqlite
RUN install -d -o 1000 -g 1000 /data
WORKDIR /app/parent
COPY --from=backend /learning-parent /usr/local/bin/learning-parent
COPY --from=web /app/parent/dist ./dist
COPY --from=web /app/dist /app/dist
USER 1000:1000
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/learning-parent"]
