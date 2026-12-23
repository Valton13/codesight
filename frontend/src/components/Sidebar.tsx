import {
  riskBucket,
  type AnalysisStatus, type FocusDirection, type GraphMeta, type GraphNode,
  type GraphState, type Insights, type Overview, type Palette, type ViewOptions,
} from '../lib/graph';
import type { ImpactSummary, LogLine, Tab } from '../lib/ui';
import { TABS } from '../lib/ui';

interface Props {
  open: boolean;
  meta: GraphMeta | undefined;
  status: AnalysisStatus;
  busy: boolean;
  tab: Tab;
  onTab: (tab: Tab) => void;
  overview: Overview | null;
  overviewError: string | null;
  samples: string[];
  onAnalyzeSample: (repo: string) => void;
  onFocusPath: (path: string) => void;
  localPath: string;
  onLocalPath: (value: string) => void;
  onScanLocal: () => void;
  focusRoot: GraphNode | null;
  direction: FocusDirection;
  onDirection: (direction: FocusDirection) => void;
  focusDepth: number;
  onFocusDepth: (depth: number) => void;
  maxLevel: number;
  impact: ImpactSummary | null;
  chainByLevel: Array<[number, GraphNode[]]>;
  onEnterFocus: (id: string) => void;
  onOpenDrawer: (id: string) => void;
  onExitFocus: () => void;
  insights: Insights | undefined;
  log: LogLine[];
  recent: string[];
  opts: ViewOptions;
  effectiveOpts: ViewOptions;
  onSetOpt: <K extends keyof ViewOptions>(key: K, value: ViewOptions[K]) => void;
  onResetOpts: () => void;
  tooBig: boolean;
  displayGraph: GraphState | null;
  renderedVisible: number | null;
  canHide: boolean;
  onHideGraph: () => void;
  theme: Palette;
}

export default function Sidebar(props: Props) {
  const {
    open, meta, status, busy, tab, onTab, overview, overviewError, samples, onAnalyzeSample,
    onFocusPath, localPath, onLocalPath, onScanLocal, focusRoot, direction, onDirection,
    focusDepth, onFocusDepth, maxLevel, impact, chainByLevel, onEnterFocus, onOpenDrawer,
    onExitFocus, insights, log, recent, opts, effectiveOpts, onSetOpt, onResetOpts,
    tooBig, displayGraph, renderedVisible, canHide, onHideGraph, theme,
  } = props;

  return (
    <aside id="sidebar" className={`sidebar ${open ? 'open' : ''}`} aria-label="Analysis panels">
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
        {TABS.map(t => (
          <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t}
            aria-controls={`panel-${t}`} className={`tab ${tab === t ? 'active' : ''}`}
            onClick={() => onTab(t)}>
            {t}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && (
          <>
            <section className="card">
              <h3>Local folder</h3>
              <form className="inline-form" onSubmit={e => { e.preventDefault(); onScanLocal(); }}>
                <input id="local-path" className="text-input" aria-label="Local folder path"
                  placeholder="/path/to/project"
                  value={localPath} onChange={e => onLocalPath(e.target.value)} spellCheck={false} />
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
                      <button key={p} onClick={() => onFocusPath(p)}>{p}<span>open</span></button>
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
                      {samples.map(s => (
                        <button key={s} className="chip" onClick={() => onAnalyzeSample(s)}>{s}</button>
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
                onChange={e => onSetOpt('symbolFilter', e.target.value as ViewOptions['symbolFilter'])}>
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
            {displayGraph && renderedVisible != null && (
              <p className="hint">Showing {renderedVisible} of {displayGraph.nodes.length} nodes.</p>
            )}

            <div className="control-row">
              <label htmlFor="opt-color">Color by</label>
              <select id="opt-color" value={opts.colorMode}
                onChange={e => onSetOpt('colorMode', e.target.value as ViewOptions['colorMode'])}>
                <option value="type">Node type</option>
                <option value="risk">Risk heatmap</option>
              </select>
            </div>

            <label className="control-row switch-row">
              <span>External deps</span>
              <input type="checkbox" checked={opts.showExternals}
                onChange={e => onSetOpt('showExternals', e.target.checked)} />
              <i className="switch" />
            </label>

            <label className="control-row switch-row">
              <span>Folder groups</span>
              <input type="checkbox" checked={opts.groupFolders}
                onChange={e => onSetOpt('groupFolders', e.target.checked)} />
              <i className="switch" />
            </label>

            <label className="control-row switch-row">
              <span>Edge labels</span>
              <input type="checkbox" checked={opts.edgeLabels}
                onChange={e => onSetOpt('edgeLabels', e.target.checked)} />
              <i className="switch" />
            </label>

            <div className="control-row">
              <label htmlFor="opt-layout">Layout</label>
              <select id="opt-layout" value={opts.direction}
                onChange={e => onSetOpt('direction', e.target.value as 'TD' | 'LR')}>
                <option value="TD">Top → down</option>
                <option value="LR">Left → right</option>
              </select>
            </div>

            <div className="control-row">
              <label htmlFor="opt-palette">Palette</label>
              <select id="opt-palette" value={opts.theme}
                onChange={e => onSetOpt('theme', e.target.value as ViewOptions['theme'])}>
                <option value="ink">Deep ink</option>
                <option value="ember">Ember</option>
                <option value="forest">Forest</option>
              </select>
            </div>

            <div className="control-row range-row">
              <label htmlFor="opt-font">Font {opts.fontSize}px</label>
              <input id="opt-font" type="range" min={10} max={22} value={opts.fontSize}
                onChange={e => onSetOpt('fontSize', +e.target.value)} />
            </div>
            <div className="control-row range-row">
              <label htmlFor="opt-node-gap">Node gap {opts.nodeSpacing}</label>
              <input id="opt-node-gap" type="range" min={10} max={90} value={opts.nodeSpacing}
                onChange={e => onSetOpt('nodeSpacing', +e.target.value)} />
            </div>
            <div className="control-row range-row">
              <label htmlFor="opt-rank-gap">Rank gap {opts.rankSpacing}</label>
              <input id="opt-rank-gap" type="range" min={20} max={140} value={opts.rankSpacing}
                onChange={e => onSetOpt('rankSpacing', +e.target.value)} />
            </div>

            <div className="btn-row">
              <button className="btn ghost" onClick={onResetOpts}>Reset</button>
              <button className="btn ghost danger" onClick={onHideGraph} disabled={!canHide}
                title="Hide the graph in this tab (the server keeps the session)">Hide</button>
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
                      onClick={() => onDirection(d)}>
                      {d === 'down' ? 'Depends on' : d === 'up' ? 'Used by' : 'Both'}
                    </button>
                  ))}
                </div>

                <div className="control-row range-row">
                  <label htmlFor="impact-depth">Depth {focusDepth >= 10 ? 'All' : focusDepth} / max {maxLevel}</label>
                  <input id="impact-depth" type="range" min={1} max={10} value={focusDepth}
                    disabled={maxLevel === 0}
                    onChange={e => onFocusDepth(+e.target.value)} />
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
                          <button key={n.id} onClick={() => n.type === 'file' ? onEnterFocus(n.id) : onOpenDrawer(n.id)}>
                            {n.label}<span>{n.type}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <button className="btn ghost" onClick={onExitFocus}>Full graph</button>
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
                  <button key={f.id} onClick={() => onEnterFocus(f.id)}>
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
                        <button key={f.id} onClick={() => onEnterFocus(f.id)}>{f.label}</button>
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
                  <button key={h.id} onClick={() => onEnterFocus(h.id)}>
                    {h.label}<span>cx {h.complexity} · in {h.fan_in}</span>
                  </button>
                )) : <span className="dim">No data yet</span>}
              </div>
            </section>

            <section className="card">
              <h3>Orphan files ({insights?.stats.orphans ?? 0})</h3>
              <div className="fn-list">
                {insights?.orphans.length ? insights.orphans.map(o => (
                  <button key={o.id} onClick={() => onEnterFocus(o.id)}>{o.label}</button>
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
              <button key={r} className="chip" onClick={() => onAnalyzeSample(r)}>{r}</button>
            ))}
          </div>
        </section>
      )}
    </aside>
  );
}
