# syntax=docker/dockerfile:1
# O servidor (API + interface) numa imagem só. Ver docs/servidor.md.

# A construção roda sempre na arquitetura de quem constrói; o resultado é JavaScript. Só o
# motor do Prisma é nativo, e ele é baixado para a arquitetura de destino.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
ARG TARGETARCH
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY apps/bridge/package.json apps/bridge/
COPY packages/core/package.json packages/core/
COPY prisma/schema.prisma prisma/
RUN case "$TARGETARCH" in \
      amd64) target=debian-openssl-3.0.x ;; \
      arm64) target=linux-arm64-openssl-3.0.x ;; \
      *) echo "arquitetura sem suporte: $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && sed -i "s/provider = \"prisma-client-js\"/&\n  binaryTargets = [\"$target\"]/" prisma/schema.prisma \
 && cp prisma/schema.prisma /tmp/schema.prisma \
 && npm ci --no-audit --no-fund --include-workspace-root -w @ca-planner/api -w @ca-planner/web -w @ca-planner/core

COPY . .
RUN cp /tmp/schema.prisma prisma/schema.prisma && NEXT_TELEMETRY_DISABLED=1 npm run build && npm run build:admin
RUN mkdir /out \
 && cp -r apps/api/.next/standalone/. /out/ \
 && cp -r apps/web/out /out/web \
 && cp -r prisma/migrations /out/migrations \
 && cp scripts/migrate.cjs scripts/sqlite.cjs docker/start.cjs dist/admin.cjs /out/

FROM node:24-bookworm-slim
# O motor do Prisma precisa do OpenSSL; npm e yarn não têm uso aqui.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn* \
 && install -d -o node -g node -m 700 /data /key
WORKDIR /app
COPY --from=build --chmod=a+rX /out/ ./
COPY --chmod=755 docker/ca-planner /usr/local/bin/ca-planner

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    CA_PLANNER_MODE=server \
    DATABASE_URL=file:/data/ca_planner.db \
    CA_PLANNER_KEY_FILE=/key/.secret-key \
    CA_PLANNER_TMP_DIR=/data \
    CA_PLANNER_MIGRATIONS_DIR=/app/migrations \
    CA_PLANNER_WEB_DIR=/app/web \
    TZ=America/Sao_Paulo \
    PORT=3000
USER node
VOLUME ["/data", "/key"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "/app/start.cjs"]
