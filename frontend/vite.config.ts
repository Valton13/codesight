import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// Routes served by the FastAPI backend. Proxying them keeps the frontend
// same-origin during `npm run dev` / `npm run preview` (no CORS, ws works as-is).
const BACKEND_ROUTES = ['/health', '/api', '/graph', '/status', '/overview', '/analyze', '/ws']

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = (env.VITE_DEV_BACKEND || 'http://127.0.0.1:8000').replace(/\/+$/, '')
  const proxy = Object.fromEntries(
    BACKEND_ROUTES.map(route => [
      route,
      route === '/ws'
        ? { target: target.replace(/^http/i, 'ws'), ws: true }
        : { target, changeOrigin: true },
    ]),
  )

  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  }
})
