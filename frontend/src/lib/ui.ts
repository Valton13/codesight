export interface Toast {
  id: number;
  msg: string;
  kind: 'success' | 'error' | 'info';
  action?: () => void;
  actionLabel?: string;
}

export type ToastKind = Toast['kind'];
export type ToastFn = (
  msg: string,
  kind?: ToastKind,
  action?: () => void,
  actionLabel?: string,
) => void;

export interface LogLine { t: string; msg: string; phase: string }

export type Tab = 'overview' | 'view' | 'impact' | 'insights';
export const TABS: Tab[] = ['overview', 'view', 'impact', 'insights'];

export interface ImpactSummary {
  files: number;
  tests: number;
  deps: number;
  routes: number;
  symbols: number;
  maxRisk: number;
}
