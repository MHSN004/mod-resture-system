# Build from the repo root:  docker build -f apps/api/Dockerfile .
FROM node:22-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile || pnpm install --no-frozen-lockfile
RUN pnpm --filter @mrs/shared-types build && pnpm --filter @mrs/api build
RUN pnpm deploy --filter @mrs/api --prod --legacy /out \
  && cp -r apps/api/dist apps/api/prisma /out/ \
  && cd /out && npx prisma generate --schema prisma/schema.prisma

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
EXPOSE 3001
# Applies schema + integrity + RLS (idempotent), then starts the API.
CMD ["sh", "-c", "npx prisma db push --skip-generate --schema prisma/schema.prisma && npx prisma db execute --file prisma/integrity.sql --schema prisma/schema.prisma && npx prisma db execute --file prisma/rls.sql --schema prisma/schema.prisma && node dist/main.js"]
