# CodeSight

**Live code-architecture observatory.** Paste any public GitHub repository and get a real-time dependency graph — symbols, API routes, call edges, impact analysis, risk scoring, and a repo fingerprint — streamed straight into your browser. No install, no account.

**[→ Try the live demo](https://codesight-latest.onrender.com)**

[![CI](https://github.com/Valton13/codesight/actions/workflows/ci.yml/badge.svg)](https://github.com/Valton13/codesight/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/container-ghcr.io%2Fvalton13%2Fcodesight-blue)](https://github.com/Valton13/codesight/pkgs/container/codesight)

Hybrid **C++ / Python / React** system. A C++ core parses code with tree-sitter across 12 languages; a Python backend builds the graph, computes metrics, and fingerprints the repository; a React frontend renders everything live over WebSockets. The two processes talk over **gRPC + Protocol Buffers**.

## Performance

Measured on `python/` directory of this repository (300 files, single-language workload):

| Metric | Value |
|---|---|
| C++ parse throughput | **550 files/sec** (1.8 ms/file) |
| Symbols extracted | 4,522 |
| Imports resolved | 2,640 |
| API routes extracted | 8 |
| Call sites extracted | 15,979 |
| Python ingest | 15 ms |
| Graph build | 360 ms |
| Repo fingerprint | 6 ms |
| Graph nodes / edges | 4,969 / 9,173 |
| Resolved call edges | 2,387 |

Supported languages: Python, JavaScript, TypeScript, TSX, C, C++, Go, Java, C#, Rust, Ruby, PHP. CSV/JSON/YAML/TOML/SQL/XML recorded as data-asset nodes.

## Try it

**Live:** open [codesight-latest.onrender.com](https://codesight-latest.onrender.com), paste a GitHub URL, hit Analyze.

**One command locally:**

```bash
docker run --rm -p 7860:7860 ghcr.io/valton13/codesight:latest
```

Then open http://localhost:7860. Or build and run it with Compose (same image, healthcheck included):

```bash
docker compose up --build
```

To enable local-folder scanning in your own instance:

```bash
docker run --rm -p 7860:7860 -e CODESIGHT_ALLOW_LOCAL=1 \
  ghcr.io/valton13/codesight:latest
```

## Architecture

```mermaid
flowchart LR
    subgraph core["C++ core"]
        W["tree-sitter parser<br/>12 grammars"]
    end

    subgraph backend["Python backend"]
        G["gRPC server :50051<br/>(loopback only)"]
        GB["GraphBuilder<br/>nodes, edges, metrics"]
        API["FastAPI :PORT<br/>REST + WebSocket + React"]
    end

    subgraph frontend["React frontend"]
        M["Mermaid canvas"]
    end

    W -->|"gRPC / Protobuf"| G
    G --> GB
    GB --> API
    API -->|"WebSocket"| M
```

Production model: one container, one port. FastAPI serves the built React assets, the REST API, and the WebSocket. The C++ engine runs as a short-lived subprocess per analysis. gRPC binds to loopback only.

## Deployment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `7860` | HTTP listen port |
| `CODESIGHT_CACHE_DIR` | `/tmp/codesight/clones` | Clone cache |
| `CODESIGHT_ALLOW_LOCAL` | `0` | Enable local-folder scan (off on public hosts) |
| `CODESIGHT_RATE_LIMIT` | `10` | Max analyses per IP per hour |

Security: local-folder scanning disabled by default, gRPC loopback-only, per-IP rate limiting, single analysis lock, shallow clones pruned to the two most recent, no secrets in the image.

## Limits

- Files per scan: 300; max file size: 256 KB
- Static approximations — dynamic imports, reflection, and DI can hide real edges
- Linux filesystem watcher only (macOS/Windows on the roadmap)
- Free tier spins down after ~15 minutes idle; next visitor gets a cold start

## License

MIT — see [LICENSE](LICENSE). 