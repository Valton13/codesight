#!/usr/bin/env bash
# Production entrypoint. All writable state lives under /tmp because the
# container may run as a non-root UID with a read-only /app.
set -euo pipefail

mkdir -p "${CODESIGHT_CACHE_DIR:-/tmp/codesight/clones}" \
         "${CODESIGHT_LOG_DIR:-/tmp/codesight/logs}"

cd /app/python
exec python server.py