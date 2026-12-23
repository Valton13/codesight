import type { RefObject } from 'react';
import type { AnalysisStatus } from '../lib/graph';
import type { ConnState } from '../hooks/useAnalysisSocket';

interface Props {
  url: string;
  onUrlChange: (value: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onAnalyze: () => void;
  busy: boolean;
  sideOpen: boolean;
  onToggleSide: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  conn: ConnState;
  status: AnalysisStatus;
}

export default function Topbar({
  url, onUrlChange, inputRef, onAnalyze, busy, sideOpen, onToggleSide,
  collapsed, onToggleCollapsed, conn, status,
}: Props) {
  return (
    <header className="topbar">
      <button className="hamburger" onClick={onToggleSide}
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

      <form className="url-form" onSubmit={e => { e.preventDefault(); onAnalyze(); }}>
        <input
          ref={inputRef}
          className="url-input"
          aria-label="GitHub repository URL or owner/repo"
          placeholder="https://github.com/owner/repo  —  press / to focus"
          value={url}
          onChange={e => onUrlChange(e.target.value)}
          spellCheck={false}
        />
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Analyzing…' : 'Analyze'}
        </button>
      </form>

      <button className="icon-btn collapse-btn" onClick={onToggleCollapsed}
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
  );
}
