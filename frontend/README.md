# CodeSight frontend

React + TypeScript + Vite UI for **CodeSight**. Paste a public GitHub repository (or scan a
local folder on a local/self-hosted instance) and explore its dependency graph, symbols,
impact analysis and repository overview, streamed live over WebSockets.

## Stack

- React 19 + TypeScript, built with Vite
- Mermaid for the dependency graph — lazy-loaded only once a graph exists, rendered with
  `securityLevel: 'strict'` and SVG text labels; repository names/labels are entity-escaped
- Hand-written CSS with three full-app palettes: Deep ink, Ember, Forest (`src/index.css`)

## Scripts

```bash
npm install
npm run dev       # http://localhost:5173, proxies the API to http://127.0.0.1:8000
npm run build     # typecheck + production bundle in dist/
npm run preview   # serve dist/ with the same API proxy
npm test          # unit tests (vitest) for graph/mermaid helpers
npm run lint      # oxlint
```

The backend (FastAPI + C++ engine) lives in `../python` / `../src`. In development, Vite
proxies `/ws`, `/analyze/*`, `/graph`, `/status`, `/overview`, `/health` and `/api` to the
local backend, so no CORS setup is needed.

## Backend URL configuration

By default the frontend calls the same origin it was served from (one container / one port).
For a split deployment (e.g. static frontend on Vercel, API on Render), set at build time:

| Variable | Example | Purpose |
|---|---|---|
| `VITE_API_URL` | `https://codesight-latest.onrender.com` | REST API base |
| `VITE_WS_URL` | `wss://codesight-latest.onrender.com/ws` | WebSocket URL (defaults to `VITE_API_URL` with `ws(s)`) |
| `VITE_DEV_BACKEND` | `http://127.0.0.1:8000` | Target for the dev/preview proxy only |

See `.env.example`.

## Structure

```
src/
  App.tsx                 app state, URL sync, keyboard shortcuts, layout
  components/
    Topbar.tsx            brand, URL form, status pill
    Sidebar.tsx           repository summary, tabs, graph controls, insights, activity
    DiagramCanvas.tsx     Mermaid rendering, pan/zoom/pinch, export, node clicks
    NodeDrawer.tsx        selected node details (dialog with focus trap)
    Toasts.tsx            transient notifications
    ErrorBoundary.tsx     per-view / root error fallback
  hooks/
    useAnalysisSocket.ts  single WebSocket + backoff/reconnect + server state
    useToasts.ts          toast queue
  lib/
    graph.ts              graph types, traversal/focus subgraph, Mermaid source builder
    config.ts             API/WS endpoint resolution
    ui.ts                 shared UI types
    graph.test.ts         unit tests
```

## Notes

- View state is deep-linkable: `?repo=owner/repo&tab=view&focus=<nodeId>&drawer=<nodeId>`.
  Opening a link for a repo the backend is not currently holding triggers one analysis.
- Large graphs (>320 nodes) automatically cap method nodes; this is reflected in the UI.
- The backend holds one shared analysis session, so the graph is a shared public view.
