// Backend endpoint resolution.
//
// Default: same origin. In `vite` dev/preview the dev server proxies `/ws`,
// `/analyze/*`, `/graph`, `/status`, `/overview`, `/health` and `/api` to the
// local backend (see vite.config.ts). Override with VITE_API_URL / VITE_WS_URL
// when the frontend is hosted separately from the API, e.g. Vercel + Render.

const trimSlash = (value: string) => value.replace(/\/+$/, '');

const envApi = (import.meta.env.VITE_API_URL ?? '').trim();
const envWs = (import.meta.env.VITE_WS_URL ?? '').trim();

export const API_BASE = envApi ? trimSlash(envApi) : '';

function resolveWsUrl(): string {
  if (envWs) return envWs;
  if (envApi) return `${trimSlash(envApi).replace(/^http/i, 'ws')}/ws`;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export const WS_URL = resolveWsUrl();
