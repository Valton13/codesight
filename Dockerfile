# syntax=docker/dockerfile:1

# =============================================================================
# STAGE 1 — C++ core.
# Builder MUST match the runtime distro (Debian bookworm) so glibc/sonames align.
# =============================================================================
FROM debian:bookworm-slim AS cpp-builder
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake git pkg-config ca-certificates \
    libgrpc++-dev libprotobuf-dev protobuf-compiler protobuf-compiler-grpc \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY . .
RUN bash scripts/fetch_grammars.sh
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release \
 && cmake --build build -j"$(nproc)"

# Collect the binary's real shared-library dependencies instead of guessing
# apt package names. gRPC pulls in Abseil, RE2, c-ares, etc.; missing any one of
# them causes "error while loading shared libraries" at runtime.
#
# We exclude glibc's core (loader/libc/libm/...) because the runtime base already
# provides a matching copy, and mixing loaders is unsafe. OpenSSL and zlib are
# also already present in the python base image.
RUN mkdir -p /runtime-libs \
 && ldd /src/build/codesight \
      | awk '/=> \// {print $3}' \
      | grep -Ev '/(libc|libm|libpthread|libdl|librt|ld-linux|libssl|libcrypto|libz)[.-]' \
      | sort -u \
      | xargs -r -I{} cp -Lv {} /runtime-libs/ \
 && ls -1 /runtime-libs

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
    CODESIGHT_RATE_LIMIT=10 \
    LD_LIBRARY_PATH=/usr/local/lib/codesight

RUN apt-get update && apt-get install -y --no-install-recommends \
    git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=cpp-builder /src/build /app/build
COPY --from=cpp-builder /runtime-libs /usr/local/lib/codesight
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