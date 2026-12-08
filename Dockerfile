FROM node:24.22.3-bookworm-slim AS node-base
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM node-base AS workspace
ENV CI=true
RUN npm install --global --ignore-scripts pnpm@10.34.9
COPY . .
RUN pnpm install --frozen-lockfile

FROM workspace AS build
RUN pnpm build --concurrency=1

FROM build AS api-package
RUN pnpm --filter @endercharts/api --prod deploy --legacy /out/api

FROM build AS worker-package
RUN pnpm --filter @endercharts/worker --prod deploy --legacy /out/worker

FROM workspace AS migrate
COPY --from=build --chown=node:node /app/packages/auth/dist ./packages/auth/dist
COPY --from=build --chown=node:node /app/packages/config/dist ./packages/config/dist
COPY --from=build --chown=node:node /app/packages/database/dist ./packages/database/dist
USER node
CMD ["pnpm", "db:deploy"]

FROM node-base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]

FROM node-base AS api
ENV NODE_ENV=production HOST=0.0.0.0
RUN install -d -m 0700 -o node -g node /var/lib/endercharts/media
COPY --from=api-package --chown=node:node /out/api ./
USER node
CMD ["node", "dist/main.js"]

FROM node-base AS worker
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=worker-package --chown=node:node /out/worker ./
USER node
CMD ["node", "dist/main.js"]
