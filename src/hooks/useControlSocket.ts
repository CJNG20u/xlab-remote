import { useCallback, useEffect, useRef, useState } from 'react';
import { getWsUrl } from '../config';
import type { ConnectionState, ControlOutgoingMessage, ServerStatus } from '../types';

export function useControlSocket(backendUrl: string) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('reconnecting');
  const [status, setStatus] = useState<ServerStatus>({});
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const backendUrlRef = useRef<string>(backendUrl);

  backendUrlRef.current = backendUrl;

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current) return;
    clearRetryTimer();

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // Ignore close errors
      }
      wsRef.current = null;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setConnectionState('offline');
    } else {
      setConnectionState((prev) => (prev === 'connected' ? 'reconnecting' : prev));
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(getWsUrl('/ws/control', backendUrlRef.current));
    } catch {
      setConnectionState('offline');
      retryCountRef.current += 1;
      const delay = Math.min(5000, 600 * Math.pow(1.6, retryCountRef.current));
      retryTimerRef.current = window.setTimeout(connect, delay);
      return;
    }

    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current || wsRef.current !== ws) return;
      retryCountRef.current = 0;
      setConnectionState('connected');
    };

    ws.onmessage = (event) => {
      if (unmountedRef.current || wsRef.current !== ws) return;
      try {
        const msg = JSON.parse(String(event.data));
        if (msg && msg.type === 'status') {
          setStatus({
            hostname: typeof msg.hostname === 'string' ? msg.hostname : undefined,
            volume: typeof msg.volume === 'number' ? msg.volume : undefined,
            muted: typeof msg.muted === 'boolean' ? msg.muted : undefined,
            nowPlaying:
              msg.nowPlaying && typeof msg.nowPlaying === 'object'
                ? {
                    title: typeof msg.nowPlaying.title === 'string' ? msg.nowPlaying.title : '',
                    artist: typeof msg.nowPlaying.artist === 'string' ? msg.nowPlaying.artist : '',
                  }
                : null,
          });
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onerror = () => {
      // onclose handles retry scheduling
    };

    ws.onclose = () => {
      if (unmountedRef.current || wsRef.current !== ws) return;
      wsRef.current = null;
      retryCountRef.current += 1;
      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        retryCountRef.current >= 3;
      setConnectionState(isOffline ? 'offline' : 'reconnecting');

      const delay = Math.min(5000, 500 * Math.pow(1.6, Math.min(retryCountRef.current, 6)));
      retryTimerRef.current = window.setTimeout(connect, delay);
    };
  }, [clearRetryTimer]);

  useEffect(() => {
    unmountedRef.current = false;
    retryCountRef.current = 0;
    setConnectionState('reconnecting');
    connect();

    const handleOnline = () => {
      retryCountRef.current = 0;
      setConnectionState('reconnecting');
      connect();
    };

    const handleOffline = () => {
      setConnectionState('offline');
    };

    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)
      ) {
        retryCountRef.current = 0;
        setConnectionState('reconnecting');
        connect();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      unmountedRef.current = true;
      clearRetryTimer();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
    };
  }, [backendUrl, connect, clearRetryTimer]);

  const sendMessage = useCallback((message: ControlOutgoingMessage): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }, []);

  const reconnectNow = useCallback(() => {
    retryCountRef.current = 0;
    setConnectionState('reconnecting');
    connect();
  }, [connect]);

  return {
    connectionState,
    status,
    sendMessage,
    reconnectNow,
  };
}
