import { GATEWAY_WAKE_URL, WAKE_DEVICE_HEADER } from '../config';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Disc3,
  Layers,
  Maximize,
  Square,
  Home,
  Menu,
  Minus,
  MonitorOff,
  Moon,
  Play,
  Power,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ControlOutgoingMessage, RemoteKeyName, ServerStatus } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { RecentsSheet } from './RecentsSheet';

interface RemoteTabProps {
  deviceId?: string;
  canWake: boolean;
  sendMessage: (msg: ControlOutgoingMessage) => boolean;
  status: ServerStatus;
  backendUrl: string;
}

type Direction = 'up' | 'down' | 'left' | 'right';
type PowerAction = 'screen_off' | 'sleep' | 'restart' | 'shutdown';

const POWER_OPTIONS: {
  action: PowerAction;
  label: string;
  description: string;
  icon: typeof Moon;
  danger?: boolean;
}[] = [
  {
    action: 'screen_off',
    label: 'Screen off',
    description: 'Blank the display; any remote press wakes it',
    icon: MonitorOff,
  },
  {
    action: 'sleep',
    label: 'Sleep',
    description: 'Suspend the HTPC to low-power state',
    icon: Moon,
  },
  {
    action: 'restart',
    label: 'Restart',
    description: 'Reboot Fedora KDE Plasma Bigscreen',
    icon: RotateCcw,
  },
  {
    action: 'shutdown',
    label: 'Shut down',
    description: 'Power off the HTPC completely',
    icon: Power,
    danger: true,
  },
];

export function RemoteTab({ sendMessage, status, backendUrl, canWake, deviceId }: RemoteTabProps) {
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [activeDir, setActiveDir] = useState<Direction | 'ok' | null>(null);
  const [powerOpen, setPowerOpen] = useState(false);
  const [wakeBusy, setWakeBusy] = useState(false);
  const [wakeStatus, setWakeStatus] = useState('');
  const [confirmPower, setConfirmPower] = useState<PowerAction | null>(null);

  const repeatTimeoutRef = useRef<number | null>(null);
  const repeatIntervalRef = useRef<number | null>(null);
  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    swiped: boolean;
    target: Direction | 'ok' | null;
  } | null>(null);

  const clearRepeatTimers = useCallback(() => {
    if (repeatTimeoutRef.current !== null) {
      window.clearTimeout(repeatTimeoutRef.current);
      repeatTimeoutRef.current = null;
    }
    if (repeatIntervalRef.current !== null) {
      window.clearInterval(repeatIntervalRef.current);
      repeatIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearRepeatTimers();
  }, [clearRepeatTimers]);

  const sendKey = useCallback(
    (key: RemoteKeyName, hapticMs = 14) => {
      triggerHaptic(hapticMs);
      sendMessage({ type: 'key', key });
    },
    [sendMessage],
  );

  const startDirectionHold = useCallback(
    (dir: Direction) => {
      clearRepeatTimers();
      setActiveDir(dir);
      sendKey(dir, 14);

      repeatTimeoutRef.current = window.setTimeout(() => {
        repeatIntervalRef.current = window.setInterval(() => {
          sendKey(dir, 7);
        }, 120);
      }, 380);
    },
    [clearRepeatTimers, sendKey],
  );

  const handleDpadPointerDown = (
    target: Direction | 'ok',
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if capture fails
    }

    swipeStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      swiped: false,
      target,
    };

    if (target === 'ok') {
      setActiveDir('ok');
      triggerHaptic(16);
    } else {
      startDirectionHold(target);
    }
  };

  const handleDpadPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId || st.swiped) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const dist = Math.hypot(dx, dy);

    if (dist >= 32) {
      st.swiped = true;
      clearRepeatTimers();
      const swipeDir: Direction =
        Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      setActiveDir(swipeDir);
      sendKey(swipeDir, 16);
    }
  };

  const handleDpadPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = swipeStateRef.current;
    clearRepeatTimers();

    if (st && st.pointerId === e.pointerId) {
      if (st.target === 'ok' && !st.swiped && e.type === 'pointerup') {
        sendMessage({ type: 'key', key: 'enter' });
      }
      swipeStateRef.current = null;
    }

    setActiveDir(null);
  };

  const hasNowPlaying = Boolean(
    status.nowPlaying && (status.nowPlaying.title?.trim() || status.nowPlaying.artist?.trim()),
  );

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 pb-6">
      <div className="max-w-md lg:max-w-4xl mx-auto lg:grid lg:grid-cols-12 lg:gap-8 lg:items-center lg:min-h-[calc(100dvh-10rem)]">
        {/* Left / Top Column: Circular D-Pad */}
        <div className="lg:col-span-6 flex flex-col items-center justify-center py-2">
          <div
            className="relative w-[272px] h-[272px] sm:w-[292px] sm:h-[292px] rounded-full bg-[#13151B] border border-white/[0.08] shadow-[0_20px_50px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.05)] select-none touch-none flex items-center justify-center"
            aria-label="Directional navigation pad"
          >
            {/* Subtle directional glow ring */}
            <div
              className={`pointer-events-none absolute inset-2 rounded-full transition-opacity duration-150 ${
                activeDir ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                background:
                  activeDir === 'up'
                    ? 'radial-gradient(circle at 50% 15%, rgba(79,142,247,0.22), transparent 55%)'
                    : activeDir === 'down'
                      ? 'radial-gradient(circle at 50% 85%, rgba(79,142,247,0.22), transparent 55%)'
                      : activeDir === 'left'
                        ? 'radial-gradient(circle at 15% 50%, rgba(79,142,247,0.22), transparent 55%)'
                        : activeDir === 'right'
                          ? 'radial-gradient(circle at 85% 50%, rgba(79,142,247,0.22), transparent 55%)'
                          : 'radial-gradient(circle at 50% 50%, rgba(79,142,247,0.28), transparent 55%)',
              }}
            />

            {/* Up */}
            <button
              type="button"
              onPointerDown={(e) => handleDpadPointerDown('up', e)}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerEnd}
              onPointerCancel={handleDpadPointerEnd}
              aria-label="Up"
              className={`absolute top-2 left-1/2 -translate-x-1/2 w-24 h-16 rounded-2xl flex items-center justify-center transition-colors ${
                activeDir === 'up'
                  ? 'text-[#4F8EF7]'
                  : 'text-[#A8B1C2] hover:text-white'
              }`}
            >
              <ChevronUp className="w-8 h-8" strokeWidth={2.2} />
            </button>

            {/* Down */}
            <button
              type="button"
              onPointerDown={(e) => handleDpadPointerDown('down', e)}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerEnd}
              onPointerCancel={handleDpadPointerEnd}
              aria-label="Down"
              className={`absolute bottom-2 left-1/2 -translate-x-1/2 w-24 h-16 rounded-2xl flex items-center justify-center transition-colors ${
                activeDir === 'down'
                  ? 'text-[#4F8EF7]'
                  : 'text-[#A8B1C2] hover:text-white'
              }`}
            >
              <ChevronDown className="w-8 h-8" strokeWidth={2.2} />
            </button>

            {/* Left */}
            <button
              type="button"
              onPointerDown={(e) => handleDpadPointerDown('left', e)}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerEnd}
              onPointerCancel={handleDpadPointerEnd}
              aria-label="Left"
              className={`absolute left-2 top-1/2 -translate-y-1/2 w-16 h-24 rounded-2xl flex items-center justify-center transition-colors ${
                activeDir === 'left'
                  ? 'text-[#4F8EF7]'
                  : 'text-[#A8B1C2] hover:text-white'
              }`}
            >
              <ChevronLeft className="w-8 h-8" strokeWidth={2.2} />
            </button>

            {/* Right */}
            <button
              type="button"
              onPointerDown={(e) => handleDpadPointerDown('right', e)}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerEnd}
              onPointerCancel={handleDpadPointerEnd}
              aria-label="Right"
              className={`absolute right-2 top-1/2 -translate-y-1/2 w-16 h-24 rounded-2xl flex items-center justify-center transition-colors ${
                activeDir === 'right'
                  ? 'text-[#4F8EF7]'
                  : 'text-[#A8B1C2] hover:text-white'
              }`}
            >
              <ChevronRight className="w-8 h-8" strokeWidth={2.2} />
            </button>

            {/* Center OK (Enter) */}
            <button
              type="button"
              onPointerDown={(e) => handleDpadPointerDown('ok', e)}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerEnd}
              onPointerCancel={handleDpadPointerEnd}
              aria-label="OK"
              className={`relative z-10 w-[104px] h-[104px] rounded-full border text-sm font-semibold tracking-wide transition-all duration-150 flex items-center justify-center ${
                activeDir === 'ok'
                  ? 'bg-[#4F8EF7] border-[#77AAFF] text-white scale-95 shadow-[0_0_28px_rgba(79,142,247,0.45)]'
                  : 'bg-[#1C2029] border-white/[0.1] text-[#F2F4F8] hover:bg-[#232834] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
              }`}
            >
              OK
            </button>
          </div>
        </div>

        {/* Right / Bottom Column: Navigation, Window, Volume, Now Playing, Media, Power */}
        <div className="lg:col-span-6 space-y-3 mt-4 lg:mt-0">
          {/* Back / Home / Menu */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => sendKey('back', 14)}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex flex-col items-center justify-center gap-1 text-[#E5E9F0]"
            >
              <ArrowLeft className="w-5 h-5" />
              <span className="text-[11px] font-medium text-[#9AA3B5]">Back</span>
            </button>

            <button
              type="button"
              onClick={() => sendKey('home', 14)}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex flex-col items-center justify-center gap-1 text-[#E5E9F0]"
            >
              <Home className="w-5 h-5" />
              <span className="text-[11px] font-medium text-[#9AA3B5]">Home</span>
            </button>

            <button
              type="button"
              onClick={() => sendKey('menu', 14)}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex flex-col items-center justify-center gap-1 text-[#E5E9F0]"
            >
              <Menu className="w-5 h-5" />
              <span className="text-[11px] font-medium text-[#9AA3B5]">Menu</span>
            </button>
          </div>

          {/* Window size row: Minimize, Maximize, Full screen */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'window', action: 'minimize' });
              }}
              className="remote-key min-h-[56px] px-2 rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center gap-2 text-sm font-medium text-[#D8DEE9]"
            >
              <Minus className="w-5 h-5 text-[#9AA3B5]" />
              <span>Minimize</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'window', action: 'maximize' });
              }}
              className="remote-key min-h-[56px] px-2 rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center gap-2 text-sm font-medium text-[#D8DEE9]"
            >
              <Square className="w-[18px] h-[18px] text-[#9AA3B5]" />
              <span>Maximize</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'window', action: 'fullscreen' });
              }}
              className="remote-key min-h-[56px] px-2 rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center gap-2 text-sm font-medium text-[#D8DEE9]"
            >
              <Maximize className="w-[18px] h-[18px] text-[#9AA3B5]" />
              <span>Full</span>
            </button>
          </div>

          {/* Open apps & Close App */}
          <div className="grid grid-cols-2 gap-2.5">

            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                setRecentsOpen(true);
              }}
              className="remote-key min-h-[56px] px-2 rounded-2xl bg-[#141A26] border border-[#4F8EF7]/25 hover:bg-[#1A2233] flex items-center justify-center gap-2 text-sm font-medium text-[#BFD4FA]"
            >
              <Layers className="w-5 h-5 text-[#4F8EF7]" />
              <span>Apps</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(18);
                sendMessage({ type: 'window', action: 'close' });
              }}
              className="remote-key min-h-[56px] px-2 rounded-2xl bg-[#1A1519] border border-rose-500/20 hover:bg-[#241A20] flex items-center justify-center gap-2 text-sm font-medium text-rose-300"
            >
              <X className="w-5 h-5 text-rose-400" />
              <span>Close</span>
            </button>
          </div>

          {/* Volume Row */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(12);
                sendMessage({ type: 'volume', action: 'down' });
              }}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex flex-col items-center justify-center gap-0.5 text-[#E5E9F0]"
              aria-label="Volume down"
            >
              <Volume1 className="w-5 h-5" />
              <span className="text-[11px] font-medium text-[#9AA3B5]">Vol −</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(16);
                sendMessage({ type: 'volume', action: 'mute' });
              }}
              className={`remote-key min-h-[58px] rounded-2xl border flex flex-col items-center justify-center gap-0.5 transition-colors ${
                status.muted
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                  : 'bg-[#14171E] border-white/[0.07] hover:bg-[#1B1F29] text-[#E5E9F0]'
              }`}
              aria-label="Mute volume"
            >
              <VolumeX className="w-5 h-5" />
              <span className="text-[11px] font-medium tabular-nums">
                {status.muted
                  ? 'Muted'
                  : typeof status.volume === 'number'
                    ? `${status.volume}%`
                    : 'Mute'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(12);
                sendMessage({ type: 'volume', action: 'up' });
              }}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex flex-col items-center justify-center gap-0.5 text-[#E5E9F0]"
              aria-label="Volume up"
            >
              <Volume2 className="w-5 h-5" />
              <span className="text-[11px] font-medium text-[#9AA3B5]">Vol +</span>
            </button>
          </div>

          {/* Now Playing Card (only when server reports nowPlaying) */}
          {hasNowPlaying && (
            <div className="px-4 py-3 rounded-2xl bg-[#14171E] border border-white/[0.07] flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#4F8EF7]/15 flex items-center justify-center shrink-0 text-[#4F8EF7]">
                <Disc3 className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-[#F2F4F8] truncate">
                  {status.nowPlaying?.title || 'Playing'}
                </div>
                {status.nowPlaying?.artist && (
                  <div className="text-xs text-[#8E98A8] truncate">
                    {status.nowPlaying.artist}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Media Row */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'media', action: 'previous' });
              }}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center text-[#E5E9F0]"
              aria-label="Previous track"
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(16);
                sendMessage({ type: 'media', action: 'playpause' });
              }}
              className="remote-key min-h-[58px] rounded-2xl bg-[#1D2433] border border-[#4F8EF7]/30 hover:bg-[#242D40] flex items-center justify-center text-white"
              aria-label="Play or pause"
            >
              <Play className="w-5 h-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'media', action: 'next' });
              }}
              className="remote-key min-h-[58px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center text-[#E5E9F0]"
              aria-label="Next track"
            >
              <SkipForward className="w-5 h-5" />
            </button>
          </div>

          {/* Power Menu Trigger */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(14);
              setConfirmPower(null);
              setPowerOpen(true);
            }}
            className="remote-key w-full min-h-[56px] rounded-2xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1B1F29] flex items-center justify-center gap-2 text-sm font-medium text-[#C2C9D6]"
          >
            <Power className="w-4 h-4 text-rose-400" />
            <span>Power menu</span>
          </button>
        </div>
      </div>

      {/* Power Bottom Sheet */}
      {powerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Power menu"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              triggerHaptic(8);
              setPowerOpen(false);
              setConfirmPower(null);
            }
          }}
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl">
            <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F2F4F8]">
                {confirmPower ? 'Confirm power action' : 'HTPC Power'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setPowerOpen(false);
                  setConfirmPower(null);
                }}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white"
                aria-label="Close power menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!confirmPower ? (
              <div className="space-y-2.5">
                {canWake && <button type="button" disabled={wakeBusy} className="w-full min-h-[60px] rounded-2xl border border-emerald-500/30 text-emerald-300 disabled:opacity-50" onClick={async () => {
                  setWakeBusy(true);
                  setWakeStatus('');
                  try {
                    const res = await fetch(GATEWAY_WAKE_URL, {
                      method: 'POST',
                      credentials: 'same-origin',
                      redirect: 'error',
                      headers: deviceId ? { [WAKE_DEVICE_HEADER]: deviceId } : undefined,
                    });
                    if (res.status !== 204) throw new Error('Wake endpoint unavailable');
                    setWakeStatus('Wake packet sent. Waiting for the PC to boot.');
                  } catch {
                    setWakeStatus('Could not send wake packet. Check the wake helper and Caddy.');
                  } finally {
                    setWakeBusy(false);
                  }
                }}><Power className="w-5 h-5 inline mr-2" />{wakeBusy ? 'Sending…' : 'Power On'}</button>}
                {wakeStatus && <p role="status" className="text-sm text-[#C2C9D6]">{wakeStatus}</p>}
                {POWER_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.action}
                      type="button"
                      onClick={() => {
                        triggerHaptic(14);
                        setConfirmPower(opt.action);
                      }}
                      className={`w-full min-h-[60px] px-4 rounded-2xl border flex items-center gap-3.5 text-left transition active:scale-[0.98] ${
                        opt.danger
                          ? 'bg-[#1C1418] border-rose-500/25 hover:bg-[#261920]'
                          : 'bg-[#191C24] border-white/[0.07] hover:bg-[#212530]'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          opt.danger
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-white/[0.06] text-[#E5E9F0]'
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-semibold ${
                            opt.danger ? 'text-rose-200' : 'text-[#F2F4F8]'
                          }`}
                        >
                          {opt.label}
                        </div>
                        <div className="text-xs text-[#8E98A8]">{opt.description}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-[#C2C9D6]">
                  Send <span className="font-semibold text-white">{confirmPower}</span> command to
                  the HTPC now?
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      setConfirmPower(null);
                    }}
                    className="min-h-[56px] rounded-2xl bg-[#1A1D24] border border-white/[0.08] text-sm font-medium text-[#D8DEE9] hover:bg-[#232732]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic([20, 40, 20]);
                      sendMessage({ type: 'power', action: confirmPower });
                      setPowerOpen(false);
                      setConfirmPower(null);
                    }}
                    className={`min-h-[56px] rounded-2xl text-sm font-semibold text-white ${
                      confirmPower === 'shutdown'
                        ? 'bg-rose-600 hover:bg-rose-500'
                        : 'bg-[#4F8EF7] hover:bg-[#3E7EE8]'
                    }`}
                  >
                    Confirm
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {recentsOpen && (
        <RecentsSheet backendUrl={backendUrl} onClose={() => setRecentsOpen(false)} />
      )}
    </div>
  );
}
