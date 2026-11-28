import { AlertTriangle, Compass, Hand } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, ControlOutgoingMessage } from '../../types';
import { triggerHaptic } from '../../utils/haptics';

interface AirMouseSurfaceProps {
  sendMessage: (msg: ControlOutgoingMessage) => boolean;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onFallbackToTouchpad: () => void;
}

type PermissionState = 'unknown' | 'needs-prompt' | 'granted' | 'unavailable' | 'needs-https';

interface DeviceMotionConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function AirMouseSurface({
  sendMessage,
  settings,
  onUpdateSettings,
  onFallbackToTouchpad,
}: AirMouseSurfaceProps) {
  const [permissionState, setPermissionState] = useState<PermissionState>(() => {
    if (typeof window === 'undefined') return 'unavailable';
    if (!window.isSecureContext) return 'needs-https';
    if (!('DeviceMotionEvent' in window)) return 'unavailable';
    const dm = window.DeviceMotionEvent as unknown as DeviceMotionConstructorWithPermission;
    if (typeof dm?.requestPermission === 'function') return 'needs-prompt';
    return 'granted';
  });

  const [isHolding, setIsHolding] = useState(false);
  const [alwaysOn, setAlwaysOn] = useState(false);
  const [sensorVerified, setSensorVerified] = useState(false);

  const activeMoveRef = useRef(false);
  activeMoveRef.current = isHolding || alwaysOn;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const smoothRef = useRef({ vx: 0, vy: 0 });
  const accumRef = useRef({ x: 0, y: 0 });
  const lastSendTimeRef = useRef(0);
  const tiltBetaDegRef = useRef(35);
  const scrollLastYRef = useRef<number | null>(null);
  const scrollAccumRef = useRef(0);

  const requestMotionPermission = async () => {
    triggerHaptic(14);
    try {
      const dm = window.DeviceMotionEvent as unknown as DeviceMotionConstructorWithPermission;
      if (typeof dm?.requestPermission === 'function') {
        const res = await dm.requestPermission();
        if (res === 'granted') {
          setPermissionState('granted');
        } else {
          setPermissionState('unavailable');
        }
      } else {
        setPermissionState('granted');
      }
    } catch {
      setPermissionState('unavailable');
    }
  };

  useEffect(() => {
    if (permissionState !== 'granted') return;

    let sawValidData = false;
    const probeTimeout = window.setTimeout(() => {
      if (!sawValidData) {
        setPermissionState(window.isSecureContext ? 'unavailable' : 'needs-https');
      }
    }, 1800);

    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.beta === 'number' && Number.isFinite(e.beta)) {
        tiltBetaDegRef.current = Math.max(0, Math.min(90, e.beta));
      }
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      const rot = e.rotationRate;
      if (
        !rot ||
        (rot.alpha === null && rot.beta === null && rot.gamma === null)
      ) {
        return;
      }

      if (!sawValidData) {
        sawValidData = true;
        setSensorVerified(true);
        window.clearTimeout(probeTimeout);
      }

      if (!activeMoveRef.current) {
        smoothRef.current = { vx: 0, vy: 0 };
        return;
      }

      const alpha = rot.alpha ?? 0; // Z-axis (deg/s)
      const beta = rot.beta ?? 0; // X-axis pitch (deg/s)
      const gamma = rot.gamma ?? 0; // Y-axis (deg/s)

      // Blend yaw across flat (alpha) and vertical (gamma) hold angles
      const tiltRad = (tiltBetaDegRef.current * Math.PI) / 180;
      const rawYaw = alpha * Math.cos(tiltRad) + gamma * Math.sin(tiltRad);
      const rawPitch = beta;

      // Small dead-zone to eliminate resting gyroscope jitter
      const deadZone = 1.8;
      const yaw = Math.abs(rawYaw) < deadZone ? 0 : rawYaw - Math.sign(rawYaw) * deadZone;
      const pitch = Math.abs(rawPitch) < deadZone ? 0 : rawPitch - Math.sign(rawPitch) * deadZone;

      // Light exponential smoothing
      const k = 0.45;
      smoothRef.current.vx = smoothRef.current.vx * (1 - k) + -yaw * k;
      smoothRef.current.vy = smoothRef.current.vy * (1 - k) + -pitch * k;

      const scale = 0.22 * settingsRef.current.airMouseSensitivity;
      accumRef.current.x += smoothRef.current.vx * scale;
      accumRef.current.y += smoothRef.current.vy * scale;

      const now = performance.now();
      if (now - lastSendTimeRef.current >= 16) {
        const dx = Math.trunc(accumRef.current.x);
        const dy = Math.trunc(accumRef.current.y);
        if (dx !== 0 || dy !== 0) {
          accumRef.current.x -= dx;
          accumRef.current.y -= dy;
          lastSendTimeRef.current = now;
          sendMessage({ type: 'mouse_move', dx, dy });
        }
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);

    return () => {
      window.clearTimeout(probeTimeout);
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [permissionState, sendMessage]);

  const handleScrollStripDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    scrollLastYRef.current = e.clientY;
    scrollAccumRef.current = 0;
  }, []);

  const handleScrollStripMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (scrollLastYRef.current === null) return;
      e.preventDefault();
      const dy = e.clientY - scrollLastYRef.current;
      scrollLastYRef.current = e.clientY;
      const dirSign = settingsRef.current.naturalScrolling ? -1 : 1;
      scrollAccumRef.current += dy * 0.28 * settingsRef.current.scrollSpeed * dirSign;
      const outDy = Math.trunc(scrollAccumRef.current);
      if (outDy !== 0) {
        scrollAccumRef.current -= outDy;
        sendMessage({ type: 'scroll', dx: 0, dy: outDy });
      }
    },
    [sendMessage],
  );

  const handleScrollStripUp = useCallback(() => {
    scrollLastYRef.current = null;
  }, []);

  if (permissionState === 'needs-https' || permissionState === 'unavailable') {
    return (
      <div className="flex-1 min-h-[280px] rounded-3xl bg-[#12151C] border border-white/[0.08] p-6 flex flex-col items-center justify-center text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-xs">
          <h3 className="text-base font-semibold text-[#F2F4F8]">
            {permissionState === 'needs-https'
              ? 'Air Mouse requires HTTPS'
              : 'Motion sensor unavailable'}
          </h3>
          <p className="text-xs text-[#9AA3B5] leading-relaxed">
            {permissionState === 'needs-https'
              ? 'Browsers restrict gyroscope access to secure HTTPS origins. Open xlab-remote over HTTPS via Caddy or switch to Touchpad.'
              : 'This device or browser does not expose gyroscope rotationRate events.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(12);
            onFallbackToTouchpad();
          }}
          className="min-h-[48px] px-5 rounded-2xl bg-[#4F8EF7] text-white text-sm font-medium hover:bg-[#3F7FE8] active:scale-95 transition"
        >
          Use Touchpad
        </button>
      </div>
    );
  }

  if (permissionState === 'needs-prompt') {
    return (
      <div className="flex-1 min-h-[280px] rounded-3xl bg-[#12151C] border border-white/[0.08] p-6 flex flex-col items-center justify-center text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-[#4F8EF7]/15 text-[#4F8EF7] flex items-center justify-center">
          <Compass className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-xs">
          <h3 className="text-base font-semibold text-[#F2F4F8]">Motion sensor permission</h3>
          <p className="text-xs text-[#9AA3B5] leading-relaxed">
            Allow gyroscope access to steer the HTPC cursor by tilting and turning your phone.
          </p>
        </div>
        <button
          type="button"
          onClick={requestMotionPermission}
          className="min-h-[52px] px-6 rounded-2xl bg-[#4F8EF7] text-white text-sm font-semibold hover:bg-[#3F7FE8] active:scale-95 transition"
        >
          Enable motion sensor
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3">
      {/* Main Air Mouse Surface + Side Scroll Strip */}
      <div className="flex-1 min-h-[250px] grid grid-cols-12 gap-2.5">
        <div className="col-span-9 flex flex-col gap-2.5">
          {/* Hold to Move Button */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
              triggerHaptic(14);
              setIsHolding(true);
            }}
            onPointerUp={() => {
              setIsHolding(false);
              triggerHaptic(8);
            }}
            onPointerCancel={() => setIsHolding(false)}
            onContextMenu={(e) => e.preventDefault()}
            className={`flex-1 min-h-[150px] rounded-3xl border touch-none select-none flex flex-col items-center justify-center gap-2 transition-all ${
              activeMoveRef.current
                ? 'bg-[#192338] border-[#4F8EF7]/60 text-white shadow-[0_0_28px_rgba(79,142,247,0.2)]'
                : 'bg-[#12151C] border-white/[0.08] text-[#D8DEE9]'
            }`}
          >
            <Hand
              className={`w-7 h-7 ${activeMoveRef.current ? 'text-[#4F8EF7]' : 'text-[#8E98A8]'}`}
            />
            <span className="text-sm font-semibold">
              {alwaysOn ? 'Air mouse active' : isHolding ? 'Moving cursor…' : 'Hold to move'}
            </span>
            <span className="text-xs text-[#7B8496]">
              {sensorVerified ? 'Tilt & turn phone to steer' : 'Waiting for gyroscope…'}
            </span>
          </button>

          {/* Left & Right Click Buttons */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(14);
                sendMessage({ type: 'click', button: 'left', count: 1 });
              }}
              className="remote-key min-h-[64px] rounded-2xl bg-[#161922] border border-white/[0.08] text-sm font-semibold text-[#F2F4F8] hover:bg-[#1E222E]"
            >
              Left Click
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(16);
                sendMessage({ type: 'click', button: 'right', count: 1 });
              }}
              className="remote-key min-h-[64px] rounded-2xl bg-[#161922] border border-white/[0.08] text-sm font-semibold text-[#F2F4F8] hover:bg-[#1E222E]"
            >
              Right Click
            </button>
          </div>
        </div>

        {/* Vertical Scroll Strip */}
        <div
          onPointerDown={handleScrollStripDown}
          onPointerMove={handleScrollStripMove}
          onPointerUp={handleScrollStripUp}
          onPointerCancel={handleScrollStripUp}
          onContextMenu={(e) => e.preventDefault()}
          className="col-span-3 rounded-3xl bg-[#12151C] border border-white/[0.08] touch-none select-none overscroll-none flex flex-col items-center justify-center gap-2 text-[#7B8496] active:border-[#4F8EF7]/50 active:text-[#4F8EF7]"
          aria-label="Vertical scroll strip"
        >
          <span className="text-[11px] font-medium rotate-90 whitespace-nowrap tracking-wide">
            Scroll strip
          </span>
        </div>
      </div>

      {/* Always On Toggle + Sensitivity */}
      <div className="p-3.5 rounded-2xl bg-[#13161D] border border-white/[0.07] space-y-3">
        <label className="flex items-center justify-between min-h-[36px] cursor-pointer">
          <span className="text-xs font-medium text-[#E5E9F0]">Always on (move without holding)</span>
          <input
            type="checkbox"
            checked={alwaysOn}
            onChange={(e) => {
              triggerHaptic(12);
              setAlwaysOn(e.target.checked);
            }}
            className="w-4 h-4 accent-[#4F8EF7] rounded cursor-pointer"
          />
        </label>

        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="text-[#D8DEE9] font-medium">Sensitivity</span>
            <span className="font-mono-tabular text-[#8E98A8]">
              {settings.airMouseSensitivity.toFixed(1)}×
            </span>
          </div>
          <input
            type="range"
            min={0.4}
            max={3.0}
            step={0.1}
            value={settings.airMouseSensitivity}
            onChange={(e) =>
              onUpdateSettings({
                ...settings,
                airMouseSensitivity: parseFloat(e.target.value),
              })
            }
            className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
}
