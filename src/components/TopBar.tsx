import { Settings } from 'lucide-react';
import type { ConnectionState } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface TopBarProps {
  deviceName: string;
  connectionState: ConnectionState;
  onOpenSettings: () => void;
  onReconnect: () => void;
}

const STATE_CONFIG: Record<
  ConnectionState,
  { dotClass: string; label: string; textClass: string }
> = {
  connected: {
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]',
    label: 'Connected',
    textClass: 'text-emerald-400',
  },
  reconnecting: {
    dotClass: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]',
    label: 'Reconnecting',
    textClass: 'text-amber-400',
  },
  offline: {
    dotClass: 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.65)]',
    label: 'Offline',
    textClass: 'text-rose-400',
  },
};

export function TopBar({
  deviceName,
  connectionState,
  onOpenSettings,
  onReconnect,
}: TopBarProps) {
  const cfg = STATE_CONFIG[connectionState];

  return (
    <header className="sticky top-0 z-30 shrink-0 h-14 px-4 bg-[#090A0D]/90 backdrop-blur-md border-b border-white/[0.06] flex items-center justify-between gap-4">
      <div className="min-w-0 flex items-center gap-3">
        <span className="text-[15px] font-semibold tracking-tight text-[#F2F4F8] truncate max-w-[160px] sm:max-w-[260px]">
          {deviceName}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(10);
            onReconnect();
          }}
          title="Tap to reconnect"
          className="min-h-[40px] px-2.5 flex items-center gap-2 rounded-xl hover:bg-white/[0.05] active:scale-[0.97] transition whitespace-nowrap shrink-0"
          aria-label={`Connection status: ${cfg.label}. Tap to reconnect`}
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${cfg.dotClass}`} aria-hidden="true" />
          <span className={`text-xs font-medium ${cfg.textClass}`}>{cfg.label}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic(10);
            onOpenSettings();
          }}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#9AA3B5] hover:text-white hover:bg-white/[0.06] active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F8EF7]"
          aria-label="Open settings"
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>
    </header>
  );
}
