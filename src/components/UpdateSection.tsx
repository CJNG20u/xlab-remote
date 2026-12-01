import { CheckCircle2, CloudDownload, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiUrl } from '../config';
import { triggerHaptic } from '../utils/haptics';

interface UpdateInfo {
  current: string | null;
  currentDate: string | null;
  latest: string | null;
  latestMessage: string | null;
  behind: number;
  state: 'idle' | 'running' | 'done' | 'failed';
  log: string;
  autoUpdate: boolean;
}

interface UpdateSectionProps {
  backendUrl: string;
}

export function UpdateSection({ backendUrl }: UpdateSectionProps) {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const startedFromRef = useRef<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const reloadRef = useRef<number | undefined>(undefined);
  const activeRef = useRef(false);

  const fetchInfo = useCallback(
    async (check: boolean): Promise<UpdateInfo | null> => {
      try {
        const res = await fetch(getApiUrl(`/api/update${check ? '?check=1' : ''}`, backendUrl), {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as UpdateInfo;
        setInfo(data);
        setError(null);
        return data;
      } catch {
        return null;
      }
    },
    [backendUrl],
  );

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    activeRef.current = true;
    setChecking(true);
    void fetchInfo(true).then((d) => {
      setChecking(false);
      if (!d) setError('Backend not reachable');
    });
    return () => {
      activeRef.current = false;
      stopPolling();
      window.clearTimeout(reloadRef.current);
    };
  }, [fetchInfo]);

  const startPolling = () => {
    if (!activeRef.current) return;
    stopPolling();
    pollRef.current = window.setInterval(async () => {
      // The backend restarts at the end, so failed polls are expected for a moment.
      const d = await fetchInfo(false);
      if (!d || !activeRef.current) return;
      if (d.state === 'failed') {
        stopPolling();
        setUpdating(false);
        setShowLog(true);
        triggerHaptic([20, 40, 20]);
      } else if (d.state === 'done' && d.current !== startedFromRef.current) {
        stopPolling();
        triggerHaptic(18);
        reloadRef.current = window.setTimeout(() => window.location.reload(), 1200);
      } else if (d.state === 'done' && d.behind === 0) {
        stopPolling();
        setUpdating(false);
      }
    }, 2000);
  };

  const handleCheck = async () => {
    triggerHaptic(10);
    setChecking(true);
    const d = await fetchInfo(true);
    setChecking(false);
    if (!d) setError('Backend not reachable');
  };

  const handleUpdate = async () => {
    triggerHaptic(16);
    setUpdating(true);
    setShowLog(false);
    startedFromRef.current = info?.current ?? null;
    try {
      const res = await fetch(getApiUrl('/api/update', backendUrl), { method: 'POST' });
      if (!res.ok) throw new Error();
      startPolling();
    } catch {
      setUpdating(false);
      setError('Could not start the update');
    }
  };

  const handleAutoToggle = async (enabled: boolean) => {
    triggerHaptic(10);
    setInfo((cur) => (cur ? { ...cur, autoUpdate: enabled } : cur));
    try {
      await fetch(getApiUrl('/api/update/auto', backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
    } catch {
      setError('Could not save auto-update');
    }
  };

  const running = updating || info?.state === 'running';
  const behind = info?.behind ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-[#E5E9F0]">Updates</div>
          <div className="text-xs text-[#7B8496] font-mono-tabular">
            {info?.current ? `Version ${info.current}` : 'Version unknown'}
            {info?.currentDate ? ` · ${new Date(info.currentDate).toLocaleDateString()}` : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={handleCheck}
          disabled={checking || running}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white hover:bg-white/[0.06] disabled:opacity-40"
          aria-label="Check for updates"
        >
          <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="p-3.5 rounded-xl bg-[#0B0C10] border border-white/[0.07] text-xs space-y-1">
        {running ? (
          <p className="flex items-center gap-2 text-[#93C5FD]">
            <Loader2 className="w-4 h-4 animate-spin" />
            Updating… the remote reconnects when it&apos;s done
          </p>
        ) : info?.state === 'failed' ? (
          <p className="flex items-center gap-2 text-[#FCA5A5]">
            <TriangleAlert className="w-4 h-4" />
            Last update failed
          </p>
        ) : behind > 0 ? (
          <>
            <p className="flex items-center gap-2 text-[#FDE68A]">
              <CloudDownload className="w-4 h-4" />
              {behind} new update{behind > 1 ? 's' : ''} available
            </p>
            {info?.latestMessage && (
              <p className="text-[#7B8496] truncate pl-6">{info.latestMessage}</p>
            )}
          </>
        ) : info ? (
          <p className="flex items-center gap-2 text-[#6EE7B7]">
            <CheckCircle2 className="w-4 h-4" />
            Up to date
          </p>
        ) : (
          <p className="text-[#7B8496]">{error ?? 'Checking…'}</p>
        )}
      </div>

      <button
        type="button"
        onClick={handleUpdate}
        disabled={running || !info}
        className="w-full min-h-[52px] rounded-2xl bg-[#1D2433] border border-[#4F8EF7]/40 text-[#E5E9F0] text-sm font-medium flex items-center justify-center gap-2 hover:bg-[#242D40] active:scale-[0.98] transition disabled:opacity-50"
      >
        {running ? (
          <Loader2 className="w-4 h-4 animate-spin text-[#4F8EF7]" />
        ) : (
          <CloudDownload className="w-4 h-4 text-[#4F8EF7]" />
        )}
        {running ? 'Updating…' : behind > 0 ? 'Update now' : 'Reinstall latest'}
      </button>

      <label className="flex items-center justify-between min-h-[48px] cursor-pointer">
        <div>
          <div className="text-sm font-medium text-[#E5E9F0]">Auto-update</div>
          <div className="text-xs text-[#7B8496]">Install new pushes to GitHub automatically</div>
        </div>
        <input
          type="checkbox"
          checked={info?.autoUpdate ?? false}
          disabled={!info}
          onChange={(e) => void handleAutoToggle(e.target.checked)}
          className="w-5 h-5 accent-[#4F8EF7] rounded cursor-pointer"
        />
      </label>

      {info?.log && (info.state === 'failed' || showLog) && (
        <pre className="max-h-40 overflow-auto p-3 rounded-xl bg-[#0B0C10] border border-white/[0.07] text-[10px] leading-relaxed text-[#A3ACBE] whitespace-pre-wrap font-mono-tabular">
          {info.log}
        </pre>
      )}
    </div>
  );
}
