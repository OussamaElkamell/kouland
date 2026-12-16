# The API as a container image, built by .github/workflows/deploy-api.yml from the repository root:
#   docker build -f apps/api/Dockerfile -t kouland-api .
# On start it applies the database migrations, then serves on PORT (default 4100).

FROM node:22-bookworm-slim AS base
# Prisma's engines need OpenSSL; ca-certificates for HTTPS calls (Brevo, Twilio, Google, Microsoft, website logos).
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

FROM base AS build
ENV CI=true
# Manifests first, so the dependency layer is reused while only the code changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/config/package.json packages/config/
COPY packages/api-client/package.json packages/api-client/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@kouland/api..."
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN pnpm --filter @kouland/api build
# Keep only what the API needs at run time, then regenerate the Prisma client the prune may have dropped.
RUN pnpm install --frozen-lockfile --prod --filter "@kouland/api..." \
  && cd apps/api && pnpm exec prisma generate

FROM base AS runtime
ENV NODE_ENV=production PORT=4100
COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/
COPY --from=build --chown=node:node /app/packages/contracts/package.json /app/packages/contracts/
COPY --from=build --chown=node:node /app/packages/contracts/dist /app/packages/contracts/dist
COPY --from=build --chown=node:node /app/packages/contracts/node_modules /app/packages/contracts/node_modules
COPY --from=build --chown=node:node /app/apps/api/package.json /app/apps/api/
COPY --from=build --chown=node:node /app/apps/api/node_modules /app/apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/prisma /app/apps/api/prisma
COPY --from=build --chown=node:node /app/apps/api/dist /app/apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/assets /app/apps/api/assets
USER node
WORKDIR /app/apps/api
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# `create-admin` for the first administrator: docker compose exec api node dist/cli/create-admin.js
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && exec node dist/main.js"]
