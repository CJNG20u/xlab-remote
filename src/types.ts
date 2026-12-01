export type TabId = 'remote' | 'input' | 'store' | 'files' | 'terminal';

export type ConnectionState = 'connected' | 'reconnecting' | 'offline';

export interface NowPlaying {
  title?: string;
  artist?: string;
}

export interface ServerStatus {
  hostname?: string;
  volume?: number;
  muted?: boolean;
  nowPlaying?: NowPlaying | null;
}

export type RemoteKeyName =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'enter'
  | 'back'
  | 'home'
  | 'menu'
  | 'esc'
  | 'tab'
  | 'backspace';

export type ControlOutgoingMessage =
  | { type: 'key'; key: RemoteKeyName }
  | { type: 'combo'; keys: string[] }
  | { type: 'text'; text: string }
  | { type: 'mouse_move'; dx: number; dy: number }
  | { type: 'click'; button: 'left' | 'right' | 'middle'; count: 1 | 2 }
  | { type: 'mouse_button'; button: 'left' | 'right' | 'middle'; action: 'down' | 'up' }
  | { type: 'scroll'; dx: number; dy: number }
  | { type: 'zoom'; direction: 'in' | 'out' }
  | { type: 'media'; action: 'playpause' | 'next' | 'previous' }
  | { type: 'volume'; action: 'up' | 'down' | 'mute' }
  | { type: 'window'; action: 'close' | 'minimize' | 'maximize' | 'fullscreen' }
  | { type: 'power'; action: 'screen_off' | 'sleep' | 'restart' | 'shutdown' };

export interface FileEntry {
  name: string;
  type: 'dir' | 'file';
  size?: number;
  mtime?: string | number;
}

export interface FileListResponse {
  path: string;
  entries: FileEntry[];
}

export interface AppSettings {
  backendUrl: string;
  hapticsEnabled: boolean;
  cursorSpeed: number;
  scrollSpeed: number;
  naturalScrolling: boolean;
  airMouseSensitivity: number;
  terminalFontSize: number;
  /** Terminal keyboard: dev = built-in virtual keyboard, native = phone keyboard, hidden = none. */
  keyboardMode: 'dev' | 'native' | 'hidden';
  keyboardHeight: number;
  showKeyPreview: boolean;
  showSnippets: boolean;
}

export interface TerminalSnippet {
  id: string;
  label: string;
  command: string;
}

export interface Device {
  id: string;
  name: string;
  online: boolean;
  hostname: string | null;
  /** The gateway can send Wake-on-LAN to this TV */
  wake?: boolean;
}
