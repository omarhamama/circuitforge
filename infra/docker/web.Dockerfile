# CircuitForge web app (Next.js standalone build).
#   docker build -f infra/docker/web.Dockerfile -t circuitforge/web .
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/web/prisma apps/web/prisma
COPY apps/web/prisma.config.ts apps/web/
COPY packages/core-model/package.json packages/core-model/
COPY packages/component-library/package.json packages/component-library/
COPY packages/schematic-engine/package.json packages/schematic-engine/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/digital-simulator/package.json packages/digital-simulator/
COPY packages/pcb-engine/package.json packages/pcb-engine/
COPY packages/mcu-emulator/package.json packages/mcu-emulator/
# postinstall runs `prisma generate`, which only needs the schema.
RUN DATABASE_URL=postgresql://build@localhost/build pnpm install --frozen-lockfile

FROM deps AS builder
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web
# Optional: the converted KiCad footprint library (~140 MB, CC-BY-SA 4.0 with the KiCad libraries
# exception). Needs git and network access during the build; pass --build-arg KICAD_FOOTPRINTS=0 to skip.
ARG KICAD_FOOTPRINTS=1
RUN if [ "$KICAD_FOOTPRINTS" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends git ca-certificates && pnpm footprints:kicad; fi
# Optional: the converted KiCad symbol library (~230 MB, same license); --build-arg KICAD_SYMBOLS=0 to skip.
ARG KICAD_SYMBOLS=1
RUN if [ "$KICAD_SYMBOLS" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends git ca-certificates && pnpm symbols:kicad; fi
# Optional, off by default: KiCad's 3D models for the 3D view (same license). Fetches 3.4 GB of STEP one
# library at a time and tessellates it to GLB (~530 MB; ~15 minutes on 8 cores); --build-arg KICAD_MODELS3D=1 to include.
ARG KICAD_MODELS3D=0
RUN if [ "$KICAD_MODELS3D" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends git ca-certificates && pnpm models3d:kicad; fi
RUN DATABASE_URL=postgresql://build@localhost/build pnpm --filter @circuitforge/web build

# One-shot migration runner (used by the `migrate` compose service).
FROM builder AS migrate
WORKDIR /repo/apps/web
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN useradd --system --uid 10002 --user-group --no-create-home --shell /usr/sbin/nologin web
COPY --from=builder --chown=web:web /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=web:web /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=web:web /repo/apps/web/public ./apps/web/public
USER web:web
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
