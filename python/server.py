"""CodeSight backend: gRPC ingest, GitHub analysis, repo overview, WebSocket fan-out.

In production this single process also serves the built React frontend, so the
whole app runs behind one port (required by Hugging Face Spaces).
"""

import asyncio
import os
import subprocess
import threading
import time
from concurrent import futures
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, List, Optional, Set

import grpc
import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import proto.codesight_pb2 as pb2
import proto.codesight_pb2_grpc as pb2_grpc
from graph_builder import GraphBuilder
from github_analyzer import ROOT, clone_repo, parse_github_url
from repo_insights import analyze_repo

# --- runtime configuration ---------------------------------------------------
LOG_DIR = Path(os.environ.get("CODESIGHT_LOG_DIR", str(ROOT / "logs")))
# Local-folder scanning reads arbitrary paths; it MUST be off on a public host.
ALLOW_LOCAL = os.environ.get("CODESIGHT_ALLOW_LOCAL", "0") == "1"
RATE_LIMIT = int(os.environ.get("CODESIGHT_RATE_LIMIT", "10"))  # analyses/hour/client

graph_builder = GraphBuilder()
websocket_connections: Set[WebSocket] = set()
app_event_loop: Optional[asyncio.AbstractEventLoop] = None

analysis_lock = threading.Lock()
analysis = {
    "phase": "idle",
    "message": "Paste a GitHub URL to analyze a repository.",
    "repo": None,
    "scanned": 0,
    "error": None,
}
overview: Optional[dict] = None
_last_graph_broadcast = 0.0
_rate_hits: Dict[str, List[float]] = {}


def client_ip(request: Request) -> str:
    """Real client IP behind the host's reverse proxy."""
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def rate_ok(ip: str) -> bool:
    """Sliding-window limiter: at most RATE_LIMIT analyses per hour per client."""
    now = time.time()
    hits = [t for t in _rate_hits.get(ip, []) if now - t < 3600]
    if len(hits) >= RATE_LIMIT:
        _rate_hits[ip] = hits
        return False
    hits.append(now)
    _rate_hits[ip] = hits
    if len(_rate_hits) > 4096:
        _rate_hits.clear()
    return True


def schedule(msg: dict):
    if app_event_loop is not None:
        asyncio.run_coroutine_threadsafe(broadcast(msg), app_event_loop)


async def broadcast(msg: dict):
    dead = set()
    for ws in list(websocket_connections):
        try:
            await ws.send_json(msg)
        except Exception:
            dead.add(ws)
    websocket_connections.difference_update(dead)


def broadcast_graph(force: bool = False):
    global _last_graph_broadcast
    now = time.monotonic()
    if not force and now - _last_graph_broadcast < 0.25:
        return
    _last_graph_broadcast = now
    schedule({"type": "graph", **graph_builder.get_graph_state()})


def set_status(**kw):
    analysis.update(kw)
    schedule({"type": "status", **analysis})


def publish_overview(root: Path):
    global overview
    try:
        overview = analyze_repo(root, graph_builder.imports_by_file())
        schedule({"type": "overview", **overview})
    except Exception as exc:
        overview = None
        schedule({"type": "overview_error", "error": str(exc)})


class CodeSightServicer(pb2_grpc.CodeSightServiceServicer):
    def SendParsedFile(self, request, context):
        try:
            graph_builder.update_from_parsed_file(request)
            broadcast_graph()
            return pb2.AckResponse(success=True, message="OK")
        except Exception as e:
            return pb2.AckResponse(success=False, message=str(e))

    def GetGraphState(self, request, context):
        state = graph_builder.get_graph_state()
        return pb2.GraphState(
            nodes=[pb2.Node(id=n["id"], label=n["label"], type=n["type"])
                   for n in state["nodes"]],
            edges=[pb2.Edge(from_=e["from"], to=e["to"], type=e["type"])
                   for e in state["edges"]],
            mermaid_diagram="",
        )


def start_grpc_server():
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    pb2_grpc.add_CodeSightServiceServicer_to_server(CodeSightServicer(), server)
    server.add_insecure_port("127.0.0.1:50051")  # internal only, never exposed
    server.start()
    print("gRPC server started on 127.0.0.1:50051")
    server.wait_for_termination()


def scan_directory(dest: Path) -> int:
    binary = ROOT / "build" / "codesight"
    if not binary.exists():
        raise RuntimeError("C++ binary missing. Run: cmake --build build")

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    scanned = 0
    with open(LOG_DIR / "scan.log", "w") as log:
        proc = subprocess.Popen(
            [str(binary), "--scan", str(dest), "300"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        for line in proc.stdout:
            log.write(line)
            line = line.strip()
            if line.startswith("[SCAN]"):
                scanned += 1
                if scanned % 10 == 0:
                    set_status(scanned=scanned, message=f"Parsed {scanned} files…")
            elif line.startswith("[SCAN_ERROR]"):
                raise RuntimeError(line)
        proc.wait(timeout=300)

    if proc.returncode != 0:
        raise RuntimeError(f"Scanner exited with code {proc.returncode}")
    return scanned


def run_analysis(owner: Optional[str], repo: Optional[str],
                 branch: Optional[str], local_path: Optional[str]):
    global overview
    try:
        label = f"{owner}/{repo}" if owner else local_path
        set_status(phase="cloning", repo=label, scanned=0, error=None,
                   message=f"Preparing {label}…")
        graph_builder.reset(repo=label)
        overview = None
        schedule({"type": "overview_reset"})
        broadcast_graph(force=True)

        if local_path:
            dest = Path(local_path).expanduser().resolve()
            if not dest.is_dir():
                raise RuntimeError(f"Not a directory: {dest}")
        else:
            dest = clone_repo(owner, repo, branch)

        graph_builder.repo_root = str(dest)
        set_status(phase="scanning", message="C++ engine parsing repository…")
        scanned = scan_directory(dest)

        set_status(phase="ready", scanned=scanned,
                   message=f"Analyzed {scanned} files from {label}.")
        broadcast_graph(force=True)
        publish_overview(dest)
    except Exception as e:
        set_status(phase="error", error=str(e), message=str(e))
    finally:
        analysis_lock.release()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start the gRPC ingest server alongside FastAPI (works under uvicorn import)."""
    global app_event_loop
    app_event_loop = asyncio.get_running_loop()
    threading.Thread(target=start_grpc_server, daemon=True).start()
    yield
    websocket_connections.clear()


app = FastAPI(title="CodeSight", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=False,
    allow_methods=["*"], allow_headers=["*"],
)


class AnalyzeRequest(BaseModel):
    url: str


class LocalRequest(BaseModel):
    path: str


@app.get("/health")
async def health():
    return {"ok": True}


@app.get("/api")
async def api_root():
    return {"message": "CodeSight backend is running"}


@app.get("/graph")
async def get_graph():
    return graph_builder.get_graph_state()


@app.get("/status")
async def get_status():
    return analysis


@app.get("/overview")
async def get_overview():
    return overview or {}


@app.post("/analyze/github")
async def analyze_github(req: AnalyzeRequest, request: Request):
    if not rate_ok(client_ip(request)):
        raise HTTPException(status_code=429, detail="Rate limit reached. Try again later.")
    try:
        owner, repo, branch = parse_github_url(req.url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not analysis_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="An analysis is already running.")

    threading.Thread(target=run_analysis, args=(owner, repo, branch, None),
                     daemon=True).start()
    return {"accepted": True, "repo": f"{owner}/{repo}"}


@app.post("/analyze/local")
async def analyze_local(req: LocalRequest):
    # Disabled by default: on a public host this would expose the filesystem.
    if not ALLOW_LOCAL:
        raise HTTPException(status_code=403, detail="Local analysis is disabled on this deployment.")
    if not analysis_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="An analysis is already running.")
    threading.Thread(target=run_analysis, args=(None, None, None, req.path),
                     daemon=True).start()
    return {"accepted": True, "repo": req.path}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    websocket_connections.add(websocket)
    try:
        await websocket.send_json({"type": "status", **analysis})
        await websocket.send_json({"type": "graph", **graph_builder.get_graph_state()})
        if overview:
            await websocket.send_json({"type": "overview", **overview})
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        websocket_connections.discard(websocket)
    except Exception:
        websocket_connections.discard(websocket)


# ---------------------------------------------------------------------------
# Static frontend mount MUST be registered LAST.
# Starlette matches routes in registration order; mounting "/" earlier would
# shadow every API route above and the /ws WebSocket.
# ---------------------------------------------------------------------------
_frontend_dist = ROOT / "frontend" / "dist"
if _frontend_dist.exists():
    app.mount("/", StaticFiles(directory=str(_frontend_dist), html=True), name="static")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run("server:app", host="0.0.0.0", port=port, reload=False)