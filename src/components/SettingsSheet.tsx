import { Download, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { AppSettings } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { DEFAULT_SETTINGS } from '../utils/storage';
import { WakeSetup } from './WakeSetup';
import { DeviceWake } from './DeviceWake';
import { UpdateSection } from './UpdateSection';

interface SettingsSheetProps {
  deviceId?: string;
  canWake: boolean;
  /** TV whose router setup the others share (null = no wake gateway) */
  wakeRouterDevice?: string | null;
  wakeRouterName?: string;
  isOpen: boolean;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onReconnect: () => void;
  onClose: () => void;
}

export function SettingsSheet({
  deviceId,
  canWake,
  wakeRouterDevice,
  wakeRouterName,
  isOpen,
  settings,
  onUpdateSettings,
  onReconnect,
  onClose,
}: SettingsSheetProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [urlDraft, setUrlDraft] = useState(settings.backendUrl);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (!isOpen) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onUpdateSettings({ ...settings, [key]: value });
  };

  const handleSaveUrl = () => {
    triggerHaptic(14);
    onUpdateSettings({ ...settings, backendUrl: urlDraft.trim() });
    onReconnect();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          triggerHaptic(8);
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] shadow-2xl overflow-hidden">
        <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto mt-3 mb-1 sm:hidden" />

        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#F2F4F8]">Settings</h2>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onClose();
            }}
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white hover:bg-white/[0.06]"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!deviceId && (
            <div className="space-y-2">
              <label htmlFor="backend-url-input" className="block text-sm font-medium text-[#D8DEE9]">
                Backend URL
              </label>
              <div className="flex gap-2">
                <input
                  id="backend-url-input"
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="Same origin (relative)"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 h-12 px-3.5 rounded-xl bg-[#0B0C10] border border-white/[0.1] text-sm text-white placeholder-[#5B6373] font-mono-tabular focus:outline-none focus:border-[#4F8EF7]"
                />
                <button
                  type="button"
                  onClick={handleSaveUrl}
                  className="min-h-[48px] px-4 rounded-xl bg-[#4F8EF7] text-white text-sm font-medium hover:bg-[#3F7FE8] active:scale-95 transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-4 h-4" />
                  Apply
                </button>
              </div>
              <p className="text-xs text-[#7B8496]">
                Leave empty to use relative URLs on the current origin (recommended behind Caddy).
              </p>
            </div>
          )}

          {/* Haptics & Natural Scrolling toggles */}
          <div className="space-y-3">
            <label className="flex items-center justify-between min-h-[48px] cursor-pointer">
              <div>
                <div className="text-sm font-medium text-[#E5E9F0]">Haptic feedback</div>
                <div className="text-xs text-[#7B8496]">Vibrate on button presses and gestures</div>
              </div>
              <input
                type="checkbox"
                checked={settings.hapticsEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  update('hapticsEnabled', checked);
                  if (checked && typeof navigator.vibrate === 'function') {
                    navigator.vibrate(14);
                  }
                }}
                className="w-5 h-5 accent-[#4F8EF7] rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between min-h-[48px] cursor-pointer">
              <div>
                <div className="text-sm font-medium text-[#E5E9F0]">Natural scrolling</div>
                <div className="text-xs text-[#7B8496]">Content follows finger movement direction</div>
              </div>
              <input
                type="checkbox"
                checked={settings.naturalScrolling}
                onChange={(e) => {
                  triggerHaptic(10);
                  update('naturalScrolling', e.target.checked);
                }}
                className="w-5 h-5 accent-[#4F8EF7] rounded cursor-pointer"
              />
            </label>
          </div>

          <div className="h-px bg-white/[0.06]" />

          {/* Sliders */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#E5E9F0]">Cursor speed</span>
                <span className="font-mono-tabular text-xs text-[#9AA3B5]">
                  {settings.cursorSpeed.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.8}
                step={0.1}
                value={settings.cursorSpeed}
                onChange={(e) => update('cursorSpeed', parseFloat(e.target.value))}
                className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#E5E9F0]">Scroll speed</span>
                <span className="font-mono-tabular text-xs text-[#9AA3B5]">
                  {settings.scrollSpeed.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.5}
                step={0.1}
                value={settings.scrollSpeed}
                onChange={(e) => update('scrollSpeed', parseFloat(e.target.value))}
                className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#E5E9F0]">Air mouse sensitivity</span>
                <span className="font-mono-tabular text-xs text-[#9AA3B5]">
                  {settings.airMouseSensitivity.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={0.4}
                max={3.0}
                step={0.1}
                value={settings.airMouseSensitivity}
                onChange={(e) => update('airMouseSensitivity', parseFloat(e.target.value))}
                className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#E5E9F0]">Terminal font size</span>
                <span className="font-mono-tabular text-xs text-[#9AA3B5]">
                  {settings.terminalFontSize}px
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={22}
                step={1}
                value={settings.terminalFontSize}
                onChange={(e) => update('terminalFontSize', parseInt(e.target.value, 10))}
                className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
              />
            </div>
          </div>

          <div className="h-px bg-white/[0.06]" />

          {/* Terminal keyboard (same Dev Keyboard as xlab-bash) */}
          <div className="space-y-3">
            <div>
              <div className="text-sm font-medium text-[#E5E9F0]">Terminal keyboard</div>
              <div className="text-xs text-[#7B8496]">
                Dev keyboard is built in and keeps the Android keyboard away
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'dev', label: 'Dev keyboard' },
                  { value: 'native', label: 'Phone keyboard' },
                  { value: 'hidden', label: 'Hidden' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    update('keyboardMode', opt.value);
                  }}
                  className={`min-h-[44px] rounded-xl border text-xs font-medium transition ${
                    settings.keyboardMode === opt.value
                      ? 'bg-[#1D2433] border-[#4F8EF7]/60 text-white'
                      : 'bg-[#14171E] border-white/[0.07] text-[#A8B1C2]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-[#E5E9F0]">Dev keyboard height</span>
                <span className="font-mono-tabular text-xs text-[#9AA3B5]">{settings.keyboardHeight}px</span>
              </div>
              <input
                type="range"
                min={200}
                max={400}
                step={4}
                value={settings.keyboardHeight}
                onChange={(e) => update('keyboardHeight', parseInt(e.target.value, 10))}
                className="w-full h-2 accent-[#4F8EF7] cursor-pointer"
              />
            </div>

            <label className="flex items-center justify-between min-h-[48px] cursor-pointer">
              <div>
                <div className="text-sm font-medium text-[#E5E9F0]">Key preview</div>
                <div className="text-xs text-[#7B8496]">Show the pressed key above your finger</div>
              </div>
              <input
                type="checkbox"
                checked={settings.showKeyPreview}
                onChange={(e) => update('showKeyPreview', e.target.checked)}
                className="w-5 h-5 accent-[#4F8EF7] rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between min-h-[48px] cursor-pointer">
              <div>
                <div className="text-sm font-medium text-[#E5E9F0]">Snippets above keyboard</div>
                <div className="text-xs text-[#7B8496]">A swipeable row of your snippets (tap runs one)</div>
              </div>
              <input
                type="checkbox"
                checked={settings.showSnippets}
                onChange={(e) => update('showSnippets', e.target.checked)}
                className="w-5 h-5 accent-[#4F8EF7] rounded cursor-pointer"
              />
            </label>
          </div>

          <div className="h-px bg-white/[0.06]" />

          <UpdateSection backendUrl={settings.backendUrl} />
          {canWake && <WakeSetup deviceId={deviceId} />}
          {!canWake && deviceId && wakeRouterDevice && (
            <DeviceWake deviceId={deviceId} routerDeviceName={wakeRouterName} />
          )}

          {/* PWA Install Action */}
          {!isInstalled && (isInstallable || isIOS) && (
            <>
              <div className="h-px bg-white/[0.06]" />
              <div className="space-y-2">
                {isInstallable && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(14);
                      void install();
                    }}
                    className="w-full min-h-[52px] rounded-2xl bg-[#1D2433] border border-[#4F8EF7]/40 text-[#E5E9F0] text-sm font-medium flex items-center justify-center gap-2 hover:bg-[#242D40] active:scale-[0.98] transition"
                  >
                    <Download className="w-4 h-4 text-[#4F8EF7]" />
                    Install xlab-remote App
                  </button>
                )}

                {isIOS && !isInstallable && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(10);
                        setShowIOSGuide((v) => !v);
                      }}
                      className="w-full min-h-[52px] rounded-2xl bg-[#1A1D24] border border-white/[0.08] text-[#E5E9F0] text-sm font-medium flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4 text-[#4F8EF7]" />
                      Install on iPhone / iPad
                    </button>
                    {showIOSGuide && (
                      <div className="p-3.5 rounded-xl bg-[#0B0C10] border border-white/[0.07] text-xs text-[#A3ACBE] space-y-1">
                        <p>1. Tap the Share icon in Safari&apos;s toolbar.</p>
                        <p>2. Scroll down and tap Add to Home Screen.</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          <div className="pt-1 pb-2 flex justify-end">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(12);
                setUrlDraft(DEFAULT_SETTINGS.backendUrl);
                onUpdateSettings(DEFAULT_SETTINGS);
                onReconnect();
              }}
              className="min-h-[44px] px-4 rounded-xl text-xs font-medium text-[#8E98A8] hover:text-white hover:bg-white/[0.05] transition"
            >
              Reset defaults
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
