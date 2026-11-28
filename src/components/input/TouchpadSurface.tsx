import { HelpCircle, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, ControlOutgoingMessage } from '../../types';
import { triggerHaptic } from '../../utils/haptics';

interface TouchpadSurfaceProps {
  sendMessage: (msg: ControlOutgoingMessage) => boolean;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
}

interface PointerInfo {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  maxMove: number;
  startTime: number;
}

interface TouchRipple {
  id: number;
  x: number;
  y: number;
}

const GESTURE_LIST = [
  { gesture: '1-finger drag', action: 'Move cursor (with pointer acceleration)' },
  { gesture: '1-finger tap', action: 'Left click' },
  { gesture: '1-finger double tap', action: 'Double click' },
  { gesture: 'Double tap + hold & drag', action: 'Click-and-drag (drag windows / sliders)' },
  { gesture: '1-finger long press', action: 'Right click' },
  { gesture: '2-finger tap', action: 'Right click' },
  { gesture: '2-finger drag', action: 'Scroll vertically or horizontally (with momentum)' },
  { gesture: '2-finger pinch', action: 'Zoom in / out' },
  { gesture: '3-finger tap', action: 'Middle click' },
  { gesture: '3-finger swipe ← / →', action: 'Switch apps (Alt+Shift+Tab / Alt+Tab)' },
  { gesture: '3-finger swipe ↑ / ↓', action: 'Home / Minimize window' },
];

export function TouchpadSurface({
  sendMessage,
  settings,
  onUpdateSettings,
}: TouchpadSurfaceProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [ripples, setRipples] = useState<TouchRipple[]>([]);
  const [isDragLocked, setIsDragLocked] = useState(false);
  const [showCheatSheet, setShowCheatSheet] = useState(false);
  const [showQuickSettings, setShowQuickSettings] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const pointersRef = useRef<Map<number, PointerInfo>>(new Map());
  const maxPointersRef = useRef(0);
  const gestureStartTimeRef = useRef(0);

  // Fractional accumulators for smooth precision movement & scrolling
  const moveAccumRef = useRef({ x: 0, y: 0, lastTime: 0 });
  const scrollAccumRef = useRef({ x: 0, y: 0 });
  const scrollVelRef = useRef({ vx: 0, vy: 0, lastTime: 0 });
  const momentumRafRef = useRef<number | null>(null);

  // 1-finger tap / double-tap-drag / long-press timers & states
  const longPressTimerRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdDragTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const secondTapPendingRef = useRef(false);
  const dragLockedRef = useRef(false);

  // 2-finger pinch & scroll state
  const prevPinchDistRef = useRef<number | null>(null);
  const prevTwoMidRef = useRef<{ x: number; y: number } | null>(null);
  const twoFingerActionTakenRef = useRef(false);

  // 3-finger swipe state
  const threeStartCentroidRef = useRef<{ x: number; y: number } | null>(null);
  const threeSwipeFiredRef = useRef(false);

  const rippleIdRef = useRef(0);

  const addRipple = useCallback((clientX: number, clientY: number) => {
    const el = surfaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const id = ++rippleIdRef.current;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    setRipples((prev) => [...prev.slice(-6), { id, x, y }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 420);
  }, []);

  const stopMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) {
      window.cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
  }, []);

  const clearOneFingerTimers = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (holdDragTimerRef.current !== null) {
      window.clearTimeout(holdDragTimerRef.current);
      holdDragTimerRef.current = null;
    }
  }, []);

  const clearSingleTapTimer = useCallback(() => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  const releaseDragLock = useCallback(() => {
    if (dragLockedRef.current) {
      dragLockedRef.current = false;
      setIsDragLocked(false);
      sendMessage({ type: 'mouse_button', button: 'left', action: 'up' });
      triggerHaptic(10);
    }
  }, [sendMessage]);

  useEffect(() => {
    return () => {
      stopMomentum();
      clearOneFingerTimers();
      clearSingleTapTimer();
    };
  }, [stopMomentum, clearOneFingerTimers, clearSingleTapTimer]);

  const startMomentum = useCallback(() => {
    stopMomentum();
    let { vx, vy } = scrollVelRef.current;
    if (Math.hypot(vx, vy) < 0.25) return;

    const step = () => {
      vx *= 0.91;
      vy *= 0.91;
      if (Math.hypot(vx, vy) < 0.12) {
        momentumRafRef.current = null;
        return;
      }

      const dirSign = settingsRef.current.naturalScrolling ? -1 : 1;
      scrollAccumRef.current.x += vx * 0.65 * settingsRef.current.scrollSpeed * dirSign;
      scrollAccumRef.current.y += vy * 0.65 * settingsRef.current.scrollSpeed * dirSign;

      const idx = Math.trunc(scrollAccumRef.current.x);
      const idy = Math.trunc(scrollAccumRef.current.y);
      if (idx !== 0 || idy !== 0) {
        scrollAccumRef.current.x -= idx;
        scrollAccumRef.current.y -= idy;
        sendMessage({ type: 'scroll', dx: idx, dy: idy });
      }

      momentumRafRef.current = window.requestAnimationFrame(step);
    };

    momentumRafRef.current = window.requestAnimationFrame(step);
  }, [sendMessage, stopMomentum]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore button clicks inside the touchpad overlay (like '?' or settings)
    if ((e.target as HTMLElement).closest('button')) return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }

    stopMomentum();
    addRipple(e.clientX, e.clientY);

    const now = performance.now();
    const map = pointersRef.current;

    if (map.size === 0) {
      maxPointersRef.current = 0;
      gestureStartTimeRef.current = now;
      longPressFiredRef.current = false;
      twoFingerActionTakenRef.current = false;
      threeSwipeFiredRef.current = false;
      moveAccumRef.current = { x: 0, y: 0, lastTime: now };
      scrollAccumRef.current = { x: 0, y: 0 };
      scrollVelRef.current = { vx: 0, vy: 0, lastTime: now };
    }

    map.set(e.pointerId, {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      maxMove: 0,
      startTime: now,
    });

    maxPointersRef.current = Math.max(maxPointersRef.current, map.size);

    if (map.size === 1) {
      const prevTap = lastTapRef.current;
      const isSecondTap =
        prevTap !== null &&
        now - prevTap.time <= 270 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) <= 48;

      if (isSecondTap) {
        clearSingleTapTimer();
        secondTapPendingRef.current = true;
        // If held past 165ms, transition cleanly into click-and-drag
        holdDragTimerRef.current = window.setTimeout(() => {
          if (secondTapPendingRef.current && pointersRef.current.size === 1 && !dragLockedRef.current) {
            secondTapPendingRef.current = false;
            dragLockedRef.current = true;
            setIsDragLocked(true);
            triggerHaptic(18);
            sendMessage({ type: 'mouse_button', button: 'left', action: 'down' });
          }
        }, 165);
      } else {
        secondTapPendingRef.current = false;
        longPressTimerRef.current = window.setTimeout(() => {
          const only = Array.from(pointersRef.current.values())[0];
          if (only && pointersRef.current.size === 1 && only.maxMove < 9 && !dragLockedRef.current) {
            longPressFiredRef.current = true;
            triggerHaptic([18, 30, 18]);
            addRipple(only.lastX, only.lastY);
            sendMessage({ type: 'click', button: 'right', count: 1 });
          }
        }, 500);
      }
    } else if (map.size === 2) {
      clearOneFingerTimers();
      clearSingleTapTimer();
      secondTapPendingRef.current = false;
      releaseDragLock();

      const [p1, p2] = Array.from(map.values());
      prevPinchDistRef.current = Math.hypot(p2.lastX - p1.lastX, p2.lastY - p1.lastY);
      prevTwoMidRef.current = {
        x: (p1.lastX + p2.lastX) / 2,
        y: (p1.lastY + p2.lastY) / 2,
      };
    } else if (map.size === 3) {
      clearOneFingerTimers();
      clearSingleTapTimer();
      secondTapPendingRef.current = false;
      releaseDragLock();

      const pts = Array.from(map.values());
      threeStartCentroidRef.current = {
        x: (pts[0].lastX + pts[1].lastX + pts[2].lastX) / 3,
        y: (pts[0].lastY + pts[1].lastY + pts[2].lastY) / 3,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const map = pointersRef.current;
    const p = map.get(e.pointerId);
    if (!p) return;

    e.preventDefault();
    const now = performance.now();
    const dx = e.clientX - p.lastX;
    const dy = e.clientY - p.lastY;
    p.lastX = e.clientX;
    p.lastY = e.clientY;
    p.maxMove = Math.max(p.maxMove, Math.hypot(e.clientX - p.startX, e.clientY - p.startY));

    if (map.size === 1 && maxPointersRef.current === 1) {
      if (p.maxMove >= 8) {
        if (longPressTimerRef.current !== null) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      }

      // If in second-tap candidate and finger starts moving, immediately lock left mouse button down for drag-and-drop!
      if (secondTapPendingRef.current && p.maxMove >= 6 && !dragLockedRef.current) {
        if (holdDragTimerRef.current !== null) {
          window.clearTimeout(holdDragTimerRef.current);
          holdDragTimerRef.current = null;
        }
        secondTapPendingRef.current = false;
        dragLockedRef.current = true;
        setIsDragLocked(true);
        triggerHaptic(18);
        sendMessage({ type: 'mouse_button', button: 'left', action: 'down' });
      }

      if (!longPressFiredRef.current && p.maxMove >= 3) {
        const dt = Math.max(4, now - moveAccumRef.current.lastTime);
        moveAccumRef.current.lastTime = now;
        const speed = Math.hypot(dx, dy) / dt; // px/ms
        const accel = (0.88 + Math.min(2.7, Math.pow(speed * 1.15, 1.35) * 1.65)) * settingsRef.current.cursorSpeed;

        moveAccumRef.current.x += dx * accel;
        moveAccumRef.current.y += dy * accel;

        const outX = Math.trunc(moveAccumRef.current.x);
        const outY = Math.trunc(moveAccumRef.current.y);

        if (outX !== 0 || outY !== 0) {
          moveAccumRef.current.x -= outX;
          moveAccumRef.current.y -= outY;
          sendMessage({ type: 'mouse_move', dx: outX, dy: outY });
        }
      }
    } else if (map.size === 2 && maxPointersRef.current === 2) {
      const [p1, p2] = Array.from(map.values());
      const curDist = Math.hypot(p2.lastX - p1.lastX, p2.lastY - p1.lastY);
      const curMid = {
        x: (p1.lastX + p2.lastX) / 2,
        y: (p1.lastY + p2.lastY) / 2,
      };

      if (prevPinchDistRef.current !== null) {
        const pinchDelta = curDist - prevPinchDistRef.current;
        if (Math.abs(pinchDelta) >= 28) {
          twoFingerActionTakenRef.current = true;
          prevPinchDistRef.current = curDist;
          triggerHaptic(10);
          sendMessage({ type: 'zoom', direction: pinchDelta > 0 ? 'in' : 'out' });
        }
      }

      if (prevTwoMidRef.current) {
        const mdx = curMid.x - prevTwoMidRef.current.x;
        const mdy = curMid.y - prevTwoMidRef.current.y;
        prevTwoMidRef.current = curMid;

        if (Math.hypot(mdx, mdy) >= 1) {
          twoFingerActionTakenRef.current = true;
          const dt = Math.max(6, now - scrollVelRef.current.lastTime);
          scrollVelRef.current.lastTime = now;
          scrollVelRef.current.vx = (mdx / dt) * 14;
          scrollVelRef.current.vy = (mdy / dt) * 14;

          const dirSign = settingsRef.current.naturalScrolling ? -1 : 1;
          scrollAccumRef.current.x += mdx * 0.28 * settingsRef.current.scrollSpeed * dirSign;
          scrollAccumRef.current.y += mdy * 0.28 * settingsRef.current.scrollSpeed * dirSign;

          const sx = Math.trunc(scrollAccumRef.current.x);
          const sy = Math.trunc(scrollAccumRef.current.y);
          if (sx !== 0 || sy !== 0) {
            scrollAccumRef.current.x -= sx;
            scrollAccumRef.current.y -= sy;
            sendMessage({ type: 'scroll', dx: sx, dy: sy });
          }
        }
      }
    } else if (map.size === 3 && threeStartCentroidRef.current && !threeSwipeFiredRef.current) {
      const pts = Array.from(map.values());
      const cx = (pts[0].lastX + pts[1].lastX + pts[2].lastX) / 3;
      const cy = (pts[0].lastY + pts[1].lastY + pts[2].lastY) / 3;
      const cdx = cx - threeStartCentroidRef.current.x;
      const cdy = cy - threeStartCentroidRef.current.y;

      if (Math.hypot(cdx, cdy) >= 48) {
        threeSwipeFiredRef.current = true;
        triggerHaptic([14, 22, 14]);
        if (Math.abs(cdx) > Math.abs(cdy)) {
          sendMessage({
            type: 'combo',
            keys: cdx > 0 ? ['alt', 'tab'] : ['alt', 'shift', 'tab'],
          });
        } else if (cdy < 0) {
          sendMessage({ type: 'key', key: 'home' });
        } else {
          sendMessage({ type: 'window', action: 'minimize' });
        }
      }
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const map = pointersRef.current;
    const p = map.get(e.pointerId);
    if (!p) return;

    const now = performance.now();
    map.delete(e.pointerId);

    if (map.size > 0) {
      return;
    }

    // All fingers lifted
    clearOneFingerTimers();
    const totalDuration = now - gestureStartTimeRef.current;
    const maxP = maxPointersRef.current;

    if (dragLockedRef.current) {
      releaseDragLock();
      lastTapRef.current = null;
      secondTapPendingRef.current = false;
      return;
    }

    if (maxP === 1) {
      if (secondTapPendingRef.current) {
        secondTapPendingRef.current = false;
        lastTapRef.current = null;
        if (p.maxMove < 10 && totalDuration < 260) {
          triggerHaptic([12, 24, 12]);
          addRipple(p.lastX, p.lastY);
          sendMessage({ type: 'click', button: 'left', count: 2 });
        }
      } else if (!longPressFiredRef.current && p.maxMove < 9 && totalDuration < 220 && e.type === 'pointerup') {
        lastTapRef.current = { time: now, x: p.lastX, y: p.lastY };
        const tapX = p.lastX;
        const tapY = p.lastY;
        clearSingleTapTimer();
        singleTapTimerRef.current = window.setTimeout(() => {
          triggerHaptic(12);
          addRipple(tapX, tapY);
          sendMessage({ type: 'click', button: 'left', count: 1 });
          lastTapRef.current = null;
        }, 210);
      }
    } else if (maxP === 2) {
      prevPinchDistRef.current = null;
      prevTwoMidRef.current = null;
      if (!twoFingerActionTakenRef.current && totalDuration < 270 && p.maxMove < 14 && e.type === 'pointerup') {
        triggerHaptic(16);
        addRipple(p.lastX, p.lastY);
        sendMessage({ type: 'click', button: 'right', count: 1 });
      } else {
        startMomentum();
      }
    } else if (maxP === 3) {
      threeStartCentroidRef.current = null;
      if (!threeSwipeFiredRef.current && totalDuration < 280 && p.maxMove < 16 && e.type === 'pointerup') {
        triggerHaptic(16);
        addRipple(p.lastX, p.lastY);
        sendMessage({ type: 'click', button: 'middle', count: 1 });
      }
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3">
      {/* Main Touchpad Surface */}
      <div
        ref={surfaceRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onContextMenu={(e) => e.preventDefault()}
        className={`relative flex-1 min-h-[280px] sm:min-h-[340px] w-full rounded-3xl bg-[#12151C] border transition-colors touch-none select-none overscroll-none overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ${
          isDragLocked ? 'border-[#4F8EF7]/60 bg-[#151A25]' : 'border-white/[0.08]'
        }`}
        aria-label="Touchpad area"
      >
        {/* Subtle micro-grid texture */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, #ffffff 1px, transparent 0)',
            backgroundSize: '24px 24px',
          }}
        />

        {/* Center subtle hint */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
          <span className="text-xs font-medium text-[#5E6778]">
            {isDragLocked ? 'Dragging — lift finger to drop' : 'Touchpad'}
          </span>
        </div>

        {/* Touch ripples */}
        {ripples.map((r) => (
          <span
            key={r.id}
            className="pointer-events-none absolute w-14 h-14 rounded-full border border-[#4F8EF7]/70 bg-[#4F8EF7]/20 animate-touch-ripple"
            style={{ left: r.x, top: r.y }}
          />
        ))}

        {/* Top-right corner controls: Quick settings & Gesture cheat sheet */}
        <div className="absolute top-3 right-3 flex items-center gap-2 z-10">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setShowQuickSettings((v) => !v);
            }}
            className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center transition ${
              showQuickSettings
                ? 'bg-[#4F8EF7]/20 border-[#4F8EF7]/50 text-[#7CB0FF]'
                : 'bg-[#0C0E13]/85 border-white/[0.08] text-[#9AA3B5] hover:text-white'
            }`}
            aria-label="Touchpad speed settings"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setShowCheatSheet(true);
            }}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#0C0E13]/85 border border-white/[0.08] text-[#9AA3B5] hover:text-white flex items-center justify-center transition"
            aria-label="Open gesture cheat sheet"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inline Touchpad Speed & Natural Scroll Controls */}
      {showQuickSettings && (
        <div className="p-4 rounded-2xl bg-[#13161D] border border-white/[0.08] space-y-3.5">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#D8DEE9] font-medium">Cursor speed</span>
              <span className="font-mono-tabular text-[#8E98A8]">
                {settings.cursorSpeed.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={0.4}
              max={2.8}
              step={0.1}
              value={settings.cursorSpeed}
              onChange={(e) =>
                onUpdateSettings({ ...settings, cursorSpeed: parseFloat(e.target.value) })
              }
              className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#D8DEE9] font-medium">Scroll speed</span>
              <span className="font-mono-tabular text-[#8E98A8]">
                {settings.scrollSpeed.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={0.4}
              max={2.5}
              step={0.1}
              value={settings.scrollSpeed}
              onChange={(e) =>
                onUpdateSettings({ ...settings, scrollSpeed: parseFloat(e.target.value) })
              }
              className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
            />
          </div>

          <label className="flex items-center justify-between pt-1 cursor-pointer">
            <span className="text-xs font-medium text-[#D8DEE9]">Natural scrolling</span>
            <input
              type="checkbox"
              checked={settings.naturalScrolling}
              onChange={(e) => {
                triggerHaptic(10);
                onUpdateSettings({ ...settings, naturalScrolling: e.target.checked });
              }}
              className="w-4 h-4 accent-[#4F8EF7] rounded cursor-pointer"
            />
          </label>
        </div>
      )}

      {/* Gesture Cheat Sheet Modal */}
      {showCheatSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Touchpad gestures"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              triggerHaptic(8);
              setShowCheatSheet(false);
            }
          }}
        >
          <div className="w-full sm:max-w-md max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] shadow-2xl overflow-hidden">
            <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto mt-3 mb-1 sm:hidden" />
            <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F2F4F8]">Touchpad gestures</h3>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setShowCheatSheet(false);
                }}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white"
                aria-label="Close cheat sheet"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3 divide-y divide-white/[0.06]">
              {GESTURE_LIST.map((item) => (
                <div key={item.gesture} className="py-3 flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-[#E5E9F0]">{item.gesture}</span>
                  <span className="text-xs text-[#8E98A8]">{item.action}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
