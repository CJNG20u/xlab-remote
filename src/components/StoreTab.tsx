import {
  ArrowUpCircle,
  Check,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getApiUrl } from '../config';
import { triggerHaptic } from '../utils/haptics';

interface JobState {
  action: 'install' | 'uninstall' | 'update';
  state: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  message: string;
}

interface StoreApp {
  id: string;
  name: string;
  summary: string;
  developer: string;
  installed: boolean;
  installation?: string | null;
  version?: string | null;
  updateAvailable?: boolean;
  job?: JobState | null;
}

interface Category {
  name: string;
  apps: StoreApp[];
}

interface JobRow extends JobState {
  appId: string;
}

type View = 'discover' | 'installed';

interface StoreTabProps {
  backendUrl: string;
}

function AppIcon({ app, backendUrl, size = 56 }: { app: StoreApp; backendUrl: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const letter = (app.name || app.id).trim().charAt(0).toUpperCase();
  const hue = useMemo(() => {
    let h = 0;
    for (const c of app.id) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  }, [app.id]);

  return (
    <div
      className="shrink-0 rounded-2xl overflow-hidden flex items-center justify-center bg-[#1A1D24] border border-white/[0.06]"
      style={{ width: size, height: size }}
    >
      {failed || app.id.startsWith("native:") ? (
        <span
          className="w-full h-full flex items-center justify-center text-lg font-semibold text-white"
          style={{ background: `hsl(${hue} 45% 32%)` }}
        >
          {letter}
        </span>
      ) : (
        <img
          src={getApiUrl(`/api/store/icon/${encodeURIComponent(app.id)}`, backendUrl)}
          alt=""
          loading="lazy"
          className="w-[82%] h-[82%] object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

function jobLabel(job: JobState): string {
  if (job.state === 'queued') return 'Waiting…';
  if (job.state === 'running') {
    const verb = job.action === 'install' ? 'Installing' : job.action === 'uninstall' ? 'Removing' : 'Updating';
    return job.progress > 0 ? `${verb} ${job.progress}%` : `${verb}…`;
  }
  if (job.state === 'failed') return 'Failed';
  return job.action === 'install' ? 'Installed' : job.action === 'uninstall' ? 'Removed' : 'Updated';
}

export function StoreTab({ backendUrl }: StoreTabProps) {
  const [view, setView] = useState<View>('discover');
  const [categories, setCategories] = useState<Category[]>([]);
  const [installed, setInstalled] = useState<StoreApp[]>([]);
  const [updatesCount, setUpdatesCount] = useState(0);
  const [results, setResults] = useState<StoreApp[] | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Record<string, JobRow>>({});
  const [selected, setSelected] = useState<StoreApp | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const activeJobsRef = useRef(0);
  const activeRef = useRef(false);

  const api = useCallback((path: string) => getApiUrl(path, backendUrl), [backendUrl]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  const loadFeatured = useCallback(
    async (refresh = false) => {
      try {
        const res = await fetch(api(`/api/store/featured${refresh ? '?refresh=1' : ''}`));
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        if (!data.ready) setError('Flathub catalog is still downloading on the TV. Pull to refresh in a minute.');
        else setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Store unavailable');
      }
    },
    [api],
  );

  const loadInstalled = useCallback(
    async (checkUpdates = false) => {
      try {
        const res = await fetch(api(`/api/store/installed${checkUpdates ? '?updates=1' : ''}`));
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        setInstalled(Array.isArray(data.apps) ? data.apps : []);
        if (checkUpdates) setUpdatesCount(Number(data.updates) || 0);
      } catch {
        // keep last list
      }
    },
    [api],
  );

  const refreshAll = useCallback(
    async (refreshCatalog = false) => {
      setLoading(true);
      await Promise.all([loadFeatured(refreshCatalog), loadInstalled(true)]);
      setLoading(false);
    },
    [loadFeatured, loadInstalled],
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Search (debounced)
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      return;
    }
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(api(`/api/store/search?q=${encodeURIComponent(q)}`));
        const data = await res.json();
        setResults(Array.isArray(data.apps) ? data.apps : []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [query, api]);

  // Job polling
  const pollJobs = useCallback(async () => {
    try {
      const res = await fetch(api('/api/store/jobs'), { cache: 'no-store' });
      const data = await res.json();
      if (!activeRef.current) return;
      const rows: JobRow[] = Array.isArray(data.jobs) ? data.jobs : [];
      const map: Record<string, JobRow> = {};
      for (const r of rows) map[r.appId] = r;
      setJobs(map);
      const active = rows.filter((r) => r.state === 'queued' || r.state === 'running').length;
      if (activeJobsRef.current > 0 && active < activeJobsRef.current) {
        // something finished
        const finished = rows.filter((r) => r.state === 'done' || r.state === 'failed');
        const last = finished[finished.length - 1];
        if (last) {
          triggerHaptic(last.state === 'done' ? 18 : [20, 40, 20]);
          showToast(last.state === 'done' ? jobLabel(last) : `Failed: ${last.message}`);
        }
        void loadInstalled(true);
        void loadFeatured();
      }
      activeJobsRef.current = active;
      if (active === 0 && pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    } catch {
      // backend restarting etc.
    }
  }, [api, loadFeatured, loadInstalled, showToast]);

  const startPolling = useCallback(() => {
    if (!activeRef.current) return;
    activeJobsRef.current = Math.max(activeJobsRef.current, 1);
    if (pollRef.current === null) {
      pollRef.current = window.setInterval(() => void pollJobs(), 1500);
    }
    void pollJobs();
  }, [pollJobs]);

  useEffect(() => {
    activeRef.current = true;
    void pollJobs().then(() => {
      if (activeJobsRef.current > 0) startPolling();
    });
    return () => {
      activeRef.current = false;
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const post = useCallback(
    async (path: string, body?: object) => {
      const res = await fetch(api(path), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          msg = (await res.json()).error || msg;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
    },
    [api],
  );

  const doAction = async (app: StoreApp, action: 'install' | 'uninstall' | 'update' | 'launch') => {
    triggerHaptic(14);
    try {
      const native = app.id.startsWith("native:");
      await post(native ? `/api/store/native/${action}` : `/api/store/${action}`, { id: app.id });
      if (native && action === "uninstall") {
        showToast("Review and confirm removal on the TV");
        setSelected(null);
        return;
      }
      if (action === 'launch') {
        showToast(`Opening ${app.name} on TV`);
        setSelected(null);
      } else {
        startPolling();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed');
    }
  };

  const updateAll = async () => {
    triggerHaptic(14);
    try {
      await post('/api/store/update-all');
      startPolling();
      showToast('Updating all apps');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed');
    }
  };

  const installedIds = useMemo(() => new Set(installed.map((a) => a.id)), [installed]);

  const withLive = useCallback(
    (app: StoreApp): StoreApp => {
      const job = jobs[app.id];
      const inst = installed.find((a) => a.id === app.id);
      return {
        ...app,
        installed: installedIds.has(app.id),
        installation: inst?.installation ?? app.installation,
        updateAvailable: inst?.updateAvailable ?? app.updateAvailable,
        job: job ?? null,
      };
    },
    [jobs, installed, installedIds],
  );

  const busy = (app: StoreApp) => app.job && (app.job.state === 'queued' || app.job.state === 'running');

  const renderAction = (app: StoreApp) => {
    if (busy(app)) {
      return (
        <span className="min-h-[40px] px-3 rounded-xl bg-[#4F8EF7]/15 text-[#93C5FD] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          {jobLabel(app.job!)}
        </span>
      );
    }
    if (app.installed) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void doAction(app, 'launch');
          }}
          className="min-h-[40px] px-4 rounded-xl bg-[#34D399]/15 text-[#6EE7B7] text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap"
        >
          <Play className="w-3.5 h-3.5" />
          Open
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void doAction(app, 'install');
        }}
        className="min-h-[40px] px-4 rounded-xl bg-[#4F8EF7] text-white text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5" />
        Install
      </button>
    );
  };

  const renderRow = (raw: StoreApp) => {
    const app = withLive(raw);
    return (
      <div
        key={raw.id}
        role="button"
        tabIndex={0}
        onClick={() => {
          triggerHaptic(8);
          setConfirmRemove(false);
          setSelected(raw);
        }}
        className="w-full flex items-center gap-3 p-3 rounded-2xl bg-[#12151C] border border-white/[0.06] active:bg-[#171B24] transition text-left cursor-pointer"
      >
        <AppIcon app={app} backendUrl={backendUrl} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-[#F2F4F8] truncate">{app.name}</span>
            {app.updateAvailable && <ArrowUpCircle className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />}
          </div>
          <div className="text-xs text-[#8E98A8] line-clamp-2 leading-snug">
            {app.job?.state === 'failed' ? (
              <span className="text-[#FCA5A5]">{app.job.message}</span>
            ) : (
              `${app.installation === "Native" ? "Native · " : ""}${app.summary || app.version || app.id}`
            )}
          </div>
          {busy(app) && (
            <div className="mt-1.5 h-1 rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-[#4F8EF7] transition-all duration-500"
                style={{ width: `${Math.max(4, app.job!.progress)}%` }}
              />
            </div>
          )}
        </div>
        {renderAction(app)}
      </div>
    );
  };

  const sel = selected ? withLive(selected) : null;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Header */}
      <div className="px-4 pt-3 pb-2 space-y-3 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-[#7B8496] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Flathub apps and games"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="w-full h-12 pl-10 pr-10 rounded-2xl bg-[#12151C] border border-white/[0.08] text-sm text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-xl text-[#8E98A8]"
              aria-label="Clear search"
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
            </button>
          )}
        </div>

        {!results && (
          <div className="flex items-center gap-2">
            <div className="flex-1 grid grid-cols-2 p-1 rounded-2xl bg-[#12151C] border border-white/[0.06]">
              {(['discover', 'installed'] as View[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    triggerHaptic(8);
                    setView(v);
                  }}
                  className={`min-h-[40px] rounded-xl text-sm font-medium transition ${
                    view === v ? 'bg-[#4F8EF7]/15 text-[#93C5FD]' : 'text-[#8E98A8]'
                  }`}
                >
                  {v === 'discover' ? 'Discover' : `Installed${installed.length ? ` (${installed.length})` : ''}`}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                void refreshAll(true);
              }}
              className="w-12 h-12 shrink-0 flex items-center justify-center rounded-2xl bg-[#12151C] border border-white/[0.06] text-[#8E98A8]"
              aria-label="Refresh store"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-5">
        {error && !results && (
          <div className="p-3.5 rounded-xl bg-[#FBBF24]/10 border border-[#FBBF24]/25 text-xs text-[#FDE68A] flex gap-2">
            <TriangleAlert className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {results ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-[#7B8496] uppercase tracking-wide">
              {searching ? 'Searching…' : `${results.length} result${results.length === 1 ? '' : 's'}`}
            </div>
            {results.map((a) => renderRow(a))}
            {!searching && results.length === 0 && (
              <p className="text-sm text-[#7B8496] text-center py-10">Nothing found on Flathub.</p>
            )}
          </div>
        ) : view === 'discover' ? (
          loading && categories.length === 0 ? (
            <div className="flex justify-center py-16">
              <Loader2 className="w-6 h-6 animate-spin text-[#4F8EF7]" />
            </div>
          ) : (
            categories.map((cat) => (
              <section key={cat.name} className="space-y-2">
                <h3 className="text-xs font-semibold text-[#9AA3B5] uppercase tracking-wide">{cat.name}</h3>
                <div className="space-y-2">
                  {cat.apps.map((a) => renderRow(a))}
                </div>
              </section>
            ))
          )
        ) : (
          <div className="space-y-2">
            {updatesCount > 0 && (
              <button
                type="button"
                onClick={() => void updateAll()}
                disabled={!!jobs['__all__'] && (jobs['__all__'].state === 'running' || jobs['__all__'].state === 'queued')}
                className="w-full min-h-[52px] rounded-2xl bg-[#FBBF24]/12 border border-[#FBBF24]/30 text-[#FDE68A] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {jobs['__all__'] && jobs['__all__'].state === 'running' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {jobLabel(jobs['__all__'])}
                  </>
                ) : (
                  <>
                    <ArrowUpCircle className="w-4 h-4" />
                    Update all ({updatesCount})
                  </>
                )}
              </button>
            )}
            {installed.map((a) => renderRow(a))}
            {!loading && installed.length === 0 && (
              <p className="text-sm text-[#7B8496] text-center py-10">No desktop apps installed yet.</p>
            )}
          </div>
        )}
      </div>

      {/* App sheet */}
      {sel && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div className="w-full sm:max-w-md rounded-t-3xl bg-[#13151B] border border-white/[0.08] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4">
            <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto -mt-2" />
            <div className="flex items-center gap-4">
              <AppIcon app={sel} backendUrl={backendUrl} size={72} />
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-white truncate">{sel.name}</h3>
                {sel.developer && <p className="text-xs text-[#8E98A8] truncate">{sel.developer}</p>}
                <p className="text-[11px] text-[#5B6373] font-mono-tabular truncate">{sel.id}</p>
              </div>
            </div>
            {sel.summary && <p className="text-sm text-[#C9CFDA]">{sel.summary}</p>}
            {sel.installed && (
              <p className="text-xs text-[#7B8496] flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-[#6EE7B7]" />
                Installed{sel.version ? ` · ${sel.version}` : ''}
                {sel.installation ? ` · ${sel.installation}` : ''}
              </p>
            )}
            {sel.job?.state === 'failed' && (
              <p className="text-xs text-[#FCA5A5]">{sel.job.message}</p>
            )}

            {busy(sel) ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-[#93C5FD]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {jobLabel(sel.job!)}
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div className="h-full bg-[#4F8EF7] transition-all duration-500" style={{ width: `${Math.max(4, sel.job!.progress)}%` }} />
                </div>
                <p className="text-[11px] text-[#5B6373] truncate font-mono-tabular">{sel.job!.message}</p>
              </div>
            ) : sel.installed ? (
              confirmRemove ? (
                <div className="space-y-2">
                  <p className="text-sm text-[#E5E9F0]">Uninstall {sel.name} from the TV? {sel.installation === "Native" && "Review the package transaction on the TV. Only explicitly enabled RPMs can be removed."}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(false)}
                      className="min-h-[52px] rounded-2xl bg-[#1A1D24] text-[#E5E9F0] text-sm font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRemove(false);
                        void doAction(sel, 'uninstall');
                      }}
                      className="min-h-[52px] rounded-2xl bg-[#F87171] text-white text-sm font-semibold"
                    >
                      Uninstall
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void doAction(sel, 'launch')}
                    className="min-h-[52px] rounded-2xl bg-[#34D399]/15 text-[#6EE7B7] text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <Play className="w-4 h-4" />
                    Open on TV
                  </button>
                  {sel.updateAvailable ? (
                    <button
                      type="button"
                      onClick={() => void doAction(sel, 'update')}
                      className="min-h-[52px] rounded-2xl bg-[#FBBF24]/15 text-[#FDE68A] text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      Update
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(12);
                        setConfirmRemove(true);
                      }}
                      className="min-h-[52px] rounded-2xl bg-[#F87171]/12 text-[#FCA5A5] text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <Trash2 className="w-4 h-4" />
                      Uninstall
                    </button>
                  )}
                  {sel.updateAvailable && (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(true)}
                      className="col-span-2 min-h-[44px] rounded-2xl text-[#FCA5A5] text-xs font-medium"
                    >
                      Uninstall
                    </button>
                  )}
                </div>
              )
            ) : (
              <button
                type="button"
                onClick={() => void doAction(sel, 'install')}
                className="w-full min-h-[52px] rounded-2xl bg-[#4F8EF7] text-white text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <Download className="w-4 h-4" />
                Install on TV
              </button>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[60] px-4 py-2.5 rounded-xl bg-[#1F2430] border border-white/[0.1] text-sm text-white shadow-xl max-w-[90vw] truncate">
          {toast}
        </div>
      )}
    </div>
  );
}
