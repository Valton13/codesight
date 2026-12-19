---
title: CodeSight
emoji: 🔭
license: mit
---

# CodeSight

**A live code-architecture observatory.** Paste any public GitHub repository and watch it clone, parse, and stream a real-time dependency graph — with symbols, API routes, call edges, impact analysis, risk scoring, and a repo fingerprint — straight into your browser. No install, no account.

**[→ Try the live demo](https://codesight.onrender.com)** ← replace with your Render URL

[![CI](https://github.com/Valton13/codesight/actions/workflows/ci.yml/badge.svg)](https://github.com/Valton13/codesight/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docker Image](https://img.shields.io/badge/container-ghcr.io%2Fvalton13%2Fcodesight-blue)](https://github.com/Valton13/codesight/pkgs/container/codesight)

CodeSight is a hybrid **C++ / Python / React** system. A C++ core parses code with tree-sitter; a Python backend builds the graph, computes metrics, and fingerprints the repository; a React frontend renders everything live over WebSockets. The two processes talk over **gRPC + Protocol Buffers**.

---

## What it does

- **Analyzes any public GitHub repo** — shallow clone, live pipeline, zero setup
- **Parses 12 languages** into symbols: classes, interfaces, structs, enums, traits, modules, functions, methods, constructors — with export flags and cyclomatic complexity
- **Extracts API routes** (FastAPI/Flask, Express/Nest, Spring, Gin/Echo/Fiber, Rails, Laravel)
- **Resolves call edges** (function → function) with confidence labels, plus internal vs. external import edges
- **Impact analysis**: click any file to trace *depends-on*, *used-by*, or *both*, with a depth slider
- **Graph insights**: circular dependencies (Tarjan SCC), key files (PageRank), complexity hotspots, orphan files
- **Risk heatmap** overlay combining complexity, fan-in, and test presence
- **Repo fingerprint**: language breakdown, frameworks, entry points, build/test/lint commands, CI, license, docs, monorepo detection
- **Exports**: SVG, PNG, and raw Mermaid source
- **Tested + CI**: C++ parser fixtures, pytest, GitHub Actions on every push

---

## Architecture

```mermaid
flowchart LR
    subgraph core["C++ core"]
        W["tree-sitter parser<br/>12 grammars"]
        S["--scan / --bench modes"]
    end

    subgraph backend["Python backend"]
        G["gRPC server :50051<br/>(loopback only)"]
        GB["GraphBuilder<br/>nodes, edges, metrics"]
        RI["repo_insights<br/>fingerprint"]
        API["FastAPI :PORT<br/>REST + WebSocket + React"]
    end

    subgraph frontend["React frontend"]
        M["Mermaid canvas<br/>pan / zoom / fit"]
        UI["Overview / View / Impact / Insights"]
    end

    W -->|"gRPC / Protobuf"| G
    G --> GB
    GB --> API
    RI --> API
    API -->|"WebSocket push"| M
    M --> UI
```

**Production model:** one container, one port. FastAPI serves the built React assets, the REST API, and the WebSocket. The C++ engine runs as a short-lived subprocess per analysis. gRPC binds to loopback only — never exposed.

---

## Supported languages

Python, JavaScript, TypeScript, TSX, C, C++, Go, Java, C#, Rust, Ruby, PHP.
CSV/JSON/YAML/TOML/SQL/XML are recorded as data-asset nodes.

---

## Quickstart

### Option 1: Try it live (no install)

Open the **[live demo](https://codesight-latest.onrender.com/)**, paste a GitHub repo URL, and hit Analyze.

### Option 2: Run locally with Docker (one command)

```bash
docker run --rm -p 7860:7860 ghcr.io/valton13/codesight:latest
```

Open http://localhost:7860.

To re-enable local-folder scanning in your own instance:

```bash
docker run --rm -p 7860:7860 \
  -e CODESIGHT_ALLOW_LOCAL=1 \
  ghcr.io/valton13/codesight:latest
```

### Option 3: Build from source

Prereqs: Linux, GCC/Clang + CMake, `libgrpc++-dev` + `protobuf-compiler-grpc`, Python 3.11+, Node 20.19+/22.12+, git.

```bash
git clone https://github.com/Valton13/codesight.git
cd codesight
./scripts/fetch_grammars.sh

sudo apt-get install -y build-essential cmake libgrpc++-dev protobuf-compiler-grpc
cmake -S . -B build && cmake --build build -j"$(nproc)"

cd python
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
python -m grpc_tools.protoc -I. --python_out=. --grpc_python_out=. proto/codesight.proto
cd ../frontend && npm install && cd ..

export CODESIGHT_ALLOW_LOCAL=1
python python/server.py   # reads PORT, defaults to 8000
```

Open http://localhost:8000.

---

## Deployment

CodeSight is deployed as a single Docker image. The same image runs on any container host.

### Build pipeline

| Stage | Base | Produces |
|---|---|---|
| C++ builder | Debian bookworm slim | Compiled binary; grammars fetched at build time |
| Frontend builder | Node 22 (Debian) | Static React bundle |
| Runtime | Python 3.11 slim (bookworm) | Python + binary + bundle + matched gRPC/protobuf runtime libs |

The builder and runtime are both Debian bookworm so shared-library sonames match. The runtime resolves the binary's actual dependencies with `ldd` and bundles them, eliminating missing-library failures.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `7860` | HTTP listen port (hosts inject this) |
| `CODESIGHT_CACHE_DIR` | `/tmp/codesight/clones` | Where cloned repos live |
| `CODESIGHT_LOG_DIR` | `/tmp/codesight/logs` | Scan logs |
| `CODESIGHT_ALLOW_LOCAL` | `0` | Enable local-folder scanning (off on public hosts) |
| `CODESIGHT_RATE_LIMIT` | `10` | Max analyses per IP per hour |

### Security hardening

- **Local-folder scanning is disabled** on public deployments (prevents filesystem enumeration)
- **gRPC binds to loopback only** — internal IPC, never exposed
- **Per-IP rate limiting** on analysis requests
- **Single analysis lock** — one analysis at a time globally
- **Clones are shallow, timeout-bounded, and pruned** to the two most recent
- **No secrets in the image**

---

## Testing

### Test results

| Suite | Count | Status |
|---|---|---|
| C++ parser fixtures | 97 checks | ✅ 97/97 pass |
| Python graph/insights/URL tests | pytest | ✅ pass |
| ABI gate (binary loads in container) | `ldd` clean | ✅ pass |
| Same-origin gate (frontend hits own host) | Network tab | ✅ pass |
| Local scan disabled on prod | HTTP 403 | ✅ verified |

### Run locally

```bash
cmake --build build -j"$(nproc)"
(cd build && ctest --output-on-failure)      # C++ parser + filter fixtures

cd python && source venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest tests -q                     # graph / insights / URL parsing
```

CI runs C++ build + ctest, pytest, and frontend typecheck/build on every push.

---

## Performance (reproducible)

```bash
./scripts/bench.sh
```

Measures C++ parse throughput, Python graph construction, overview fingerprinting, and WebSocket payload size. Results are written to `docs/metrics.json`. Quote only numbers produced by this script.

---

## Limits & configuration

| Setting | Value |
|---|---|
| Files per scan | 300 |
| Max file size parsed | 256 KB |
| WebSocket graph throttle | 250 ms |
| Clone depth / timeout | 1 / 120 s |
| Cached clones kept | 2 |
| Free-tier RAM (Render) | 512 MB |

### What visitors can do

Paste any public repo, view the graph, run impact analysis, read insights, export diagrams.

### What visitors cannot do

- **Local-folder scanning** — disabled on public hosts
- **Private repos** — no GitHub token
- **Live file-watching** — that's the local Docker path only

### Free-tier trade-offs

- Single shared graph across all visitors; one analysis at a time
- 512 MB RAM and fractional CPU on Render free tier — large repos are truncated
- Site spins down after ~15 minutes idle; next visitor gets a cold start (~30–60s)
- Ephemeral disk — nothing persists across rebuilds

---

## Accuracy & limitations

- Import/call relationships are **static approximations**; dynamic imports, reflection, and DI can hide real edges. Call edges carry a confidence label.
- Filesystem watcher is **Linux-only** today (macOS/Windows on the roadmap).
- Export flags and complexity are per-language heuristics, not compiler-grade.

---

## Roadmap

Phase 3: git hotspots/ownership, coverage ingestion, PR/diff impact, commit-keyed snapshots, AI explainer + semantic search, security panel, reports.

Hardening: true incremental tree-sitter parsing, scale beyond scan cap, macOS/Windows watchers, in-graph search, per-session graph state for multi-tenancy.

---

## License

MIT — see [LICENSE](LICENSE).

## Acknowledgements

tree-sitter and grammar authors, Mermaid, FastAPI, gRPC, React, Vite.