import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildFocusGraph, buildMermaid, DEFAULT_OPTIONS, getLevels, riskBucket,
  CALLABLE_KINDS, THEMES, TYPE_KINDS,
  type AnalysisStatus, type FocusDirection, type GraphNode, type GraphState,
  type Overview, type ViewOptions,
} from './lib/graph';

import { API_BASE, WS_URL } from './lib/config';

// Mermaid is heavy; keep it out of the initial landing-page bundle and load the
// canvas only once a graph actually exists.
const DiagramCanvas = lazy(() => import('./components/DiagramCanvas'));

const SAMPLES = ['Valton13/codesight', 'fastapi/fastapi', 'pallets/flask', 'expressjs/express'];

interface Toast {
  id: number; msg: string; kind: 'success' | 'error' | 'info';
  action?: () => void; actionLabel?: string;
}
interface LogLine { t: string; msg: string; phase: string }

type Tab = 'overview' | 'view' | 'impact' | 'insights';
const TABS: Tab[] = ['overview', 'view', 'impact', 'insights'];

const IDLE: AnalysisStatus = {
  phase: 'idle', message: 'Paste a GitHub URL or analyze a local folder.',
  repo: null, scanned: 0, error: null,
};

// Deep-linkable state: ?repo=owner/repo&tab=view&focus=<nodeId>&drawer=<nodeId>
function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab') || '';
  return {
    repo: (params.get('repo') || '').trim(),
    focus: params.get('focus') || null,
    drawer: params.get('drawer') || null,
    tab: (TABS as string[]).includes(tabParam) ? tabParam as Tab : 'overview' as Tab,
  };
}
const INITIAL_URL = readUrlState();

export default function App() {
  const [graph, setGraph] = useState<GraphState | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [status, setStatus] = useState<AnalysisStatus>(IDLE);
  const [conn, setConn] = useState<'connecting' | 'open' | 'reconnecting'>('connecting');
  const [synced, setSynced] = useState(false);
  const [opts, setOpts] = useState<ViewOptions>(DEFAULT_OPTIONS);

  const [url, setUrl] = useState(() =>
    INITIAL_URL.repo && !INITIAL_URL.repo.startsWith('/') && !INITIAL_URL.repo.startsWith('~')
      ? INITIAL_URL.repo : '');
  const [localPath, setLocalPath] = useState('');
  const [log, setLog] = useState<LogLine[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [tab, setTab] = useState<Tab>(INITIAL_URL.tab);
  const [hidden, setHidden] = useState(false);

  const [drawerId, setDrawerId] = useState<string | null>(INITIAL_URL.drawer);
  const [sideOpen, setSideOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [immersive, setImmersive] = useState(false);

  const [focusIdState, setFocusId] = useState<string | null>(INITIAL_URL.focus);
  const [focusDepth, setFocusDepth] = useState(3);
  // Ignore a stale focus id if the node disappears from the graph.
  const focusId = useMemo(
    () => (focusIdState && graph?.nodes.some(n => n.id === focusIdState) ? focusIdState : null),
    [focusIdState, graph],
  );
  const [direction, setDirection] = useState<FocusDirection>('down');

  const [recent, setRecent] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('cs-recent') || '[]'); } catch { return []; }
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const lastUrl = useRef('');
  const toastId = useRef(0);
  const prevPhase = useRef<AnalysisStatus['phase']>('idle');
  const autoRan = useRef(false);
  const restoring = useRef(false);

  const toast = useCallback((msg: string, kind: Toast['kind'] = 'info',
    action?: () => void, actionLabel?: string) => {
    const id = ++toastId.current;
    setToasts(cur => [...cur, { id, msg, kind, action, actionLabel }]);
    setTimeout(() => setToasts(cur => cur.filter(t => t.id !== id)), 5000);
  }, []);

  useEffect(() => {
    let alive = true;
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let attempt = 0;
    let hasConnected = false;

    const connect = () => {
      if (!alive) return;
      if (!hasConnected) setConn('connecting');
      ws = new WebSocket(WS_URL);
      ws.onopen = () => {
        attempt = 0;
        hasConnected = true;
        setConn('open');
      };
      ws.onmessage = event => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'graph') {
            setGraph({ nodes: msg.nodes, edges: msg.edges, meta: msg.meta, insights: msg.insights });
            setSynced(true);
          } else if (msg.type === 'overview') {
            setOverview(msg as Overview);
            setOverviewError(null);
          } else if (msg.type === 'overview_reset') {
            setOverview(null);
            setOverviewError(null);
          } else if (msg.type === 'overview_error') {
            setOverview(null);
            setOverviewError(msg.error || 'Overview unavailable');
            toast('Repository overview unavailable', 'error');
          } else if (msg.type === 'status') {
            if (msg.phase === 'cloning' && prevPhase.current !== 'cloning') {
              // Keep the focus/drawer from a share link while its own repo is loaded.
              const keepRestored = restoring.current && msg.repo === INITIAL_URL.repo;
              restoring.current = false;
              if (!keepRestored) {
                setFocusId(null);
                setDrawerId(null);
              }
            }
            prevPhase.current = msg.phase;
            setStatus(msg);
            setLog(cur => {
              const line = { t: new Date().toLocaleTimeString(), msg: msg.message, phase: msg.phase };
              if (cur[0]?.msg === line.msg) return cur;
              return [line, ...cur].slice(0, 40);
            });
            if (msg.phase === 'ready') toast(`Analysis complete: ${msg.scanned} files`, 'success');
            if (msg.phase === 'error') toast(msg.error || 'Analysis failed', 'error');
          }
        } catch { /* ignore malformed frames */ }
      };
      ws.onclose = () => {
        if (!alive) return;
        setConn('reconnecting');
        // Exponential backoff (capped) + jitter so a sleeping backend can wake up.
        const delay = Math.min(10000, 1000 * 2 ** Math.min(attempt, 4)) + Math.floor(Math.random() * 400);
        attempt += 1;
        timer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
    };

    connect();
    return () => { alive = false; clearTimeout(timer); ws?.close(); };
  }, [toast]);

  const post = useCallback(async (endpoint: string, body: object, label: string) => {
    setHidden(false);
    setStatus(cur => ({ ...cur, phase: 'cloning', message: `Preparing ${label}…`, error: null }));
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.detail || (res.status >= 500
          ? 'The backend is unavailable right now. It may still be waking up — try again in a moment.'
          : `Request failed (${res.status})`);
        setStatus(cur => ({ ...cur, phase: 'error', error: msg }));
        toast(msg, 'error');
        return;
      }
      if (data.repo && endpoint.includes('github')) {
        setRecent(cur => {
          const next = [data.repo, ...cur.filter(x => x !== data.repo)].slice(0, 6);
          localStorage.setItem('cs-recent', JSON.stringify(next));
          return next;
        });
      }
      setSideOpen(false);
    } catch {
      const msg = 'Could not reach the backend. Check your connection and try again.';
      setStatus(cur => ({ ...cur, phase: 'error', error: msg }));
      toast(msg, 'error');
    }
  }, [toast]);

  const analyze = useCallback((target: string) => {
    const value = target.trim();
    if (!value) { toast('Enter a GitHub URL first', 'error'); inputRef.current?.focus(); return; }
    lastUrl.current = value;
    post('/analyze/github', { url: value }, value);
  }, [post, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (focusId) setFocusId(null);
        else if (drawerId) setDrawerId(null);
        else if (immersive) setImmersive(false);
      }
      if (e.key === '/' && document.activeElement !== inputRef.current) {
        e.preventDefault(); inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusId, drawerId, immersive]);

  // Move keyboard focus into the node drawer when it opens and restore it on close.
  useEffect(() => {
    if (!drawerId) return;
    const el = drawerRef.current;
    if (!el) return;
    const previous = document.activeElement as HTMLElement | null;
    el.focus({ preventScroll: true });
    return () => {
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [drawerId]);

  const onDrawerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusables = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ));
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === event.currentTarget)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const busy = status.phase === 'cloning' || status.phase === 'scanning';

  // Restore a shared link: if the URL names a repo that is not the server's
  // current session, analyze it once after the first WebSocket sync.
  useEffect(() => {
    if (autoRan.current || !INITIAL_URL.repo || conn !== 'open' || !synced) return;
    autoRan.current = true;
    if (graph?.meta.repo === INITIAL_URL.repo) return;
    if (status.phase === 'cloning' || status.phase === 'scanning') {
      toast('Another analysis is running — try the shared link again in a moment.', 'info');
      return;
    }
    restoring.current = true;
    if (INITIAL_URL.repo.startsWith('/') || INITIAL_URL.repo.startsWith('~')) {
      // oxlint-disable-next-line react/set-state-in-effect -- one-shot restore of a shared link
      post('/analyze/local', { path: INITIAL_URL.repo }, INITIAL_URL.repo);
    } else {
      // oxlint-disable-next-line react/set-state-in-effect -- one-shot restore of a shared link
      analyze(INITIAL_URL.repo);
    }
  }, [conn, synced, graph, status.phase, post, analyze, toast]);

  // Keep the address bar in sync so the current view can be shared or reloaded.
  useEffect(() => {
    if (!synced) return;
    const params = new URLSearchParams();
    const repo = graph?.meta.repo;
    if (repo) params.set('repo', repo);
    if (tab !== 'overview') params.set('tab', tab);
    if (focusId) params.set('focus', focusId);
    if (drawerId) params.set('drawer', drawerId);
    const qs = params.toString();
    const next = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) window.history.replaceState(null, '', next);
  }, [synced, graph?.meta.repo, tab, focusId, drawerId]);

  const levels = useMemo(
    () => (graph && focusId ? getLevels(graph, focusId, direction) : null),
    [graph, focusId, direction],
  );

  const maxLevel = useMemo(
    () => (levels ? Math.max(0, ...levels.values()) : 0), [levels],
  );

  const focusGraph = useMemo(() => {
    if (!graph || !focusId || !levels) return null;
    const depth = focusDepth >= 10 ? Number.POSITIVE_INFINITY : focusDepth;
    return buildFocusGraph(graph, focusId, depth, levels);
  }, [graph, focusId, levels, focusDepth]);

  const displayGraph = hidden ? null : focusGraph || graph;
  const tooBig = (displayGraph?.nodes.length || 0) > 320;

  const effectiveOpts = useMemo(() => {
    return {
      ...opts,
      symbolFilter: tooBig && opts.symbolFilter === 'all' ? 'types' as const : opts.symbolFilter,
    };
  }, [opts, tooBig]);

  const rendered = useMemo(() => {
    if (!displayGraph?.nodes.length) return null;
    return buildMermaid(displayGraph, effectiveOpts,
      focusId && levels ? { rootId: focusId, levels } : null);
  }, [displayGraph, effectiveOpts, focusId, levels]);

  const impact = useMemo(() => {
    if (!focusGraph || !graph) return null;
    const files = focusGraph.nodes.filter(n => n.type === 'file');
    return {
      files: files.length,
      tests: files.filter(n => n.is_test).length,
      deps: focusGraph.nodes.filter(n => n.type === 'external').length,
      routes: focusGraph.nodes.filter(n => n.type === 'route').length,
      symbols: focusGraph.nodes.filter(n =>
        (CALLABLE_KINDS as readonly string[]).includes(n.type) ||
        (TYPE_KINDS as readonly string[]).includes(n.type)).length,
      maxRisk: files.reduce((m, n) => Math.max(m, n.risk || 0), 0),
    };
  }, [focusGraph, graph]);

  const chainByLevel = useMemo(() => {
    if (!focusGraph || !levels) return [];
    const grouped = new Map<number, GraphNode[]>();
    for (const node of focusGraph.nodes) {
      if (node.type !== 'file' && node.type !== 'external') continue;
      const level = levels.get(node.id) ?? 0;
      if (!grouped.has(level)) grouped.set(level, []);
      grouped.get(level)!.push(node);
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0]);
  }, [focusGraph, levels]);

  const drawerNode = useMemo(
    () => graph?.nodes.find(n => n.id === drawerId) || null, [graph, drawerId],
  );
  const drawerEdges = useMemo(
    () => (drawerNode && graph
      ? graph.edges.filter(e => e.from === drawerNode.id || e.to === drawerNode.id) : []),
    [graph, drawerNode],
  );
  const drawerChildren = useMemo(
    () => (drawerNode && graph
      ? graph.nodes.filter(n => n.file === drawerNode.id && n.type !== 'route') : []),
    [graph, drawerNode],
  );

  const enterFocus = useCallback((id: string) => {
    setHidden(false);
    setFocusId(id); setDrawerId(id); setFocusDepth(3);
    setOpts(cur => ({ ...cur, direction: 'LR', groupFolders: false }));
    setTab('impact');
  }, []);

  const focusByPath = useCallback((rel: string) => {
    const node = graph?.nodes.find(n => n.type === 'file' &&
      (`${n.sub}/${n.label}` === rel || n.label === rel || n.id.endsWith('/' + rel)));
    if (node) enterFocus(node.id);
    else toast(`File not in graph: ${rel}`, 'info');
  }, [graph, enterFocus, toast]);

  const handleNodeClick = useCallback((id: string) => {
    const node = graph?.nodes.find(n => n.id === id);
    if (!node) return;
    setDrawerId(id);
    if (node.type === 'file') enterFocus(id);
  }, [graph, enterFocus]);

  const set = <K extends keyof ViewOptions>(key: K, value: ViewOptions[K]) =>
    setOpts(cur => ({ ...cur, [key]: value }));

  // Client-side hide: the backend keeps the session, but updates/reconnects
  // won't pop the graph back until the user shows it or starts a new analysis.
  const hideGraph = () => {
    setHidden(true); setFocusId(null); setDrawerId(null);
    toast('Graph hidden', 'info', () => setHidden(false), 'Undo');
  };

  const theme = THEMES[opts.theme];
  const meta = graph?.meta;
  const insights = graph?.insights;
  const focusRoot = graph?.nodes.find(n => n.id === focusId) || null;

  return (
    <div
      className={`app-shell ${collapsed ? 'collapsed' : ''} ${immersive ? 'immersive' : ''} theme-${opts.theme}`}
      style={{ ['--accent' as any]: theme.file[1], ['--accent-2' as any]: theme.line }}
    >
      <div className="bg-grid" aria-hidden />
      <div className="bg-glow glow-a" aria-hidden />
      <div className="bg-glow glow-b" aria-hidden />

      <header className="topbar">
        <button className="hamburger" onClick={() => setSideOpen(o => !o)}
          aria-label={sideOpen ? 'Close controls' : 'Open controls'} aria-expanded={sideOpen} aria-controls="sidebar">
          <span /><span /><span />
        </button>

        <div className="brand">
          <svg className="brand-mark" viewBox="0 0 32 32" width="26" height="26" aria-hidden>
            <circle cx="7" cy="8" r="3.4" fill="var(--accent)" />
            <circle cx="25" cy="6" r="2.6" fill="#fbbf24" />
            <circle cx="24" cy="24" r="3.4" fill="#34d399" />
            <circle cx="9" cy="25" r="2.4" fill="#f472b6" />
            <path d="M9 10l13 12M10 8h12M8 11v11M22 9v12" stroke="var(--accent-2)" strokeWidth="1.3" opacity=".7" />
          </svg>
          <span className="brand-name">CodeSight</span>
          <span className="brand-tag">repo observatory</span>
        </div>

        <form className="url-form" onSubmit={e => { e.preventDefault(); analyze(url); }}>
          <input
            ref={inputRef}
            className="url-input"
            aria-label="GitHub repository URL or owner/repo"
            placeholder="https://github.com/owner/repo  —  press / to focus"
            value={url}
            onChange={e => setUrl(e.target.value)}
            spellCheck={false}
          />
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Analyzing…' : 'Analyze'}
          </button>
        </form>

        <button className="icon-btn collapse-btn" onClick={() => setCollapsed(v => !v)}
          title={collapsed ? 'Show panels' : 'Hide panels'}
          aria-label={collapsed ? 'Show panels' : 'Hide panels'}
          aria-expanded={!collapsed} aria-controls="sidebar">
          {collapsed ? '›' : '‹'}
        </button>

        <div
          className={`status-pill ${conn !== 'open' ? 'phase-connecting' : `phase-${status.phase}`}`}
          role="status" aria-live="polite"
          title={conn === 'open' ? 'Connected to backend' : 'Backend connection is not ready'}
        >
          <span className="dot" />
          {conn === 'connecting' && 'Connecting…'}
          {conn === 'reconnecting' && 'Reconnecting…'}
          {conn === 'open' && status.phase === 'idle' && 'Idle'}
          {conn === 'open' && status.phase === 'cloning' && 'Preparing'}
          {conn === 'open' && status.phase === 'scanning' && `Scanning ${status.scanned}`}
          {conn === 'open' && status.phase === 'ready' && 'Live'}
          {conn === 'open' && status.phase === 'error' && 'Error'}
        </div>
      </header>

      {collapsed && !immersive && (
        <button className="side-reopen" onClick={() => setCollapsed(false)}>Panels ›</button>
      )}
      {immersive && (
        <button className="immersive-exit" onClick={() => setImmersive(false)}>Exit wide view</button>
      )}

      <div className="layout">
        {sideOpen && <div className="side-overlay" onClick={() => setSideOpen(false)} aria-hidden />}

        <aside id="sidebar" className={`sidebar ${sideOpen ? 'open' : ''}`} aria-label="Analysis panels">
          <section className="card repo-card">
            <h3>Repository</h3>
            <div className="repo-name">{meta?.repo || status.repo || 'No repository analyzed'}</div>
            <div className="meta-grid">
              <div className="meta-item"><b>{meta?.files ?? 0}</b><span>files</span></div>
              <div className="meta-item"><b>{meta?.types ?? 0}</b><span>types</span></div>
              <div className="meta-item"><b>{meta?.functions ?? 0}</b><span>funcs</span></div>
              <div className="meta-item"><b>{meta?.externals ?? 0}</b><span>deps</span></div>
            </div>
            {busy && <div className="scan-bar"><span /></div>}
          </section>

          <div className="tabs" role="tablist" aria-label="Analysis sections">
            {(['overview', 'view', 'impact', 'insights'] as Tab[]).map(t => (
              <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t}
                aria-controls={`panel-${t}`} className={`tab ${tab === t ? 'active' : ''}`}
                onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'overview' && (
            <>
              <section className="card">
                <h3>Local folder</h3>
                <form className="inline-form" onSubmit={e => {
                  e.preventDefault();
                  if (localPath.trim()) post('/analyze/local', { path: localPath.trim() }, localPath.trim());
                }}>
                  <input id="local-path" className="text-input" aria-label="Local folder path"
                    placeholder="/path/to/project"
                    value={localPath} onChange={e => setLocalPath(e.target.value)} spellCheck={false} />
                  <button className="btn ghost" type="submit" disabled={busy}>Scan</button>
                </form>
              </section>

              {overview ? (
                <>
                  <section className="card">
                    <h3>Languages</h3>
                    <div className="bars">
                      {overview.languages.map(l => (
                        <div key={l.name} className="bar-row">
                          <span className="bar-label">{l.name}</span>
                          <div className="bar-track">
                            <div className="bar-fill" style={{ width: `${Math.max(2, l.percent)}%` }} />
                          </div>
                          <span className="bar-value">{l.percent}%</span>
                        </div>
                      ))}
                    </div>
                    <div className="kv-row">
                      <span>{overview.loc.toLocaleString()} LOC</span>
                      <span>{overview.files} files</span>
                      <span>{overview.tests.files} tests</span>
                    </div>
                  </section>

                  <section className="card">
                    <h3>Stack</h3>
                    <div className="chips">
                      {overview.frameworks.length === 0 && <span className="dim">No frameworks detected</span>}
                      {overview.frameworks.map(f => (
                        <span key={f.name} className={`chip static fw-${f.kind}`}>{f.name}</span>
                      ))}
                    </div>
                    <div className="kv-row">
                      <span>{overview.package_managers.join(', ') || 'no manifest'}</span>
                    </div>
                    {overview.monorepo.detected && (
                      <p className="hint">Monorepo: {overview.monorepo.tool}</p>
                    )}
                  </section>

                  <section className="card">
                    <h3>Entry points</h3>
                    <div className="fn-list">
                      {overview.entry_points.length === 0 && <span className="dim">None detected</span>}
                      {overview.entry_points.map(p => (
                        <button key={p} onClick={() => focusByPath(p)}>{p}<span>open</span></button>
                      ))}
                    </div>
                  </section>

                  <section className="card">
                    <h3>Commands</h3>
                    {Object.entries(overview.commands).map(([kind, cmds]) =>
                      cmds.length ? (
                        <div key={kind} className="cmd-group">
                          <span className="cmd-kind">{kind}</span>
                          {cmds.map(c => <code key={c}>{c}</code>)}
                        </div>
                      ) : null,
                    )}
                  </section>

                  <section className="card">
                    <h3>Health</h3>
                    <div className="kv"><span>license</span><code>{overview.license || 'none'}</code></div>
                    <div className="kv"><span>CI</span><code>{overview.ci.length} workflows</code></div>
                    <div className="kv"><span>README</span><code>{overview.docs.readme ? 'yes' : 'no'}</code></div>
                    <div className="kv"><span>docs dir</span><code>{overview.docs.docs_dir ? 'yes' : 'no'}</code></div>
                    <div className="kv"><span>deps</span><code>{overview.dependencies.direct} + {overview.dependencies.dev} dev</code></div>
                  </section>
                </>
              ) : (
                <section className="card">
                  <h3>Overview</h3>
                  {overviewError ? (
                    <p className="hint error-text">Overview unavailable: {overviewError}</p>
                  ) : (
                    <>
                      <p className="dim">Analyze a repository to see languages, frameworks, entry points and commands.</p>
                      <div className="chips">
                        {SAMPLES.map(s => (
                          <button key={s} className="chip" onClick={() => { setUrl(s); analyze(s); }}>{s}</button>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              )}
            </>
          )}

          {tab === 'view' && (
            <section className="card">
              <h3>Graph controls</h3>

              <div className="control-row">
                <label htmlFor="opt-symbols">Symbols</label>
                <select id="opt-symbols" value={effectiveOpts.symbolFilter}
                  onChange={e => set('symbolFilter', e.target.value as ViewOptions['symbolFilter'])}>
                  <option value="none">Files only</option>
                  <option value="types">+ Types</option>
                  <option value="all" disabled={tooBig}>+ Methods</option>
                </select>
              </div>
              {tooBig && (
                <p className="hint" title="Large graphs are capped to keep layout and rendering responsive">
                  Large graph ({displayGraph?.nodes.length} nodes) — method nodes are limited.
                </p>
              )}
              {displayGraph && rendered && (
                <p className="hint">Showing {rendered.visible} of {displayGraph.nodes.length} nodes.</p>
              )}

              <div className="control-row">
                <label htmlFor="opt-color">Color by</label>
                <select id="opt-color" value={opts.colorMode}
                  onChange={e => set('colorMode', e.target.value as ViewOptions['colorMode'])}>
                  <option value="type">Node type</option>
                  <option value="risk">Risk heatmap</option>
                </select>
              </div>

              <label className="control-row switch-row">
                <span>External deps</span>
                <input type="checkbox" checked={opts.showExternals}
                  onChange={e => set('showExternals', e.target.checked)} />
                <i className="switch" />
              </label>

              <label className="control-row switch-row">
                <span>Folder groups</span>
                <input type="checkbox" checked={opts.groupFolders}
                  onChange={e => set('groupFolders', e.target.checked)} />
                <i className="switch" />
              </label>

              <label className="control-row switch-row">
                <span>Edge labels</span>
                <input type="checkbox" checked={opts.edgeLabels}
                  onChange={e => set('edgeLabels', e.target.checked)} />
                <i className="switch" />
              </label>

              <div className="control-row">
                <label htmlFor="opt-layout">Layout</label>
                <select id="opt-layout" value={opts.direction}
                  onChange={e => set('direction', e.target.value as 'TD' | 'LR')}>
                  <option value="TD">Top → down</option>
                  <option value="LR">Left → right</option>
                </select>
              </div>

              <div className="control-row">
                <label htmlFor="opt-palette">Palette</label>
                <select id="opt-palette" value={opts.theme}
                  onChange={e => set('theme', e.target.value as ViewOptions['theme'])}>
                  <option value="ink">Deep ink</option>
                  <option value="ember">Ember</option>
                  <option value="forest">Forest</option>
                </select>
              </div>

              <div className="control-row range-row">
                <label htmlFor="opt-font">Font {opts.fontSize}px</label>
                <input id="opt-font" type="range" min={10} max={22} value={opts.fontSize}
                  onChange={e => set('fontSize', +e.target.value)} />
              </div>
              <div className="control-row range-row">
                <label htmlFor="opt-node-gap">Node gap {opts.nodeSpacing}</label>
                <input id="opt-node-gap" type="range" min={10} max={90} value={opts.nodeSpacing}
                  onChange={e => set('nodeSpacing', +e.target.value)} />
              </div>
              <div className="control-row range-row">
                <label htmlFor="opt-rank-gap">Rank gap {opts.rankSpacing}</label>
                <input id="opt-rank-gap" type="range" min={20} max={140} value={opts.rankSpacing}
                  onChange={e => set('rankSpacing', +e.target.value)} />
              </div>

              <div className="btn-row">
                <button className="btn ghost" onClick={() => setOpts(DEFAULT_OPTIONS)}>Reset</button>
                <button className="btn ghost danger" onClick={hideGraph} disabled={!graph || hidden} title="Hide the graph in this tab (the server keeps the session)">Hide</button>
              </div>

              <div className="legend">
                <span className="legend-item"><i style={{ background: theme.file[1] }} />file</span>
                <span className="legend-item"><i style={{ background: theme.sym[1] }} />type</span>
                <span className="legend-item"><i style={{ background: theme.fn[1] }} />callable</span>
                <span className="legend-item"><i style={{ background: theme.ext[1] }} />dependency</span>
              </div>
            </section>
          )}

          {tab === 'impact' && (
            <section className="card">
              <h3>Impact analysis</h3>
              {!focusRoot ? (
                <p className="dim">Click any file node to trace its import dependencies (and importers) up to a chosen depth.</p>
              ) : (
                <>
                  <div className="repo-name">{focusRoot.label}</div>
                  <div className="seg" role="group" aria-label="Traversal direction">
                    {(['down', 'up', 'both'] as FocusDirection[]).map(d => (
                      <button key={d} className={`seg-btn ${direction === d ? 'active' : ''}`}
                        aria-pressed={direction === d}
                        onClick={() => setDirection(d)}>
                        {d === 'down' ? 'Depends on' : d === 'up' ? 'Used by' : 'Both'}
                      </button>
                    ))}
                  </div>

                  <div className="control-row range-row">
                    <label htmlFor="impact-depth">Depth {focusDepth >= 10 ? 'All' : focusDepth} / max {maxLevel}</label>
                    <input id="impact-depth" type="range" min={1} max={10} value={focusDepth}
                      disabled={maxLevel === 0}
                      onChange={e => setFocusDepth(+e.target.value)} />
                  </div>

                  {impact && (
                    <div className="impact-grid">
                      <div><b>{impact.files}</b><span>files</span></div>
                      <div><b>{impact.symbols}</b><span>symbols</span></div>
                      <div><b>{impact.deps}</b><span>packages</span></div>
                      <div><b>{impact.tests}</b><span>tests</span></div>
                    </div>
                  )}

                  {impact && (
                    <div className={`risk-badge risk-${riskBucket(impact.maxRisk)}`}
                      title="Highest file risk in the visible subgraph (depth-limited, import edges only)">
                      blast radius risk {Math.round(impact.maxRisk * 100)}%
                    </div>
                  )}
                  <p className="hint">
                    Traces direct import edges only; risk is the highest file risk in this depth-limited subgraph.
                  </p>

                  <div className="chain-list">
                    {chainByLevel.map(([level, nodes]) => (
                      <div key={level} className="chain-level">
                        <div className="chain-level-head">
                          <span>Level {level}</span><b>{nodes.length}</b>
                        </div>
                        <div className="fn-list">
                          {nodes.map(n => (
                            <button key={n.id} onClick={() => n.type === 'file' ? enterFocus(n.id) : setDrawerId(n.id)}>
                              {n.label}<span>{n.type}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <button className="btn ghost" onClick={() => setFocusId(null)}>Full graph</button>
                </>
              )}
            </section>
          )}

          {tab === 'insights' && (
            <>
              <section className="card">
                <h3>Key files</h3>
                <div className="fn-list">
                  {insights?.key_files.length ? insights.key_files.map(f => (
                    <button key={f.id} onClick={() => enterFocus(f.id)}>
                      {f.is_entry ? '▶ ' : ''}{f.label}
                      <span>rank {f.score} · in {f.fan_in}</span>
                    </button>
                  )) : <span className="dim">No data yet</span>}
                </div>
              </section>

              <section className="card">
                <h3>Circular dependencies ({insights?.stats.cycles ?? 0})</h3>
                <div className="chain-list">
                  {insights?.cycles.length ? insights.cycles.map((group, i) => (
                    <div key={i} className="chain-level warn">
                      <div className="chain-level-head"><span>cycle {i + 1}</span><b>{group.length}</b></div>
                      <div className="fn-list">
                        {group.map(f => (
                          <button key={f.id} onClick={() => enterFocus(f.id)}>{f.label}</button>
                        ))}
                      </div>
                    </div>
                  )) : <span className="dim">No cycles detected</span>}
                </div>
              </section>

              <section className="card">
                <h3>Complexity hotspots</h3>
                <div className="fn-list">
                  {insights?.hotspots.length ? insights.hotspots.map(h => (
                    <button key={h.id} onClick={() => enterFocus(h.id)}>
                      {h.label}<span>cx {h.complexity} · in {h.fan_in}</span>
                    </button>
                  )) : <span className="dim">No data yet</span>}
                </div>
              </section>

              <section className="card">
                <h3>Orphan files ({insights?.stats.orphans ?? 0})</h3>
                <div className="fn-list">
                  {insights?.orphans.length ? insights.orphans.map(o => (
                    <button key={o.id} onClick={() => enterFocus(o.id)}>{o.label}</button>
                  )) : <span className="dim">None</span>}
                </div>
              </section>
            </>
          )}
          </div>

          <section className="card">
            <h3>Activity</h3>
            <div className="log" role="log" aria-live="off" aria-label="Activity log">
              {log.length === 0 && <div className="log-line dim">Waiting for events…</div>}
              {log.map((l, i) => (
                <div key={i} className={`log-line lp-${l.phase}`}><span>{l.t}</span>{l.msg}</div>
              ))}
            </div>
          </section>

          {recent.length > 0 && (
            <section className="card">
              <h3>Recent</h3>
              <div className="chips">
                {recent.map(r => (
                  <button key={r} className="chip" onClick={() => { setUrl(r); analyze(r); }}>{r}</button>
                ))}
              </div>
            </section>
          )}
        </aside>

        <main className="stage">
          {status.phase === 'error' && (
            <div className="error-banner">
              <b>Analysis failed.</b> {status.error}
              <button className="btn ghost" onClick={() => analyze(lastUrl.current || url)}>Retry</button>
            </div>
          )}

          {rendered ? (
            <>
              {conn !== 'open' ? (
                <div className="conn-banner" role="status">
                  {conn === 'reconnecting'
                    ? 'Connection lost — reconnecting…'
                    : 'Connecting to backend… first load after idle can take a moment.'}
                </div>
              ) : busy && <div className="streaming-badge">streaming updates…</div>}
              <Suspense fallback={<div className="canvas-message">Loading diagram engine…</div>}>
                <DiagramCanvas
                  code={rendered.code}
                  idMap={rendered.idMap}
                  fitKey={`${meta?.repo ?? ''}|${focusId ?? ''}|${focusDepth}|${direction}|${effectiveOpts.direction}|${effectiveOpts.symbolFilter}|${effectiveOpts.showExternals}|${effectiveOpts.groupFolders}`}
                  theme={opts.theme}
                  fontSize={opts.fontSize}
                  nodeSpacing={opts.nodeSpacing}
                  rankSpacing={opts.rankSpacing}
                  immersive={immersive}
                  onToggleImmersive={() => setImmersive(v => !v)}
                  onNodeClick={handleNodeClick}
                  onToast={toast}
                />
              </Suspense>

              {focusId && focusRoot && (
                <div className="focus-bar" onPointerDown={e => e.stopPropagation()}>
                  <div className="focus-root">
                    <span className="focus-kicker">
                      {direction === 'down' ? 'depends on' : direction === 'up' ? 'used by' : 'both directions'}
                    </span>
                    <b>{focusRoot.label}</b>
                  </div>
                  <div className="seg small" role="group" aria-label="Traversal direction">
                    {(['down', 'up', 'both'] as FocusDirection[]).map(d => (
                      <button key={d} className={`seg-btn ${direction === d ? 'active' : ''}`}
                        aria-pressed={direction === d}
                        aria-label={d === 'down' ? 'Depends on' : d === 'up' ? 'Used by' : 'Both directions'}
                        onClick={() => setDirection(d)}>
                        {d === 'down' ? '↓' : d === 'up' ? '↑' : '↕'}
                      </button>
                    ))}
                  </div>
                  <div className="focus-depth">
                    <label htmlFor="focus-depth">Depth</label>
                    <input id="focus-depth" type="range" min={1} max={10} value={focusDepth}
                      disabled={maxLevel === 0}
                      onChange={e => setFocusDepth(+e.target.value)} />
                    <b>{focusDepth >= 10 ? 'All' : focusDepth}</b>
                  </div>
                  {impact && (
                    <div className="focus-stats">
                      <span>{impact.files} files</span>
                      <span>{impact.deps} deps</span>
                      <span>{impact.tests} tests</span>
                    </div>
                  )}
                  <button className="btn ghost" onClick={() => setFocusId(null)}>Full graph</button>
                </div>
              )}
            </>
          ) : (
            <div className="empty-hero">
              {busy ? (
                <div className="loader">
                  <div className="loader-ring" />
                  <h2>{status.phase === 'cloning' ? 'Preparing repository' : 'Parsing with C++ engine'}</h2>
                  <p>{status.message}</p>
                </div>
              ) : hidden && graph?.nodes.length ? (
                <>
                  <h1>Graph hidden.</h1>
                  <p className="hero-sub">
                    The analysis is still loaded. Show it again, or start a new one from the bar above.
                  </p>
                  <div className="samples">
                    <button className="sample-chip" onClick={() => setHidden(false)}>Show graph</button>
                  </div>
                </>
              ) : (
                <>
                  {conn !== 'open' && (
                    <div className="conn-banner" role="status">
                      {conn === 'reconnecting'
                        ? 'Connection lost — reconnecting…'
                        : 'Waking the backend… first load after idle can take a moment.'}
                    </div>
                  )}
                  <h1>Understand any codebase.</h1>
                  <p className="hero-sub">
                    Analyze a GitHub repository or local folder. CodeSight extracts symbols,
                    maps dependencies, ranks key files, detects cycles, and traces the blast
                    radius of any file you click.
                  </p>
                  <div className="samples">
                    {SAMPLES.map(s => (
                      <button key={s} className="sample-chip" onClick={() => { setUrl(s); analyze(s); }}>{s}</button>
                    ))}
                  </div>
                  <div className="cli-hint">
                    <span>or watch a local folder live</span>
                    <code>./build/codesight ./your-project</code>
                  </div>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {drawerNode && (
        <div className="drawer" ref={drawerRef} role="dialog" aria-label={`${drawerNode.type}: ${drawerNode.label}`}
          tabIndex={-1} onKeyDown={onDrawerKeyDown}>
          <div className="drawer-head">
            <span className={`type-badge tb-${drawerNode.type}`}>{drawerNode.type}</span>
            <b>{drawerNode.label}</b>
            <button className="tool-btn" onClick={() => setDrawerId(null)} aria-label="Close details">✕</button>
          </div>
          <div className="drawer-body">
            {drawerNode.type === 'file' ? (
              <>
                <div className="kv"><span>path</span><code>{drawerNode.sub}/{drawerNode.label}</code></div>
                <div className="kv"><span>lines</span><code>{drawerNode.loc ?? 0}</code></div>
                <div className="kv"><span>fan in / out</span><code>{drawerNode.fan_in ?? 0} / {drawerNode.fan_out ?? 0}</code></div>
                <div className="kv"><span>complexity</span><code>{drawerNode.complexity ?? 0}</code></div>
                <div className="kv"><span>pagerank</span><code>{drawerNode.pagerank ?? 0}</code></div>
                <div className={`risk-badge risk-${riskBucket(drawerNode.risk)}`}>
                  risk {Math.round((drawerNode.risk || 0) * 100)}%
                </div>
                <button className="btn primary trace-btn" onClick={() => enterFocus(drawerNode.id)}>
                  Trace impact
                </button>
                {drawerChildren.length > 0 && (
                  <>
                    <h4>Symbols ({drawerChildren.length})</h4>
                    <div className="fn-list">
                      {drawerChildren.slice(0, 60).map(s => (
                        <button key={s.id} onClick={() => setDrawerId(s.id)}>
                          {s.exported ? '' : '· '}{s.label}
                          <span>{s.type} :{s.line}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                {drawerNode.line != null && (
                  <div className="kv"><span>lines</span><code>{drawerNode.line}–{drawerNode.end_line}</code></div>
                )}
                {drawerNode.complexity != null && (
                  <div className="kv"><span>complexity</span><code>{drawerNode.complexity}</code></div>
                )}
                {drawerNode.exported != null && (
                  <div className="kv"><span>exported</span><code>{drawerNode.exported ? 'yes' : 'no'}</code></div>
                )}
                {drawerNode.file && (
                  <button className="btn ghost trace-btn" onClick={() => enterFocus(drawerNode.file!)}>
                    Trace parent file
                  </button>
                )}
              </>
            )}

            <h4>Connections ({drawerEdges.length})</h4>
            <div className="fn-list">
              {drawerEdges.slice(0, 40).map((e, i) => {
                const otherId = e.from === drawerNode.id ? e.to : e.from;
                const other = graph?.nodes.find(n => n.id === otherId);
                return (
                  <button key={i} onClick={() => other && setDrawerId(other.id)}>
                    <em>{e.type}</em>{other?.label || otherId}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map(t => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.msg}
            {t.action && (
              <button className="toast-action" onClick={() => {
                t.action!(); setToasts(cur => cur.filter(x => x.id !== t.id));
              }}>{t.actionLabel}</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
