# syntax=docker/dockerfile:1

# =============================================================================
# STAGE 1 — C++ core.
# Builder MUST match the runtime distro (Debian bookworm). Ubuntu 22.04 ships
# gRPC 1.30 / libprotobuf23; bookworm ships 1.51 / libprotobuf32. Mismatched
# sonames make the binary fail to load at runtime.
# =============================================================================
FROM debian:bookworm-slim AS cpp-builder
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake git pkg-config ca-certificates \
    libgrpc++-dev libprotobuf-dev protobuf-compiler protobuf-compiler-grpc \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /src
# .dockerignore keeps .git, build/, third_party/ and node_modules out of context.
COPY . .
RUN bash scripts/fetch_grammars.sh
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release \
 && cmake --build build -j"$(nproc)"

# =============================================================================
# STAGE 2 — Frontend. Debian (glibc), not Alpine: Vite 8 / rolldown native
# binaries are not reliably available for musl.
# =============================================================================
FROM node:22-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# =============================================================================
# STAGE 3 — Runtime: Python backend + C++ binary + built frontend, one port.
# =============================================================================
FROM python:3.11-slim
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    CODESIGHT_CACHE_DIR=/tmp/codesight/clones \
    CODESIGHT_LOG_DIR=/tmp/codesight/logs \
    CODESIGHT_ALLOW_LOCAL=0 \
    CODESIGHT_RATE_LIMIT=10

RUN apt-get update && apt-get install -y --no-install-recommends \
    git ca-certificates curl libgrpc++1.51 libprotobuf32 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=cpp-builder /src/build /app/build
COPY python /app/python

WORKDIR /app/python
RUN pip install --no-cache-dir -r requirements.txt \
 && python -m grpc_tools.protoc -I. --python_out=. --grpc_python_out=. proto/codesight.proto

COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist
COPY scripts/prod_start.sh /app/prod_start.sh
RUN chmod +x /app/prod_start.sh

WORKDIR /app
EXPOSE 7860
CMD ["/app/prod_start.sh"]