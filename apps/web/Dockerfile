# syntax=docker/dockerfile:1
# CodeSearch web: the Next.js search UI as a standalone Node server.
# Build from the repo root:  docker build -f apps/web/Dockerfile -t codesearch-web .
# Runtime config: API_URL (where the api is, read on the server at request time; never sent to browsers).

ARG NODE_IMAGE=node:20-bookworm-slim

# ---- build -------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
# ONNXRUNTIME_NODE_INSTALL=skip: on Linux, onnxruntime-node's install script otherwise downloads the
# GPU (CUDA) build from NuGet, hundreds of MB this CPU-only image never uses. The CPU runtime is bundled.
ENV ONNXRUNTIME_NODE_INSTALL=skip COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Every workspace manifest: --frozen-lockfile checks the lockfile against all of them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter web

COPY apps/web apps/web
RUN NEXT_STANDALONE=true pnpm --filter web build

# ---- runtime: the traced server only, no package manager, no dev dependencies --------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The workspace root is the tracing root, so the server sits at apps/web/server.js inside it.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
# Static assets are not part of the trace; server.js serves them from here.
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
