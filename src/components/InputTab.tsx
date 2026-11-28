import { ClipboardCopy, ClipboardPaste, Keyboard, Send, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { getApiUrl } from '../config';
import type { AppSettings, ControlOutgoingMessage } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { AirMouseSurface } from './input/AirMouseSurface';
import { TouchpadSurface } from './input/TouchpadSurface';

interface InputTabProps {
  sendMessage: (msg: ControlOutgoingMessage) => boolean;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
}

type InputMode = 'touchpad' | 'airmouse';

const SHORTCUTS: { label: string; msg: ControlOutgoingMessage }[] = [
  { label: 'Copy', msg: { type: 'combo', keys: ['ctrl', 'c'] } },
  { label: 'Paste', msg: { type: 'combo', keys: ['ctrl', 'v'] } },
  { label: 'Cut', msg: { type: 'combo', keys: ['ctrl', 'x'] } },
  { label: 'Select all', msg: { type: 'combo', keys: ['ctrl', 'a'] } },
  { label: 'Tab', msg: { type: 'key', key: 'tab' } },
  { label: 'Esc', msg: { type: 'key', key: 'esc' } },
  { label: 'Alt+Tab', msg: { type: 'combo', keys: ['alt', 'tab'] } },
];

export function InputTab({ sendMessage, settings, onUpdateSettings }: InputTabProps) {
  const [mode, setMode] = useState<InputMode>('touchpad');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [typedBuffer, setTypedBuffer] = useState('');
  const lastSentValueRef = useRef('');
  const keyboardInputRef = useRef<HTMLInputElement | null>(null);

  const [clipboardOpen, setClipboardOpen] = useState(false);
  const [tvClipboard, setTvClipboard] = useState('');
  const [sendClipboardDraft, setSendClipboardDraft] = useState('');
  const [clipboardFeedback, setClipboardFeedback] = useState<string | null>(null);
  const [clipboardLoading, setClipboardLoading] = useState(false);

  const showNotice = (msg: string) => {
    setClipboardFeedback(msg);
    window.setTimeout(() => {
      setClipboardFeedback((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const handleLiveTextChange = (nextValue: string) => {
    const prev = lastSentValueRef.current;

    if (nextValue.startsWith(prev)) {
      const added = nextValue.slice(prev.length);
      if (added) {
        sendMessage({ type: 'text', text: added });
      }
    } else if (prev.startsWith(nextValue)) {
      const removedCount = prev.length - nextValue.length;
      for (let i = 0; i < removedCount; i += 1) {
        sendMessage({ type: 'key', key: 'backspace' });
      }
    } else if (nextValue.length > 0) {
      // Composition replacement: erase previous suffix and send new text
      for (let i = 0; i < prev.length; i += 1) {
        sendMessage({ type: 'key', key: 'backspace' });
      }
      sendMessage({ type: 'text', text: nextValue });
    }

    lastSentValueRef.current = nextValue;
    setTypedBuffer(nextValue);
  };

  const handleLiveKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerHaptic(12);
      sendMessage({ type: 'key', key: 'enter' });
      lastSentValueRef.current = '';
      setTypedBuffer('');
    } else if (e.key === 'Backspace' && lastSentValueRef.current === '') {
      e.preventDefault();
      triggerHaptic(10);
      sendMessage({ type: 'key', key: 'backspace' });
    }
  };

  const handleGetTvClipboard = async () => {
    triggerHaptic(12);
    setClipboardLoading(true);
    try {
      const res = await fetch(getApiUrl('/api/clipboard', settings.backendUrl));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { text?: string };
      setTvClipboard(typeof data.text === 'string' ? data.text : '');
      showNotice('Fetched TV clipboard');
    } catch {
      showNotice('Failed to read TV clipboard');
    } finally {
      setClipboardLoading(false);
    }
  };

  const handleCopyTvToPhone = async () => {
    triggerHaptic(12);
    try {
      await navigator.clipboard.writeText(tvClipboard);
      showNotice('Copied to phone');
    } catch {
      showNotice('Clipboard write blocked');
    }
  };

  const handleSendToTvClipboard = async () => {
    triggerHaptic(14);
    let textToSend = sendClipboardDraft;

    if (!textToSend) {
      try {
        textToSend = await navigator.clipboard.readText();
        setSendClipboardDraft(textToSend);
      } catch {
        showNotice('Paste text in the box below first');
        return;
      }
    }

    if (!textToSend) {
      showNotice('Nothing to send');
      return;
    }

    setClipboardLoading(true);
    try {
      const res = await fetch(getApiUrl('/api/clipboard', settings.backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToSend }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showNotice('Sent to TV clipboard');
    } catch {
      showNotice('Failed to send to TV');
    } finally {
      setClipboardLoading(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3 pb-5 flex flex-col">
      <div className="max-w-md lg:max-w-4xl w-full mx-auto flex-1 flex flex-col gap-3">
        {/* Top Segmented Toggle: Touchpad | Air Mouse */}
        <div className="grid grid-cols-2 p-1 rounded-2xl bg-[#13151B] border border-white/[0.07] shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setMode('touchpad');
            }}
            className={`min-h-[44px] rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
              mode === 'touchpad'
                ? 'bg-[#222735] text-white shadow-sm'
                : 'text-[#8E98A8] hover:text-white'
            }`}
          >
            Touchpad
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setMode('airmouse');
            }}
            className={`min-h-[44px] rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
              mode === 'airmouse'
                ? 'bg-[#222735] text-white shadow-sm'
                : 'text-[#8E98A8] hover:text-white'
            }`}
          >
            Air Mouse
          </button>
        </div>

        {/* Active Pointer Surface */}
        {mode === 'touchpad' ? (
          <TouchpadSurface
            sendMessage={sendMessage}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
          />
        ) : (
          <AirMouseSurface
            sendMessage={sendMessage}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onFallbackToTouchpad={() => setMode('touchpad')}
          />
        )}

        {/* Live Keyboard Input Drawer */}
        {keyboardOpen && (
          <div className="p-3 rounded-2xl bg-[#13161D] border border-[#4F8EF7]/40 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#A8B1C2]">
                Live keyboard (sent as you type)
              </span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setKeyboardOpen(false);
                }}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#8E98A8] hover:text-white"
                aria-label="Close keyboard input"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                ref={keyboardInputRef}
                type="text"
                value={typedBuffer}
                onChange={(e) => handleLiveTextChange(e.target.value)}
                onKeyDown={handleLiveKeyDown}
                placeholder="Type to send to HTPC…"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="flex-1 min-w-0 h-12 px-3.5 rounded-xl bg-[#090A0D] border border-white/[0.1] text-sm text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
              />
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(12);
                  sendMessage({ type: 'key', key: 'enter' });
                  lastSentValueRef.current = '';
                  setTypedBuffer('');
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#4F8EF7] text-white text-xs font-semibold hover:bg-[#3F7FE8] active:scale-95 transition whitespace-nowrap"
              >
                Enter
              </button>
            </div>
          </div>
        )}

        {/* Keyboard Button & Clipboard Toggle */}
        <div className="grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(12);
              const next = !keyboardOpen;
              setKeyboardOpen(next);
              if (next) {
                window.setTimeout(() => keyboardInputRef.current?.focus(), 40);
              }
            }}
            className={`remote-key min-h-[52px] px-4 rounded-2xl border flex items-center justify-center gap-2 text-sm font-medium ${
              keyboardOpen
                ? 'bg-[#1D2433] border-[#4F8EF7]/45 text-white'
                : 'bg-[#14171E] border-white/[0.07] text-[#E5E9F0]'
            }`}
          >
            <Keyboard className="w-4 h-4 text-[#4F8EF7]" />
            <span>Keyboard</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(12);
              setClipboardOpen((v) => !v);
            }}
            className={`remote-key min-h-[52px] px-4 rounded-2xl border flex items-center justify-center gap-2 text-sm font-medium ${
              clipboardOpen
                ? 'bg-[#1D2433] border-[#4F8EF7]/45 text-white'
                : 'bg-[#14171E] border-white/[0.07] text-[#E5E9F0]'
            }`}
          >
            <ClipboardCopy className="w-4 h-4 text-[#4F8EF7]" />
            <span>Clipboard</span>
          </button>
        </div>

        {/* Shortcut Chips */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 shrink-0">
          {SHORTCUTS.map((sc) => (
            <button
              key={sc.label}
              type="button"
              onClick={() => {
                triggerHaptic(12);
                sendMessage(sc.msg);
              }}
              className="remote-key min-h-[44px] px-3.5 rounded-xl bg-[#14171E] border border-white/[0.07] hover:bg-[#1C2029] text-xs font-medium text-[#D8DEE9] whitespace-nowrap shrink-0"
            >
              {sc.label}
            </button>
          ))}
        </div>

        {/* Clipboard Panel */}
        {clipboardOpen && (
          <div className="p-4 rounded-2xl bg-[#13161D] border border-white/[0.08] space-y-3 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#F2F4F8]">HTPC Clipboard</span>
              {clipboardFeedback && (
                <span className="text-xs font-medium text-[#4F8EF7]">{clipboardFeedback}</span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={clipboardLoading}
                onClick={handleGetTvClipboard}
                className="min-h-[48px] px-3 rounded-xl bg-[#1A1E27] border border-white/[0.08] hover:bg-[#222733] text-xs font-medium text-[#E5E9F0] flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ClipboardCopy className="w-3.5 h-3.5 text-[#4F8EF7]" />
                Get TV clipboard
              </button>

              <button
                type="button"
                disabled={clipboardLoading}
                onClick={handleSendToTvClipboard}
                className="min-h-[48px] px-3 rounded-xl bg-[#1D2433] border border-[#4F8EF7]/35 hover:bg-[#242E42] text-xs font-medium text-white flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-[#4F8EF7]" />
                Send to TV
              </button>
            </div>

            {tvClipboard !== '' && (
              <div className="p-3 rounded-xl bg-[#090A0D] border border-white/[0.07] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#7B8496]">From TV</span>
                  <button
                    type="button"
                    onClick={handleCopyTvToPhone}
                    className="min-h-[32px] px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-[#E5E9F0]"
                  >
                    Copy to phone
                  </button>
                </div>
                <pre className="text-xs text-[#D8DEE9] font-mono-tabular whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                  {tvClipboard}
                </pre>
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={sendClipboardDraft}
                onChange={(e) => setSendClipboardDraft(e.target.value)}
                placeholder="Or type/paste text to send to TV…"
                className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-[#090A0D] border border-white/[0.09] text-xs text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
              />
              <button
                type="button"
                disabled={clipboardLoading || !sendClipboardDraft}
                onClick={handleSendToTvClipboard}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[#4F8EF7] disabled:opacity-40 text-white flex items-center justify-center"
                aria-label="Push text to TV clipboard"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
