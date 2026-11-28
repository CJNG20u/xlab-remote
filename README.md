# xlab-remote

Mobile-first HTPC TV remote PWA for Linux (Fedora KDE + Plasma Bigscreen).

## Features

- **Remote**: Circular D-pad with swipe & long-press repeat, OK (Enter), Back/Home/Menu, Minimize/Close app, Volume/Mute, Now Playing card, Media playback controls, and Power menu with confirmation.
- **Input**: Laptop-style multi-touch Touchpad (pointer acceleration, tap/double-tap, click-and-drag, long-press/2-finger right-click, 2-finger momentum scroll, pinch-to-zoom, 3-finger middle-click & swipes, gesture cheat sheet) and gyroscope Air Mouse (`DeviceMotionEvent` with Hold-to-move, Always-on, clicks, and scroll strip), plus live keyboard, shortcut chips, and TV clipboard sync.
- **Files**: Home-folder file browser with breadcrumbs, sorted folders/files, file-type icons, upload with progress bar, new folder, open on TV, download, rename, and delete.
- **Terminal**: Live persistent `xterm.js` shell (`10,000` line scrollback) over WebSocket with auto-reconnect, Android clipboard paste (bracketed paste + fallback input), plain-text selection overlay, copy last output, sticky-modifier extra key bar, pinch-to-zoom font sizing, and local command snippets.

## Configuration

The default backend URL is defined in `src/config.ts`:

```ts
export const DEFAULT_BACKEND_URL = '';
```

By default, all REST (`/api/*`) and WebSocket (`/ws/*`) requests use relative same-origin URLs so the app works seamlessly behind a Caddy reverse proxy. You can override the backend URL anytime from the Settings sheet.

## Development & Build

```bash
npm install
npm run dev
npm run build
```

### Build Output

Production static files (HTML, JS, CSS, PWA manifest, service worker, and icons) are emitted to the **`dist/`** folder (`dist/`). Serve `dist/` directly from Caddy or any static file server alongside your backend `/api/*` and `/ws/*` routes.
