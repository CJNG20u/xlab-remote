/**
 * Single configuration constant for the backend server URL.
 * Leave as empty string ('') to use relative same-origin URLs
 * (ideal behind a Caddy reverse proxy).
 * Can be overridden at runtime via the Settings sheet (persisted in localStorage).
 */
export const DEFAULT_BACKEND_URL = '';

export const DEVICE_REGISTRY_URL = '/api/devices';
export const GATEWAY_WAKE_URL = '/api/wake';
export const WAKE_DEVICE_HEADER = 'X-XLAB-Wake-Device';

export function getDeviceBase(deviceId: string | undefined, backendUrl: string): string {
  return deviceId ? `/d/${encodeURIComponent(deviceId)}` : backendUrl;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

export function getApiUrl(path: string, backendUrl: string): string {
  const base = normalizeBaseUrl(backendUrl || DEFAULT_BACKEND_URL);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!base) {
    return normalizedPath;
  }
  return `${base}${normalizedPath}`;
}

export function getWsUrl(path: string, backendUrl: string): string {
  const base = normalizeBaseUrl(backendUrl || DEFAULT_BACKEND_URL);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  if (!base) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${normalizedPath}`;
  }

  try {
    const parsed = new URL(base, window.location.origin);
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${wsProtocol}//${parsed.host}${basePath}${normalizedPath}`;
  } catch {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${normalizedPath}`;
  }
}
