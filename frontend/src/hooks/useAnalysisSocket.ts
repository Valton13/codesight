import { useEffect, useRef, useState } from 'react';
import { WS_URL } from '../lib/config';
import type { AnalysisStatus, GraphState, Overview } from '../lib/graph';
import type { LogLine, ToastFn } from '../lib/ui';

export type ConnState = 'connecting' | 'open' | 'reconnecting';

export const IDLE_STATUS: AnalysisStatus = {
  phase: 'idle', message: 'Paste a GitHub URL or analyze a local folder.',
  repo: null, scanned: 0, error: null,
};

interface Options {
  toast: ToastFn;
  /** Called when a new analysis starts (cloning) — used to reset view focus. */
  onCloning: (repo: string | null) => void;
}

/**
 * Single WebSocket to the backend: receives graph/overview/status frames and
 * reconnects with capped exponential backoff when the connection drops.
 */
export function useAnalysisSocket({ toast, onCloning }: Options) {
  const [graph, setGraph] = useState<GraphState | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [status, setStatus] = useState<AnalysisStatus>(IDLE_STATUS);
  const [conn, setConn] = useState<ConnState>('connecting');
  const [synced, setSynced] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);

  const prevPhase = useRef<AnalysisStatus['phase']>('idle');
  const onCloningRef = useRef(onCloning);

  useEffect(() => {
    onCloningRef.current = onCloning;
  }, [onCloning]);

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
              onCloningRef.current(msg.repo ?? null);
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

  return {
    graph, overview, overviewError, status, setStatus, conn, synced, log,
    setOverview, setOverviewError,
  };
}
