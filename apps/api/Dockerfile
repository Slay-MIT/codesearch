# syntax=docker/dockerfile:1
# CodeSearch api: NestJS + the ONNX query-embedding model, baked into the image.
# Build from the repo root:  docker build -f apps/api/Dockerfile -t codesearch-api .
# Liveness probe: GET /health. Readiness probe: GET /ready (stores + model).

ARG NODE_IMAGE=node:20-bookworm-slim

# ---- build: install, compile, then keep only production dependencies -------------------------
FROM ${NODE_IMAGE} AS build
# ONNXRUNTIME_NODE_INSTALL=skip: on Linux, onnxruntime-node's install script otherwise downloads the
# GPU (CUDA) build from NuGet, hundreds of MB this CPU-only image never uses. The CPU runtime is bundled.
ENV ONNXRUNTIME_NODE_INSTALL=skip COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# pnpm at the version package.json's "packageManager" pins (what CI uses).
RUN corepack enable
WORKDIR /repo

# Manifests first, so the dependency layer is reused until a manifest or the lockfile changes.
# Every workspace manifest is needed: --frozen-lockfile checks the lockfile against all of them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter api

COPY apps/api apps/api
# `deploy` writes a self-contained copy of the package with production dependencies only.
RUN pnpm --filter api build \
 && pnpm --filter api deploy --prod /out \
 && rm -rf /out/dist && cp -r apps/api/dist /out/dist

# onnxruntime-node ships native binaries for every OS and CPU (288 MB installed). Keep only the
# one this image runs on (linux/x64 or linux/arm64, ~25-45 MB).
RUN set -eu; arch="$(node -p process.arch)"; \
    for bin in /out/node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v*; do \
      find "$bin" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} +; \
      find "$bin/linux" -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} +; \
      test -d "$bin/linux/$arch"; \
    done
# Never loaded by the api: onnxruntime-web is transformers.js's *browser* runtime (140 MB; the Node
# build uses onnxruntime-node), and the musl libvips is for Alpine, not this Debian image.
RUN rm -rf /out/node_modules/.pnpm/onnxruntime-web@* \
           /out/node_modules/.pnpm/@img+sharp-libvips-linuxmusl-* \
           /out/node_modules/.pnpm/@img+sharp-linuxmusl-*

# ---- runtime -----------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./

# Bake the model: download it once, at build time, into the library's cache inside the image.
# A container then starts without fetching 90 MB and needs no access to Hugging Face.
RUN node -e "require('./dist/retrieval/transformers-query-embedder.js').loadExtractor().then(() => console.log('embedding model cached'))"

USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
