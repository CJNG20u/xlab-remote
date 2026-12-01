import { Check, X } from 'lucide-react';
import type { Device } from '../types';

interface DeviceSheetProps {
  devices: Device[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function DeviceSheet({ devices, selectedId, onSelect, onClose }: DeviceSheetProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="devices-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] shadow-2xl overflow-hidden">
        <div className="px-5 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <h2 id="devices-title" className="text-base font-semibold">TVs</h2>
          <button
            type="button"
            autoFocus
            className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white hover:bg-white/[0.06]"
            aria-label="Close TV list"
            onClick={onClose}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <ul className="overflow-y-auto p-3">
          {devices.map((device) => (
            <li key={device.id}>
              <button
                type="button"
                className="w-full min-h-12 rounded-xl px-3 flex items-center gap-3 text-left hover:bg-white/[0.06] aria-pressed:bg-white/[0.06]"
                aria-pressed={device.id === selectedId}
                onClick={() => onSelect(device.id)}
              >
                <span
                  role="img"
                  aria-label={device.online ? 'Online' : 'Offline'}
                  className={`w-2.5 h-2.5 shrink-0 rounded-full ${device.online ? 'bg-emerald-400' : 'bg-rose-500'}`}
                />
                <span className="flex-1 truncate">{device.name}</span>
                {device.id === selectedId && <Check className="w-4 h-4 shrink-0 text-[#4F8EF7]" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
