import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ErrorBoundary from './components/ErrorBoundary';
import NodeDrawer from './components/NodeDrawer';
import Sidebar from './components/Sidebar';
import Toasts from './components/Toasts';
import Topbar from './components/Topbar';
import { useAnalysisSocket } from './hooks/useAnalysisSocket';
import { useToasts } from './hooks/useToasts';
import { API_BASE } from './lib/config';
import {
  buildFocusGraph, buildMermaid, CALLABLE_KINDS, DEFAULT_OPTIONS, getLevels, THEMES, TYPE_KINDS,
  type FocusDirection, type GraphNode, type ViewOptions,
} from './lib/graph';
import { TABS, type ImpactSummary, type Tab } from './lib/ui';

// Mermaid is heavy; keep it out of the initial landing-page bundle and load the
// canvas only once a graph actually exists.
const DiagramCanvas = lazy(() => import('./components/DiagramCanvas'));

const SAMPLES = ['Valton13/codesight', 'fastapi/fastapi', 'pallets/flask', 'expressjs/express'];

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
  const { toasts, toast, dismiss } = useToasts();

  const [hidden, setHidden] = useState(false);
  const [opts, setOpts] = useState<ViewOptions>(DEFAULT_OPTIONS);

  const [url, setUrl] = useState(() =>
    INITIAL_URL.repo && !INITIAL_URL.repo.startsWith('/') && !INITIAL_URL.repo.startsWith('~')
      ? INITIAL_URL.repo : '');
  const [localPath, setLocalPath] = useState('');
  const [tab, setTab] = useState<Tab>(INITIAL_URL.tab);

  const [drawerId, setDrawerId] = useState<string | null>(INITIAL_URL.drawer);
  const [sideOpen, setSideOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [immersive, setImmersive] = useState(false);

  const [focusIdState, setFocusId] = useState<string | null>(INITIAL_URL.focus);
  const [focusDepth, setFocusDepth] = useState(3);
  const [direction, setDirection] = useState<FocusDirection>('down');

  const [recent, setRecent] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('cs-recent') || '[]'); } catch { return []; }
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const lastUrl = useRef('');
  const autoRan = useRef(false);
  const restoring = useRef(false);

  // Clearing focus/drawer when a *new* analysis starts, except when the cloning
  // is the auto-run of a shared link whose focus we want to keep.
  const onCloning = useCallback((repo: string | null) => {
    const keepRestored = restoring.current && repo === INITIAL_URL.repo;
    restoring.current = false;
    if (!keepRestored) {
      setFocusId(null);
      setDrawerId(null);
    }
  }, []);

  const {
    graph, overview, overviewError, status, setStatus, conn, synced, log,
  } = useAnalysisSocket({ toast, onCloning });

  // Ignore a stale focus id if the node disappears from the graph.
  const focusId = useMemo(
    () => (focusIdState && graph?.nodes.some(n => n.id === focusIdState) ? focusIdState : null),
    [focusIdState, graph],
  );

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
  }, [toast, setStatus]);

  const analyze = useCallback((target: string) => {
    const value = target.trim();
    if (!value) { toast('Enter a GitHub URL first', 'error'); inputRef.current?.focus(); return; }
    lastUrl.current = value;
    post('/analyze/github', { url: value }, value);
  }, [post, toast]);

  const scanLocal = useCallback((path: string) => {
    const value = path.trim();
    if (!value) { toast('Enter a local folder path first', 'error'); return; }
    post('/analyze/local', { path: value }, value);
  }, [post, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (focusId) setFocusId(null);
        else if (drawerId) setDrawerId(null);
        else if (immersive) setImmersive(false);
      }
      const target = e.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        inputRef.current?.focus();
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

  const effectiveOpts = useMemo(() => ({
    ...opts,
    symbolFilter: tooBig && opts.symbolFilter === 'all' ? 'types' as const : opts.symbolFilter,
  }), [opts, tooBig]);

  const rendered = useMemo(() => {
    if (!displayGraph?.nodes.length) return null;
    return buildMermaid(displayGraph, effectiveOpts,
      focusId && levels ? { rootId: focusId, levels } : null);
  }, [displayGraph, effectiveOpts, focusId, levels]);

  const impact = useMemo<ImpactSummary | null>(() => {
    if (!focusGraph) return null;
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
  }, [focusGraph]);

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

  const setOpt = <K extends keyof ViewOptions>(key: K, value: ViewOptions[K]) =>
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
      className={`app-shell ${collapsed ? 'collapsed' : ''} ${immersive ? 'immersive' : ''} ${drawerNode ? 'has-drawer' : ''} theme-${opts.theme}`}
      style={{ ['--accent' as any]: theme.file[1], ['--accent-2' as any]: theme.line }}
    >
      <div className="bg-grid" aria-hidden />
      <div className="bg-glow glow-a" aria-hidden />
      <div className="bg-glow glow-b" aria-hidden />

      <Topbar
        url={url}
        onUrlChange={setUrl}
        inputRef={inputRef}
        onAnalyze={() => analyze(url)}
        busy={busy}
        sideOpen={sideOpen}
        onToggleSide={() => setSideOpen(o => !o)}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed(v => !v)}
        conn={conn}
        status={status}
      />

      {collapsed && !immersive && (
        <button className="side-reopen" onClick={() => setCollapsed(false)}>Panels ›</button>
      )}
      {immersive && (
        <button className="immersive-exit" onClick={() => setImmersive(false)}>Exit wide view</button>
      )}

      <div className="layout">
        {sideOpen && <div className="side-overlay" onClick={() => setSideOpen(false)} aria-hidden />}

        <Sidebar
          open={sideOpen}
          meta={meta}
          status={status}
          busy={busy}
          tab={tab}
          onTab={setTab}
          overview={overview}
          overviewError={overviewError}
          samples={SAMPLES}
          onAnalyzeSample={s => { setUrl(s); analyze(s); }}
          onFocusPath={focusByPath}
          localPath={localPath}
          onLocalPath={setLocalPath}
          onScanLocal={() => scanLocal(localPath)}
          focusRoot={focusRoot}
          direction={direction}
          onDirection={setDirection}
          focusDepth={focusDepth}
          onFocusDepth={setFocusDepth}
          maxLevel={maxLevel}
          impact={impact}
          chainByLevel={chainByLevel}
          onEnterFocus={enterFocus}
          onOpenDrawer={setDrawerId}
          onExitFocus={() => setFocusId(null)}
          insights={insights}
          log={log}
          recent={recent}
          opts={opts}
          effectiveOpts={effectiveOpts}
          onSetOpt={setOpt}
          onResetOpts={() => setOpts(DEFAULT_OPTIONS)}
          tooBig={tooBig}
          displayGraph={displayGraph}
          renderedVisible={rendered?.visible ?? null}
          canHide={!!graph && !hidden}
          onHideGraph={hideGraph}
          theme={theme}
        />

        <main className="stage">
          {status.phase === 'error' && (
            <div className="error-banner" role="alert">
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
              <ErrorBoundary label="Diagram">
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
              </ErrorBoundary>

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
        <NodeDrawer
          drawerRef={drawerRef}
          onKeyDown={onDrawerKeyDown}
          node={drawerNode}
          edges={drawerEdges}
          symbols={drawerChildren}
          allNodes={graph?.nodes}
          onClose={() => setDrawerId(null)}
          onSelectNode={setDrawerId}
          onTrace={enterFocus}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
