import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import {
  Bookmark,
  ClipboardCopy,
  Copy,
  Keyboard,
  KeyboardOff,
  Minus,
  Plus,
  RotateCcw,
  Smartphone,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiUrl, getWsUrl } from '../config';
import type { AppSettings, ConnectionState, TerminalSnippet } from '../types';
import { triggerHaptic } from '../utils/haptics';
import {
  loadSnippets,
  loadTerminalSession,
  saveSnippets,
  saveTerminalSession,
} from '../utils/storage';
import { lastCommandOutputs } from '../utils/terminalOutput';
import { SnippetsSheet } from './terminal/SnippetsSheet';
import { DevKeyboard } from '../keyboard/DevKeyboard';
import { DEFAULT_PC_6ROW_LAYOUT, DEFAULT_QUICK_BAR_ITEMS } from '../keyboard/layouts';
import { QuickBar } from '../keyboard/QuickBar';

interface TerminalTabProps {
  deviceId?: string;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
}

function readBufferLines(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < buffer.length; i += 1) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped) {
      current += text;
    } else {
      if (i > 0) lines.push(current);
      current = text;
    }
  }
  lines.push(current);

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

export function TerminalTab({ deviceId, settings, onUpdateSettings }: TerminalTabProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const unmountedRef = useRef(false);

  const [sessionId, setSessionId] = useState<string>(() => loadTerminalSession(deviceId));
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  const backendUrlRef = useRef(settings.backendUrl);
  backendUrlRef.current = settings.backendUrl;

  const fontSizeRef = useRef(settings.terminalFontSize);
  fontSizeRef.current = settings.terminalFontSize;

  const [wsState, setWsState] = useState<ConnectionState>('reconnecting');
  const [hasSelection, setHasSelection] = useState(false);
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const ctrlActiveRef = useRef(false);
  const altActiveRef = useRef(false);
  ctrlActiveRef.current = ctrlActive;
  altActiveRef.current = altActive;

  const [toast, setToast] = useState<string | null>(null);
  const [confirmNewSession, setConfirmNewSession] = useState(false);
  const [selectOverlayText, setSelectOverlayText] = useState<string | null>(null);
  const selectScrollRef = useRef<HTMLDivElement | null>(null);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const pasteCatcherRef = useRef<HTMLTextAreaElement | null>(null);
  const selectLayerRef = useRef<HTMLDivElement | null>(null);
  const [pasteFallbackOpen, setPasteFallbackOpen] = useState(false);
  const [pasteFallbackText, setPasteFallbackText] = useState('');
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [snippets, setSnippets] = useState<TerminalSnippet[]>(() => loadSnippets());

  // Track keyboard height via visualViewport so extra key bar stays visible right above soft keyboard
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  // True while the native copy layer is up (long-press selection); freezes layout.
  const selectingRef = useRef(false);
  const pendingLayoutRef = useRef(false);
  const relayoutRef = useRef<() => void>(() => undefined);

  // Track line index where last Enter command was submitted for "Copy last output"
  const lastCommandLineRef = useRef<number | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchBaseFontRef = useRef<number>(settings.terminalFontSize);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2000);
  }, []);
  const keyboardModeRef = useRef(settings.keyboardMode);
  keyboardModeRef.current = settings.keyboardMode;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const sendRawToShell = useCallback((text: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(text);
      return true;
    } catch {
      return false;
    }
  }, []);

  const sendResizeFrame = useCallback(() => {
    const ws = wsRef.current;
    const term = termRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !term) return;
    try {
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    } catch {
      // Ignore
    }
  }, []);

  const fitTerminal = useCallback(() => {
    const fit = fitAddonRef.current;
    if (!fit) return;
    // Don't reflow the terminal while a long-press selection is in progress:
    // the keyboard closing mid-selection used to resize it and make the
    // selection jump around. Catch up once the selection is done.
    if (selectingRef.current) {
      pendingLayoutRef.current = true;
      return;
    }
    try {
      fit.fit();
      sendResizeFrame();
    } catch {
      // Ignore fit errors when hidden
    }
  }, [sendResizeFrame]);

  const applyStickyModifiersAndSend = useCallback(
    (data: string) => {
      let out = data;
      const useCtrl = ctrlActiveRef.current;
      const useAlt = altActiveRef.current;

      if (useCtrl && out.length === 1) {
        const code = out.toUpperCase().charCodeAt(0);
        if (code >= 64 && code <= 95) {
          out = String.fromCharCode(code - 64);
        }
        setCtrlActive(false);
      } else if (useCtrl) {
        setCtrlActive(false);
      }

      if (useAlt) {
        out = `\x1b${out}`;
        setAltActive(false);
      }

      if (out === '\r' || out === '\n') {
        const term = termRef.current;
        if (term) {
          lastCommandLineRef.current = term.buffer.active.baseY + term.buffer.active.cursorY;
        }
      }

      sendRawToShell(out);
    },
    [sendRawToShell],
  );

  const connectTerminalWs = useCallback(
    (targetSessionId: string) => {
      if (unmountedRef.current) return;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      if (wsRef.current) {
        try {
          wsRef.current.onopen = null;
          wsRef.current.onmessage = null;
          wsRef.current.onerror = null;
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }

      setWsState('reconnecting');

      let ws: WebSocket;
      try {
        const url = getWsUrl(
          `/ws/terminal?session=${encodeURIComponent(targetSessionId)}`,
          backendUrlRef.current,
        );
        ws = new WebSocket(url);
      } catch {
        setWsState('offline');
        retryCountRef.current += 1;
        const delay = Math.min(4500, 500 * Math.pow(1.6, retryCountRef.current));
        retryTimerRef.current = window.setTimeout(
          () => connectTerminalWs(sessionIdRef.current),
          delay,
        );
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        retryCountRef.current = 0;
        setWsState('connected');
        fitTerminal();
        sendResizeFrame();
      };

      ws.onmessage = async (event) => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        const term = termRef.current;
        if (!term) return;

        if (typeof event.data === 'string') {
          term.write(event.data);
        } else if (event.data instanceof Blob) {
          const txt = await event.data.text();
          term.write(txt);
        } else if (event.data instanceof ArrayBuffer) {
          term.write(new Uint8Array(event.data));
        }
      };

      ws.onerror = () => {
        // onclose handles retry
      };

      ws.onclose = () => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        wsRef.current = null;
        retryCountRef.current += 1;
        setWsState(retryCountRef.current >= 3 ? 'offline' : 'reconnecting');
        const delay = Math.min(4500, 500 * Math.pow(1.6, Math.min(retryCountRef.current, 6)));
        retryTimerRef.current = window.setTimeout(
          () => connectTerminalWs(sessionIdRef.current),
          delay,
        );
      };
    },
    [fitTerminal, sendResizeFrame],
  );

  // Initialize xterm once
  useEffect(() => {
    unmountedRef.current = false;
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      scrollback: 10000,
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: fontSizeRef.current,
      lineHeight: 1.25,
      allowProposedApi: true,
      theme: {
        background: '#090A0D',
        foreground: '#E5E9F0',
        cursor: '#4F8EF7',
        cursorAccent: '#090A0D',
        selectionBackground: 'rgba(79, 142, 247, 0.35)',
        black: '#1A1D24',
        red: '#F87171',
        green: '#34D399',
        yellow: '#FBBF24',
        blue: '#60A5FA',
        magenta: '#C084FC',
        cyan: '#22D3EE',
        white: '#E5E9F0',
        brightBlack: '#64748B',
        brightRed: '#FCA5A5',
        brightGreen: '#6EE7B7',
        brightYellow: '#FDE68A',
        brightBlue: '#93C5FD',
        brightMagenta: '#D8B4FE',
        brightCyan: '#67E8F9',
        brightWhite: '#FFFFFF',
      },
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);

    // Ensure Android keyboard disables autocorrect/autocapitalize/suggestions
    const textarea = container.querySelector('textarea.xterm-helper-textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      textarea.setAttribute('autocorrect', 'off');
      textarea.setAttribute('autocapitalize', 'none');
      textarea.setAttribute('autocomplete', 'off');
      textarea.setAttribute('spellcheck', 'false');
      // Dev keyboard / hidden: inputmode none keeps the Android keyboard from popping up.
      textarea.setAttribute('inputmode', keyboardModeRef.current === 'native' ? 'text' : 'none');
    }

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    const dataDisp = term.onData((data) => {
      applyStickyModifiersAndSend(data);
    });

    const selDisp = term.onSelectionChange(() => {
      setHasSelection(term.hasSelection());
    });

    const resizeDisp = term.onResize(() => {
      sendResizeFrame();
    });

    const ro = new ResizeObserver(() => {
      fitTerminal();
    });
    ro.observe(container);

    // Initial fit
    window.requestAnimationFrame(() => {
      fitTerminal();
    });

    return () => {
      unmountedRef.current = true;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      dataDisp.dispose();
      selDisp.dispose();
      resizeDisp.dispose();
      ro.disconnect();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [applyStickyModifiersAndSend, fitTerminal, sendResizeFrame]);

  // Connect on mount and when backendUrl changes in Settings
  useEffect(() => {
    if (termRef.current) {
      retryCountRef.current = 0;
      connectTerminalWs(sessionIdRef.current);
    }
  }, [settings.backendUrl, connectTerminalWs]);

  // Sync font size updates & refit
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (term.options.fontSize !== settings.terminalFontSize) {
      term.options.fontSize = settings.terminalFontSize;
      fitTerminal();
    }
  }, [settings.terminalFontSize, fitTerminal]);

  // Handle orientation change & mobile visualViewport (soft keyboard opening/closing)
  useEffect(() => {
    const handleViewport = () => {
      if (selectingRef.current) {
        pendingLayoutRef.current = true;
        return;
      }
      const vv = window.visualViewport;
      if (vv) {
        const diff = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        setKeyboardOffset(diff > 80 ? diff : 0);
      }
      window.setTimeout(fitTerminal, 60);
    };

    relayoutRef.current = handleViewport;
    window.addEventListener('resize', handleViewport);
    window.addEventListener('orientationchange', handleViewport);
    window.visualViewport?.addEventListener('resize', handleViewport);
    window.visualViewport?.addEventListener('scroll', handleViewport);

    return () => {
      window.removeEventListener('resize', handleViewport);
      window.removeEventListener('orientationchange', handleViewport);
      window.visualViewport?.removeEventListener('resize', handleViewport);
      window.visualViewport?.removeEventListener('scroll', handleViewport);
    };
  }, [fitTerminal]);

  const focusTerminal = () => {
    termRef.current?.focus();
  };

  const handleCopySelection = async () => {
    const term = termRef.current;
    if (!term || !term.hasSelection()) return;
    triggerHaptic(12);
    try {
      await navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      setHasSelection(false);
      showToast('Copied');
    } catch {
      showToast('Copy failed');
    }
  };

  const handleCopyLastOutput = async () => {
    const term = termRef.current;
    if (!term) return;
    triggerHaptic(12);
    const lines = readBufferLines(term);
    if (lines.length === 0) {
      showToast('No output to copy');
      return;
    }

    let outputText = '';
    if (
      lastCommandLineRef.current !== null &&
      lastCommandLineRef.current < lines.length - 1
    ) {
      // Slice from line right after command submission up to before final prompt line
      const slice = lines.slice(lastCommandLineRef.current + 1);
      if (slice.length > 1) slice.pop();
      outputText = slice.join('\n').trim();
    }

    if (!outputText) {
      // Heuristic: find the second-to-last prompt line looking backwards
      const promptRegex = /^([^\s@]+@[^\s:]+:|.*[$#❯➜>]\s)/;
      let lastPromptIdx = -1;
      let prevPromptIdx = -1;
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (promptRegex.test(lines[i])) {
          if (lastPromptIdx === -1) {
            lastPromptIdx = i;
          } else {
            prevPromptIdx = i;
            break;
          }
        }
      }
      if (prevPromptIdx !== -1 && lastPromptIdx > prevPromptIdx + 1) {
        outputText = lines.slice(prevPromptIdx + 1, lastPromptIdx).join('\n').trim();
      } else {
        outputText = lines.slice(-25).join('\n').trim();
      }
    }

    try {
      await navigator.clipboard.writeText(outputText);
      showToast('Copied');
    } catch {
      showToast('Copy failed');
    }
  };

  const handleCopyLastThree = async () => {
    const term = termRef.current;
    if (!term) return;
    triggerHaptic(12);

    // Ask the TV for the whole scrollback: after a reconnect the phone only has
    // the current screen. Fall back to the phone's copy (offline or older agent).
    let lines: string[];
    try {
      const res = await fetch(
        getApiUrl(
          `/api/terminal/history?session=${encodeURIComponent(sessionIdRef.current)}`,
          settings.backendUrl,
        ),
        { cache: 'no-store', signal: AbortSignal.timeout(3000) },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { text: string };
      lines = data.text.split('\n');
    } catch {
      lines = readBufferLines(term);
    }

    const text = lastCommandOutputs(lines, 3);
    if (!text) {
      showToast('No command output found');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied last 3 outputs');
    } catch {
      showToast('Copy failed');
    }
  };

  const sendBracketedPaste = (text: string) => {
    if (!text) return;
    sendRawToShell(`\x1b[200~${text}\x1b[201~`);
    showToast('Pasted');
    focusTerminal();
  };

  const handlePasteButton = async () => {
    triggerHaptic(12);
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        sendBracketedPaste(text);
      } else {
        showToast('Clipboard empty');
      }
    } catch {
      setPasteFallbackText('');
      setPasteFallbackOpen(true);
    }
  };

  // ---- Touch: phone-native copy / paste (same approach as xlab-bash) ---------
  //  - finger on text: a transparent, cell-aligned text copy of the screen is
  //    placed under it, so Android's long-press selects real text with its own
  //    handles, magnifier and Copy / Select all menu
  //  - finger on an empty spot: an invisible text field is placed under it, so
  //    Android shows its own "Paste" menu
  // Both are placed on touchstart, before the browser decides what the
  // long-press hits, and removed again after a plain tap or scroll.
  useEffect(() => {
    const container = containerRef.current;
    const pane = paneRef.current;
    const catcher = pasteCatcherRef.current;
    const layer = selectLayerRef.current;
    if (!container || !pane || !catcher || !layer) return;

    let fingerDown = false;
    let touchStartedAt = 0;
    const measureCanvas = document.createElement('canvas');

    const hideCatcher = () => {
      catcher.style.display = 'none';
      catcher.value = '';
    };
    const layerHasSelection = () => {
      const sel = window.getSelection();
      return Boolean(sel && !sel.isCollapsed && sel.anchorNode && layer.contains(sel.anchorNode));
    };
    const hideLayer = () => {
      if (layer.style.display === 'none') return;
      if (layerHasSelection()) window.getSelection()?.removeAllRanges();
      layer.style.display = 'none';
      layer.replaceChildren();
      selectingRef.current = false;
      if (pendingLayoutRef.current) {
        pendingLayoutRef.current = false;
        relayoutRef.current(); // apply keyboard/size changes that happened meanwhile
      }
    };

    const grid = () => {
      const term = termRef.current;
      const screen = container.querySelector('.xterm-screen') as HTMLElement | null;
      if (!term || !screen) return null;
      const rect = screen.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      return { term, rect, cellW: rect.width / term.cols, cellH: rect.height / term.rows };
    };

    const isBlankAt = (clientX: number, clientY: number): boolean => {
      const g = grid();
      if (!g) return false;
      const row = Math.floor((clientY - g.rect.top) / g.cellH);
      const col = Math.floor((clientX - g.rect.left) / g.cellW);
      if (row < 0 || col < 0 || row >= g.term.rows || col >= g.term.cols) return true;
      const line = g.term.buffer.active.getLine(g.term.buffer.active.viewportY + row);
      return (line?.getCell(col)?.getChars() ?? '').trim() === '';
    };

    const showLayer = () => {
      const g = grid();
      if (!g) return;
      const { term, rect, cellW, cellH } = g;
      const p = pane.getBoundingClientRect();
      const fontSize = term.options.fontSize ?? 14;
      const fontFamily = term.options.fontFamily ?? 'monospace';
      const fontWeight = String(term.options.fontWeight ?? 'normal');
      const ctx = measureCanvas.getContext('2d');
      let charW = cellW;
      if (ctx) {
        ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
        charW = ctx.measureText('W'.repeat(40)).width / 40;
      }
      Object.assign(layer.style, {
        display: 'block',
        left: `${rect.left - p.left}px`,
        top: `${rect.top - p.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        fontFamily,
        fontSize: `${fontSize}px`,
        fontWeight,
        letterSpacing: `${cellW - charW}px`,
        lineHeight: `${cellH}px`,
      });
      const buf = term.buffer.active;
      const rows: HTMLDivElement[] = [];
      for (let y = 0; y < term.rows; y++) {
        const line = buf.getLine(buf.viewportY + y);
        const div = document.createElement('div');
        div.style.height = `${cellH}px`;
        div.textContent = line ? line.translateToString(false) : '';
        if (line?.isWrapped) div.dataset.wrapped = '1';
        rows.push(div);
      }
      layer.replaceChildren(...rows);
      selectingRef.current = true;
    };

    const onTouchStart = (e: TouchEvent) => {
      fingerDown = true;
      touchStartedAt = Date.now();
      if (e.touches.length !== 1) {
        if (document.activeElement !== catcher) hideCatcher();
        hideLayer();
        return;
      }
      const t = e.touches[0];
      const p = pane.getBoundingClientRect();
      if (isBlankAt(t.clientX, t.clientY)) {
        hideLayer();
        catcher.style.left = `${t.clientX - p.left - 28}px`;
        catcher.style.top = `${t.clientY - p.top - 28}px`;
        catcher.style.display = 'block';
      } else {
        if (document.activeElement !== catcher) hideCatcher();
        showLayer();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      fingerDown = false;
      const wasTap = Date.now() - touchStartedAt < 450;
      if (wasTap) {
        if (document.activeElement !== catcher) hideCatcher();
        if (!layerHasSelection()) hideLayer();
        return;
      }
      window.setTimeout(() => {
        if (!layerHasSelection()) hideLayer();
      }, 0);
    };

    const onSelectionChange = () => {
      if (!fingerDown && layer.style.display !== 'none' && !layerHasSelection()) hideLayer();
    };

    // Copy: wrapped rows join back into one line, trailing padding is trimmed
    const onCopy = (e: ClipboardEvent) => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const rowEls = Array.from(layer.children) as HTMLElement[];
      const parts: string[] = [];
      let any = false;
      rowEls.forEach((row, i) => {
        if (!range.intersectsNode(row)) return;
        const text = row.textContent || '';
        let start = 0;
        let end = text.length;
        if (row.contains(range.startContainer)) start = range.startOffset;
        if (row.contains(range.endContainer)) end = range.endOffset;
        let piece = text.slice(start, end);
        const nextWraps = rowEls[i + 1]?.dataset.wrapped === '1';
        if (!nextWraps) piece = piece.replace(/\s+$/, '');
        if (any && row.dataset.wrapped !== '1') parts.push('\n');
        parts.push(piece);
        any = true;
      });
      if (!any) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', parts.join(''));
      showToastRef.current('Copied');
      window.setTimeout(hideLayer, 0);
    };

    const finishPaste = (text: string) => {
      if (text) {
        const term = termRef.current;
        if (term) term.paste(text);
        showToastRef.current('Pasted');
      }
      catcher.blur();
      hideCatcher();
    };
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      finishPaste(e.clipboardData?.getData('text/plain') || '');
    };
    // Keyboard clipboard chips (Gboard) insert text instead of firing paste
    const onInput = () => finishPaste(catcher.value);

    // A long-press also fires "contextmenu"; the terminal would answer it by
    // focusing its hidden input, which steals the press from the layers above.
    const onContextMenu = (e: Event) => {
      const pt = (e as PointerEvent).pointerType;
      if (pt === 'touch' || pt === 'pen' || window.matchMedia('(pointer: coarse)').matches) {
        e.stopPropagation(); // not preventDefault: the phone still shows its own menu
      }
    };
    // No double-tap word selection
    const onMouseDown = (e: MouseEvent) => {
      if (e.detail > 1) e.stopImmediatePropagation();
    };

    const opts = { capture: true, passive: true } as const;
    container.addEventListener('touchstart', onTouchStart, opts);
    container.addEventListener('touchend', onTouchEnd, opts);
    container.addEventListener('touchcancel', onTouchEnd, opts);
    layer.addEventListener('touchstart', onTouchStart, opts);
    layer.addEventListener('touchend', onTouchEnd, opts);
    layer.addEventListener('touchcancel', onTouchEnd, opts);
    layer.addEventListener('copy', onCopy);
    document.addEventListener('selectionchange', onSelectionChange);
    catcher.addEventListener('paste', onPaste);
    catcher.addEventListener('input', onInput);
    catcher.addEventListener('blur', hideCatcher);
    catcher.addEventListener('touchstart', onTouchStart, opts);
    catcher.addEventListener('touchend', onTouchEnd, opts);
    container.addEventListener('contextmenu', onContextMenu, true);
    container.addEventListener('mousedown', onMouseDown, true);

    // ---- Swipe to scroll (with momentum), across terminal + layers ----
    const sc = { startX: 0, startY: 0, startT: 0, prevY: 0, lastT: 0, vel: 0, acc: 0,
      scrolling: false, momentum: null as number | null };
    const scrollBy = (px: number) => {
      const g = grid();
      if (!g) return;
      sc.acc += px;
      const lines = Math.trunc(sc.acc / g.cellH);
      if (lines !== 0) {
        sc.acc -= lines * g.cellH;
        g.term.scrollLines(lines);
      }
    };
    const stopMomentum = () => {
      if (sc.momentum !== null) {
        window.cancelAnimationFrame(sc.momentum);
        sc.momentum = null;
      }
    };
    const onScrollStart = (e: TouchEvent) => {
      stopMomentum();
      const t = e.touches[0];
      if (!t || e.touches.length > 1) return;
      Object.assign(sc, { startX: t.clientX, startY: t.clientY, prevY: t.clientY,
        startT: performance.now(), lastT: performance.now(), vel: 0, acc: 0, scrolling: false });
    };
    const onScrollMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1) return; // pinch = font size
      if (!sc.scrolling) {
        const held = performance.now() - sc.startT > 400; // resting finger = selecting
        if (held || layerHasSelection()) return;
        if (Math.abs(t.clientY - sc.startY) < 8) return;
        sc.scrolling = true;
        hideLayer();
        if (document.activeElement !== catcher) hideCatcher();
      }
      e.preventDefault();
      const now = performance.now();
      const dy = sc.prevY - t.clientY;
      sc.prevY = t.clientY;
      const dt = Math.max(1, now - sc.lastT);
      sc.lastT = now;
      sc.vel = 0.8 * (dy / dt) + 0.2 * sc.vel;
      scrollBy(dy);
    };
    const onScrollEnd = (e: TouchEvent) => {
      if (!sc.scrolling) return;
      sc.scrolling = false;
      e.preventDefault(); // a swipe shouldn't open the keyboard
      let v = sc.vel;
      let last = performance.now();
      const step = (now: number) => {
        const dt = now - last;
        last = now;
        v *= Math.pow(0.995, dt);
        if (Math.abs(v) < 0.02) {
          sc.momentum = null;
          return;
        }
        scrollBy(v * dt);
        sc.momentum = window.requestAnimationFrame(step);
      };
      if (Math.abs(v) > 0.15) sc.momentum = window.requestAnimationFrame(step);
    };
    pane.addEventListener('touchstart', onScrollStart, { capture: true, passive: true });
    pane.addEventListener('touchmove', onScrollMove, { capture: true, passive: false });
    pane.addEventListener('touchend', onScrollEnd, { capture: true, passive: false });
    pane.addEventListener('touchcancel', onScrollEnd, { capture: true, passive: false });

    return () => {
      container.removeEventListener('touchstart', onTouchStart, true);
      container.removeEventListener('touchend', onTouchEnd, true);
      container.removeEventListener('touchcancel', onTouchEnd, true);
      layer.removeEventListener('touchstart', onTouchStart, true);
      layer.removeEventListener('touchend', onTouchEnd, true);
      layer.removeEventListener('touchcancel', onTouchEnd, true);
      layer.removeEventListener('copy', onCopy);
      document.removeEventListener('selectionchange', onSelectionChange);
      catcher.removeEventListener('paste', onPaste);
      catcher.removeEventListener('input', onInput);
      catcher.removeEventListener('blur', hideCatcher);
      catcher.removeEventListener('touchstart', onTouchStart, true);
      catcher.removeEventListener('touchend', onTouchEnd, true);
      container.removeEventListener('contextmenu', onContextMenu, true);
      container.removeEventListener('mousedown', onMouseDown, true);
      pane.removeEventListener('touchstart', onScrollStart, true);
      pane.removeEventListener('touchmove', onScrollMove, true);
      pane.removeEventListener('touchend', onScrollEnd, true);
      pane.removeEventListener('touchcancel', onScrollEnd, true);
      stopMomentum();
    };
  }, []);

  const handleOpenSelectOverlay = () => {
    const term = termRef.current;
    if (!term) return;
    triggerHaptic(10);
    const lines = readBufferLines(term);
    // trim trailing blank lines so the newest output sits at the bottom
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    setSelectOverlayText(lines.join('\n'));
  };

  // Start the select view at the newest output, not 10,000 lines up.
  useEffect(() => {
    if (selectOverlayText === null) return;
    const el = selectScrollRef.current;
    if (el) {
      window.requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
      });
    }
  }, [selectOverlayText]);

  const handleCopyOverlaySelection = async () => {
    const sel = window.getSelection()?.toString() ?? '';
    if (!sel) {
      showToast('Long-press text first to select it');
      return;
    }
    triggerHaptic(12);
    try {
      await navigator.clipboard.writeText(sel);
      showToast('Copied');
      setSelectOverlayText(null);
      window.setTimeout(() => termRef.current?.focus(), 40);
    } catch {
      showToast('Copy failed');
    }
  };


  const handleNewSessionConfirm = async () => {
    triggerHaptic(16);
    setConfirmNewSession(false);
    try {
      const res = await fetch(getApiUrl('/api/terminal/new', settings.backendUrl), {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { session?: string };
      const newSession =
        typeof data.session === 'string' && data.session.trim()
          ? data.session.trim()
          : `session-${Date.now()}`;
      if (unmountedRef.current) return;
      saveTerminalSession(newSession, deviceId);
      setSessionId(newSession);
      sessionIdRef.current = newSession;
      lastCommandLineRef.current = null;
      termRef.current?.reset();
      retryCountRef.current = 0;
      connectTerminalWs(newSession);
      showToast('New session started');
    } catch {
      showToast('Could not start new session');
    }
  };

  const changeFontSize = (delta: number) => {
    triggerHaptic(8);
    const next = Math.min(24, Math.max(9, settings.terminalFontSize + delta));
    onUpdateSettings({ ...settings, terminalFontSize: next });
  };

  // Pinch-to-zoom on terminal container
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[1].clientX - e.touches[0].clientX;
      const dy = e.touches[1].clientY - e.touches[0].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchBaseFontRef.current = settings.terminalFontSize;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current !== null) {
      const dx = e.touches[1].clientX - e.touches[0].clientX;
      const dy = e.touches[1].clientY - e.touches[0].clientY;
      const curDist = Math.hypot(dx, dy);
      const scale = curDist / pinchStartDistRef.current;
      const nextFont = Math.min(
        24,
        Math.max(9, Math.round(pinchBaseFontRef.current * scale)),
      );
      if (nextFont !== settings.terminalFontSize) {
        onUpdateSettings({ ...settings, terminalFontSize: nextFont });
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartDistRef.current = null;
    }
  };

  // Dev keyboard / quick bar output: same path as typing, so "Copy last" still tracks Enter.
  const sendFromKeyboard = useCallback(
    (seq: string) => {
      applyStickyModifiersAndSend(seq);
    },
    [applyStickyModifiersAndSend]
  );

  // Keep the Android keyboard in step with the mode (same as xlab-bash's keyboard switch).
  useEffect(() => {
    const textarea = containerRef.current?.querySelector('textarea.xterm-helper-textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      textarea.setAttribute('inputmode', settings.keyboardMode === 'native' ? 'text' : 'none');
      if (settings.keyboardMode !== 'native') textarea.blur();
    }
    window.setTimeout(() => {
      if (settings.keyboardMode === 'native') termRef.current?.focus();
      fitTerminal();
    }, 60);
  }, [settings.keyboardMode, settings.keyboardHeight, fitTerminal]);

  const cycleKeyboardMode = () => {
    triggerHaptic(10);
    const order: AppSettings['keyboardMode'][] = ['dev', 'native', 'hidden'];
    const next = order[(order.indexOf(settings.keyboardMode) + 1) % order.length];
    onUpdateSettings({ ...settings, keyboardMode: next });
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 bg-[#090A0D]"
      style={{ paddingBottom: keyboardOffset > 0 ? `${Math.max(0, keyboardOffset - 64)}px` : undefined }}
    >
      {/* Terminal Header Toolbar */}
      <div className="px-3 py-2 border-b border-white/[0.06] bg-[#0D0F14] flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setConfirmNewSession(true);
            }}
            className="min-h-[38px] px-2.5 rounded-xl bg-[#161922] border border-white/[0.07] text-xs font-medium text-[#E5E9F0] hover:bg-[#1E232E] flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#4F8EF7]" />
            New session
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setSnippetsOpen(true);
            }}
            className="min-h-[38px] px-2.5 rounded-xl bg-[#161922] border border-white/[0.07] text-xs font-medium text-[#E5E9F0] hover:bg-[#1E232E] flex items-center gap-1.5 whitespace-nowrap"
          >
            <Bookmark className="w-3.5 h-3.5 text-[#4F8EF7]" />
            Snippets
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={cycleKeyboardMode}
            className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1 whitespace-nowrap transition ${
              settings.keyboardMode === 'dev'
                ? 'btn-accent-soft'
                : settings.keyboardMode === 'native'
                ? 'bg-[#1E232E] border-white/[0.12] text-[#E5E9F0]'
                : 'bg-[#161922] border-white/[0.07] text-[#8E98A8]'
            }`}
            aria-label="Switch keyboard"
            title="Dev keyboard / Phone keyboard / Hidden"
          >
            {settings.keyboardMode === 'dev' ? (
              <>
                <Keyboard className="w-3.5 h-3.5" />
                <span>Dev</span>
              </>
            ) : settings.keyboardMode === 'native' ? (
              <>
                <Smartphone className="w-3.5 h-3.5" />
                <span>Phone</span>
              </>
            ) : (
              <KeyboardOff className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyLastOutput}
            className="min-h-[38px] px-2.5 rounded-xl bg-[#161922] border border-white/[0.07] text-xs font-medium text-[#D8DEE9] hover:bg-[#1E232E] flex items-center gap-1 whitespace-nowrap"
            title="Copy output of the most recent command"
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
            <span>Copy last</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyLastThree()}
            className="min-h-[38px] px-2.5 rounded-xl bg-[#161922] border border-white/[0.07] text-xs font-medium text-[#D8DEE9] hover:bg-[#1E232E] flex items-center gap-1 whitespace-nowrap"
            title="Copy the last three commands and their output"
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
            <span>Copy last 3</span>
          </button>

          <div className="flex items-center rounded-xl bg-[#161922] border border-white/[0.07] overflow-hidden">
            <button
              type="button"
              onClick={() => changeFontSize(-1)}
              className="min-w-[34px] min-h-[38px] flex items-center justify-center text-[#A8B1C2] hover:text-white"
              aria-label="Decrease terminal font size"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono-tabular text-[#8E98A8]">
              {settings.terminalFontSize}
            </span>
            <button
              type="button"
              onClick={() => changeFontSize(1)}
              className="min-w-[34px] min-h-[38px] flex items-center justify-center text-[#A8B1C2] hover:text-white"
              aria-label="Increase terminal font size"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Terminal Viewport */}
      <div
        ref={paneRef}
        className="relative flex-1 min-h-0 overflow-hidden bg-[#090A0D]"
        onClick={focusTerminal}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div ref={containerRef} className="xterm-wrapper w-full h-full" />

        {/* Transparent selectable copy of the screen for native long-press Copy */}
        <div
          ref={selectLayerRef}
          className="xr-select-layer"
          aria-hidden="true"
          style={{ display: 'none', position: 'absolute', zIndex: 24 }}
        />

        {/* Invisible paste target placed under the finger on empty spots */}
        <textarea
          ref={pasteCatcherRef}
          aria-hidden="true"
          tabIndex={-1}
          inputMode="none"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          style={{
            display: 'none',
            position: 'absolute',
            zIndex: 25,
            width: 56,
            height: 56,
            opacity: 0.01,
            color: 'transparent',
            caretColor: 'transparent',
            background: 'transparent',
            border: 0,
            outline: 'none',
            resize: 'none',
            fontSize: 16,
            padding: 0,
          }}
        />

        {/* Reconnecting Overlay (does NOT clear terminal) */}
        {wsState !== 'connected' && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 backdrop-blur-md text-xs font-medium text-amber-200 shadow-lg">
            {wsState === 'offline' ? 'Offline — Reconnecting…' : 'Reconnecting…'}
          </div>
        )}

        {/* Floating Copy Button when text is selected in xterm */}
        {hasSelection && (
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              void handleCopySelection();
            }}
            className="absolute top-3 right-3 z-20 min-h-[42px] px-3.5 rounded-xl bg-[#4F8EF7] text-white text-xs font-semibold shadow-lg flex items-center gap-1.5 active:scale-95 transition"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy
          </button>
        )}
        {hasSelection && (
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              termRef.current?.clearSelection();
            }}
            className="absolute top-3 right-[92px] z-20 min-h-[42px] px-3 rounded-xl bg-[#1E2430] border border-white/[0.12] text-white text-xs font-medium shadow-lg active:scale-95 transition"
          >
            Cancel
          </button>
        )}

        {/* Toast */}
        {toast && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-xl bg-[#1E2430] border border-white/[0.12] text-xs font-medium text-white shadow-xl whitespace-nowrap">
            {toast}
          </div>
        )}
      </div>

      {/* Paste Fallback Box when navigator.clipboard.readText permission is denied */}
      {pasteFallbackOpen && (
        <div className="px-3 py-2 bg-[#13161D] border-t border-[#4F8EF7]/40 flex items-center gap-2 shrink-0">
          <input
            type="text"
            value={pasteFallbackText}
            onChange={(e) => setPasteFallbackText(e.target.value)}
            placeholder="Long-press here → Paste, then tap Send"
            autoFocus
            className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#090A0D] border border-white/[0.1] text-xs font-mono-tabular text-white placeholder-[#6B7485] focus:outline-none focus:border-[#4F8EF7]"
          />
          <button
            type="button"
            onClick={() => {
              triggerHaptic(12);
              if (pasteFallbackText) sendBracketedPaste(pasteFallbackText);
              setPasteFallbackOpen(false);
              setPasteFallbackText('');
            }}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#4F8EF7] text-white text-xs font-semibold"
          >
            Send
          </button>
          <button
            type="button"
            onClick={() => setPasteFallbackOpen(false)}
            className="min-w-[40px] min-h-[40px] rounded-xl text-[#8E98A8] hover:text-white flex items-center justify-center"
            aria-label="Close paste fallback"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Quick bar + Dev keyboard (same as xlab-bash) */}
      {settings.keyboardMode !== 'hidden' && (
        <QuickBar
          items={DEFAULT_QUICK_BAR_ITEMS}
          snippets={snippets}
          showSnippets={settings.showSnippets}
          hapticEnabled={settings.hapticsEnabled}
          onSendSequence={sendFromKeyboard}
          onOpenSnippetsSettings={() => setSnippetsOpen(true)}
          onPaste={() => void handlePasteButton()}
          onCopy={() => {
            if (termRef.current?.hasSelection()) {
              void handleCopySelection();
            } else {
              void handleCopyLastOutput();
            }
          }}
        />
      )}
      {settings.keyboardMode === 'dev' && (
        <DevKeyboard
          layout={DEFAULT_PC_6ROW_LAYOUT}
          height={settings.keyboardHeight}
          hapticEnabled={settings.hapticsEnabled}
          showKeyPreview={settings.showKeyPreview}
          onSendSequence={sendFromKeyboard}
        />
      )}

      {/* Confirm New Session Modal */}
      {confirmNewSession && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmNewSession(false);
          }}
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-[#F2F4F8]">Start new session?</h3>
            <p className="text-sm text-[#9AA3B5]">
              Current session <span className="font-mono-tabular text-white">{sessionId}</span> will
              be replaced with a fresh login shell on the HTPC.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmNewSession(false)}
                className="min-h-[50px] rounded-xl bg-[#1A1D24] text-sm font-medium text-[#D8DEE9]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleNewSessionConfirm}
                className="min-h-[50px] rounded-xl bg-[#4F8EF7] text-sm font-semibold text-white"
              >
                New session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Plain Monospace Select-Text Overlay for Android native selection */}
      {selectOverlayText !== null && (
        <div
          className="fixed inset-0 z-50 bg-[#090A0D] flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Select terminal text"
        >
          <div className="px-4 h-14 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
            <span className="text-sm font-semibold text-[#F2F4F8]">
              Long-press to select
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyOverlaySelection()}
                className="min-h-[40px] px-3 rounded-xl bg-[#4F8EF7] text-xs font-semibold text-white"
              >
                Copy selected
              </button>
              <button
                type="button"
                onClick={async () => {
                  triggerHaptic(12);
                  try {
                    await navigator.clipboard.writeText(selectOverlayText);
                    showToast('Copied');
                    setSelectOverlayText(null);
                  } catch {
                    showToast('Copy failed');
                  }
                }}
                className="min-h-[40px] px-3 rounded-xl bg-[#1D2433] border border-[#4F8EF7]/35 text-xs font-medium text-white"
              >
                Copy all
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setSelectOverlayText(null);
                  window.setTimeout(focusTerminal, 40);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#171A22] border border-white/[0.08] text-xs font-medium text-[#E5E9F0]"
              >
                Close
              </button>
            </div>
          </div>
          <div ref={selectScrollRef} className="flex-1 overflow-auto p-4">
            <pre
              className="text-xs font-mono-tabular text-[#E5E9F0] whitespace-pre-wrap break-words select-text leading-relaxed"
              style={{ userSelect: 'text', WebkitUserSelect: 'text' }}
            >
              {selectOverlayText || '(Terminal buffer is empty)'}
            </pre>
          </div>
        </div>
      )}

      {/* Snippets Sheet */}
      <SnippetsSheet
        isOpen={snippetsOpen}
        snippets={snippets}
        onSaveSnippets={(next) => {
          setSnippets(next);
          saveSnippets(next);
        }}
        onRunSnippet={(cmd) => {
          sendRawToShell(`${cmd}\r`);
          focusTerminal();
        }}
        onInsertSnippet={(cmd) => {
          sendRawToShell(cmd);
          focusTerminal();
        }}
        onClose={() => setSnippetsOpen(false)}
      />
    </div>
  );
}
