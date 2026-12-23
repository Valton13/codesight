import type { KeyboardEvent, RefObject } from 'react';
import { riskBucket, type GraphEdge, type GraphNode } from '../lib/graph';

interface Props {
  drawerRef: RefObject<HTMLDivElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  node: GraphNode;
  edges: GraphEdge[];
  symbols: GraphNode[];
  allNodes: GraphNode[] | undefined;
  onClose: () => void;
  onSelectNode: (id: string) => void;
  onTrace: (id: string) => void;
}

export default function NodeDrawer({
  drawerRef, onKeyDown, node, edges, symbols, allNodes, onClose, onSelectNode, onTrace,
}: Props) {
  return (
    <div className="drawer" ref={drawerRef} role="dialog" aria-label={`${node.type}: ${node.label}`}
      tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="drawer-head">
        <span className={`type-badge tb-${node.type}`}>{node.type}</span>
        <b>{node.label}</b>
        <button className="tool-btn" onClick={onClose} aria-label="Close details">✕</button>
      </div>
      <div className="drawer-body">
        {node.type === 'file' ? (
          <>
            <div className="kv"><span>path</span><code>{node.sub}/{node.label}</code></div>
            <div className="kv"><span>lines</span><code>{node.loc ?? 0}</code></div>
            <div className="kv"><span>fan in / out</span><code>{node.fan_in ?? 0} / {node.fan_out ?? 0}</code></div>
            <div className="kv"><span>complexity</span><code>{node.complexity ?? 0}</code></div>
            <div className="kv"><span>pagerank</span><code>{node.pagerank ?? 0}</code></div>
            <div className={`risk-badge risk-${riskBucket(node.risk)}`}>
              risk {Math.round((node.risk || 0) * 100)}%
            </div>
            <button className="btn primary trace-btn" onClick={() => onTrace(node.id)}>
              Trace impact
            </button>
            {symbols.length > 0 && (
              <>
                <h4>Symbols ({symbols.length})</h4>
                <div className="fn-list">
                  {symbols.slice(0, 60).map(s => (
                    <button key={s.id} onClick={() => onSelectNode(s.id)}>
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
            {node.line != null && (
              <div className="kv"><span>lines</span><code>{node.line}–{node.end_line}</code></div>
            )}
            {node.complexity != null && (
              <div className="kv"><span>complexity</span><code>{node.complexity}</code></div>
            )}
            {node.exported != null && (
              <div className="kv"><span>exported</span><code>{node.exported ? 'yes' : 'no'}</code></div>
            )}
            {node.file && (
              <button className="btn ghost trace-btn" onClick={() => onTrace(node.file!)}>
                Trace parent file
              </button>
            )}
          </>
        )}

        <h4>Connections ({edges.length})</h4>
        <div className="fn-list">
          {edges.slice(0, 40).map((e, i) => {
            const otherId = e.from === node.id ? e.to : e.from;
            const other = allNodes?.find(n => n.id === otherId);
            return (
              <button key={i} onClick={() => other && onSelectNode(other.id)}>
                <em>{e.type}</em>{other?.label || otherId}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
