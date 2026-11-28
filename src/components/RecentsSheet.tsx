import { AppWindow, Loader2, RefreshCw, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getApiUrl } from '../config';
import { triggerHaptic } from '../utils/haptics';

interface OpenWindow {
  id: string;
  title: string;
  appId: string;
  appName?: string;
  resourceClass?: string;
  minimized: boolean;
  active: boolean;
}

interface RecentsSheetProps {
  backendUrl: string;
  onClose: () => void;
}

function WindowIcon({ win, backendUrl }: { win: OpenWindow; backendUrl: string }) {
  const [failed, setFailed] = useState(false);
  const label = (win.appName || win.title || win.appId || '?').trim().charAt(0).toUpperCase();
  if (!win.appId || failed) {
    return (
      <div className="w-14 h-14 rounded-2xl bg-[#1F2633] border border-white/[0.06] flex items-center justify-center text-lg font-semibold text-[#C9D3E3] shrink-0">
        {label}
      </div>
    );
  }
  return (
    <div className="w-14 h-14 rounded-2xl bg-[#1A1D24] border border-white/[0.06] flex items-center justify-center shrink-0 overflow-hidden">
      <img
        src={getApiUrl(`/api/windows/icon?app=${encodeURIComponent(win.appId)}`, backendUrl)}
        alt=""
        className="w-[78%] h-[78%] object-contain"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

export function RecentsSheet({ backendUrl, onClose }: RecentsSheetProps) {
  const [wins, setWins] = useState<OpenWindow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [closing, setClosing] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);

  const api = useCallback((p: string) => getApiUrl(p, backendUrl), [backendUrl]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(api('/api/windows'), { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setWins(Array.isArray(data.windows) ? data.windows : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load open apps');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = (path: string, body?: object) =>
    fetch(api(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });

  const switchTo = async (w: OpenWindow) => {
    triggerHaptic(14);
    await post('/api/windows/activate', { id: w.id }).catch(() => undefined);
    onClose();
  };

  const closeOne = async (w: OpenWindow) => {
    triggerHaptic(16);
    setClosing((s) => new Set(s).add(w.id));
    await post('/api/windows/close', { id: w.id }).catch(() => undefined);
    // apps may ask "save changes?" so re-check instead of assuming
    window.setTimeout(() => {
      void load().then(() =>
        setClosing((s) => {
          const n = new Set(s);
          n.delete(w.id);
          return n;
        }),
      );
    }, 700);
  };

  const closeAll = async () => {
    triggerHaptic([20, 40, 20]);
    setConfirmAll(false);
    setClosing(new Set((wins ?? []).map((w) => w.id)));
    await post('/api/windows/close-all').catch(() => undefined);
    window.setTimeout(() => {
      void load().then(() => setClosing(new Set()));
    }, 900);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Open apps"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] shadow-2xl overflow-hidden">
        <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto mt-3 mb-1 sm:hidden" />
        <div className="px-5 py-3 flex items-center justify-between border-b border-white/[0.06]">
          <div>
            <h2 className="text-base font-semibold text-[#F2F4F8]">Open apps</h2>
            <p className="text-xs text-[#7B8496]">
              {wins ? `${wins.length} running on the TV` : 'Loading…'}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                void load();
              }}
              className="w-11 h-11 flex items-center justify-center rounded-xl text-[#8E98A8] hover:bg-white/[0.06]"
              aria-label="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 flex items-center justify-center rounded-xl text-[#8E98A8] hover:bg-white/[0.06]"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              {error}
            </div>
          )}

          {!wins && !error && (
            <div className="flex justify-center py-14">
              <Loader2 className="w-6 h-6 animate-spin text-[#4F8EF7]" />
            </div>
          )}

          {wins && wins.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-14 text-[#7B8496]">
              <AppWindow className="w-8 h-8" />
              <p className="text-sm">No apps open</p>
            </div>
          )}

          {wins?.map((w) => {
            const isClosing = closing.has(w.id);
            return (
              <div
                key={w.id}
                role="button"
                tabIndex={0}
                onClick={() => !isClosing && void switchTo(w)}
                className={`flex items-center gap-3 p-3 rounded-2xl border transition cursor-pointer ${
                  w.active
                    ? 'bg-[#4F8EF7]/10 border-[#4F8EF7]/35'
                    : 'bg-[#181B22] border-white/[0.06] active:bg-[#1E222B]'
                } ${isClosing ? 'opacity-40 scale-[0.98]' : ''}`}
              >
                <WindowIcon win={w} backendUrl={backendUrl} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-[#F2F4F8] truncate">
                    {w.appName || w.resourceClass || w.appId || 'App'}
                  </div>
                  <div className="text-xs text-[#8E98A8] truncate">{w.title}</div>
                  <div className="mt-1 flex gap-1.5">
                    {w.active && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#93C5FD]">
                        On screen
                      </span>
                    )}
                    {w.minimized && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7B8496]">
                        Minimized
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeOne(w);
                  }}
                  disabled={isClosing}
                  className="w-12 h-12 shrink-0 flex items-center justify-center rounded-xl bg-rose-500/10 text-rose-300 active:scale-95 transition"
                  aria-label={`Close ${w.appName || w.title}`}
                >
                  {isClosing ? <Loader2 className="w-5 h-5 animate-spin" /> : <X className="w-5 h-5" />}
                </button>
              </div>
            );
          })}
        </div>

        {wins && wins.length > 0 && (
          <div className="p-4 pt-2 border-t border-white/[0.06] pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {confirmAll ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAll(false)}
                  className="min-h-[52px] rounded-2xl bg-[#1A1D24] text-sm font-medium text-[#E5E9F0]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void closeAll()}
                  className="min-h-[52px] rounded-2xl bg-rose-600 text-sm font-semibold text-white"
                >
                  Close {wins.length} app{wins.length > 1 ? 's' : ''}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(12);
                  setConfirmAll(true);
                }}
                className="w-full min-h-[52px] rounded-2xl bg-rose-500/12 border border-rose-500/25 text-rose-300 text-sm font-semibold flex items-center justify-center gap-2"
              >
                <XCircle className="w-4 h-4" />
                Close all
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
