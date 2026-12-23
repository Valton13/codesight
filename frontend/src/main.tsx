import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary
      label="App"
      fallback={
        <div role="alert" style={{ padding: 24, color: '#e6edf7', fontFamily: 'monospace' }}>
          <h2>CodeSight crashed.</h2>
          <p>Reload the page to try again.</p>
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      }
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
