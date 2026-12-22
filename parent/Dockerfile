FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
ARG GITHUB_SHA=local
RUN pnpm build && pnpm build:verify && pnpm parent:build && pnpm parent:test && \
    cp -RL node_modules/zod /tmp/zod

FROM node:24-bookworm-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8787 NODE_ENV=production DATABASE=/data/parent.sqlite
RUN mkdir -p /data && chown node:node /data
COPY --from=build /tmp/zod ./node_modules/zod
COPY --from=build /app/parent/dist ./parent/dist
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src/sync/protocol.ts ./src/sync/
COPY parent/server.mjs ./parent/
USER node
EXPOSE 8787
CMD ["node", "parent/server.mjs"]
