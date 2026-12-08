FROM node:24.22.3-bookworm-slim
RUN apt-get update \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node scripts/monitoring/model.mjs scripts/monitoring/view.mjs scripts/monitoring/server.mjs ./
USER node
CMD ["node", "server.mjs"]
