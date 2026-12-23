import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  label?: string;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

/** Catches render errors in one part of the UI instead of blanking the page. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.label ?? 'ErrorBoundary'}]`, error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return this.props.fallback ?? (
      <div className="canvas-message error" role="alert">
        <div>
          <p>Something went wrong while rendering this view.</p>
          <button className="btn ghost" onClick={() => this.setState({ hasError: false })}>Try again</button>
        </div>
      </div>
    );
  }
}
