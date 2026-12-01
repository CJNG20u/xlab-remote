import { DEFAULT_BACKEND_URL } from '../config';
import type { AppSettings, TerminalSnippet } from '../types';

const SETTINGS_KEY = 'xlab_remote_settings_v1';
const SNIPPETS_KEY = 'xlab_remote_snippets_v1';
const TERMINAL_SESSION_KEY = 'xlab_remote_terminal_session_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  backendUrl: DEFAULT_BACKEND_URL,
  hapticsEnabled: true,
  cursorSpeed: 1.3,
  scrollSpeed: 1.0,
  naturalScrolling: true,
  airMouseSensitivity: 1.2,
  terminalFontSize: 13,
  keyboardMode: 'dev',
  keyboardHeight: 330,
  showKeyPreview: true,
  showSnippets: true,
};

export const DEFAULT_SNIPPETS: TerminalSnippet[] = [
  { id: 'sys-status', label: 'Plasma status', command: 'systemctl --user status plasma-bigscreen' },
  { id: 'disk-free', label: 'Disk space', command: 'df -h' },
  { id: 'top-procs', label: 'System monitor', command: 'htop' },
  { id: 'journal-err', label: 'Recent logs', command: 'journalctl -n 50 --no-pager' },
];

export function safeGetItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = safeGetItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      backendUrl: typeof parsed.backendUrl === 'string' ? parsed.backendUrl : DEFAULT_SETTINGS.backendUrl,
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean'
          ? parsed.hapticsEnabled
          : DEFAULT_SETTINGS.hapticsEnabled,
      cursorSpeed:
        typeof parsed.cursorSpeed === 'number' && Number.isFinite(parsed.cursorSpeed)
          ? Math.min(3, Math.max(0.3, parsed.cursorSpeed))
          : DEFAULT_SETTINGS.cursorSpeed,
      scrollSpeed:
        typeof parsed.scrollSpeed === 'number' && Number.isFinite(parsed.scrollSpeed)
          ? Math.min(3, Math.max(0.3, parsed.scrollSpeed))
          : DEFAULT_SETTINGS.scrollSpeed,
      naturalScrolling:
        typeof parsed.naturalScrolling === 'boolean'
          ? parsed.naturalScrolling
          : DEFAULT_SETTINGS.naturalScrolling,
      airMouseSensitivity:
        typeof parsed.airMouseSensitivity === 'number' && Number.isFinite(parsed.airMouseSensitivity)
          ? Math.min(3.5, Math.max(0.3, parsed.airMouseSensitivity))
          : DEFAULT_SETTINGS.airMouseSensitivity,
      terminalFontSize:
        typeof parsed.terminalFontSize === 'number' && Number.isFinite(parsed.terminalFontSize)
          ? Math.min(24, Math.max(9, Math.round(parsed.terminalFontSize)))
          : DEFAULT_SETTINGS.terminalFontSize,
      keyboardMode:
        parsed.keyboardMode === 'dev' || parsed.keyboardMode === 'native' || parsed.keyboardMode === 'hidden'
          ? parsed.keyboardMode
          : DEFAULT_SETTINGS.keyboardMode,
      keyboardHeight:
        typeof parsed.keyboardHeight === 'number' && Number.isFinite(parsed.keyboardHeight)
          ? Math.min(400, Math.max(200, Math.round(parsed.keyboardHeight)))
          : DEFAULT_SETTINGS.keyboardHeight,
      showKeyPreview:
        typeof parsed.showKeyPreview === 'boolean' ? parsed.showKeyPreview : DEFAULT_SETTINGS.showKeyPreview,
      showSnippets:
        typeof parsed.showSnippets === 'boolean' ? parsed.showSnippets : DEFAULT_SETTINGS.showSnippets,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    safeSetItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore serialization/storage errors
  }
}

export function loadSnippets(): TerminalSnippet[] {
  try {
    const raw = safeGetItem(SNIPPETS_KEY);
    if (!raw) return DEFAULT_SNIPPETS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SNIPPETS;
    return parsed.filter(
      (item): item is TerminalSnippet =>
        item &&
        typeof item.id === 'string' &&
        typeof item.label === 'string' &&
        typeof item.command === 'string',
    );
  } catch {
    return DEFAULT_SNIPPETS;
  }
}

export function saveSnippets(snippets: TerminalSnippet[]): void {
  try {
    safeSetItem(SNIPPETS_KEY, JSON.stringify(snippets));
  } catch {
    // Ignore storage errors
  }
}

function terminalSessionKey(deviceId?: string): string {
  return deviceId ? `${TERMINAL_SESSION_KEY}:${deviceId}` : TERMINAL_SESSION_KEY;
}

export function loadTerminalSession(deviceId?: string): string {
  const saved = safeGetItem(terminalSessionKey(deviceId));
  return saved && saved.trim() ? saved.trim() : 'main';
}

export function saveTerminalSession(sessionId: string, deviceId?: string): void {
  safeSetItem(terminalSessionKey(deviceId), sessionId || 'main');
}
