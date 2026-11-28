import {
  Archive,
  ChevronRight,
  Download,
  ExternalLink,
  File,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Home,
  Image as ImageIcon,
  MoreVertical,
  Music,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiUrl } from '../config';
import type { FileEntry } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface FilesTabProps {
  backendUrl: string;
}

function joinPosixPath(base: string, name: string): string {
  const cleanBase = base.replace(/\/+$/, '');
  if (!cleanBase) return `/${name}`;
  return `${cleanBase}/${name}`;
}

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u += 1;
  }
  return `${val >= 100 ? Math.round(val) : val.toFixed(1)} ${units[u]}`;
}

function formatDate(mtime?: string | number): string {
  if (mtime === undefined || mtime === null || mtime === '') return '';
  let d: Date;
  if (typeof mtime === 'number') {
    d = new Date(mtime < 1e12 ? mtime * 1000 : mtime);
  } else {
    d = new Date(mtime);
  }
  if (Number.isNaN(d.getTime())) return String(mtime);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

function getFileIcon(entry: FileEntry) {
  if (entry.type === 'dir') {
    return { Icon: Folder, color: 'text-[#4F8EF7] bg-[#4F8EF7]/12' };
  }
  const ext = entry.name.split('.').pop()?.toLowerCase() ?? '';
  if (['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'ts'].includes(ext)) {
    return { Icon: Film, color: 'text-violet-400 bg-violet-500/12' };
  }
  if (['mp3', 'flac', 'wav', 'ogg', 'm4a', 'opus', 'aac'].includes(ext)) {
    return { Icon: Music, color: 'text-emerald-400 bg-emerald-500/12' };
  }
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'avif', 'bmp'].includes(ext)) {
    return { Icon: ImageIcon, color: 'text-amber-400 bg-amber-500/12' };
  }
  if (['zip', 'tar', 'gz', 'bz2', 'xz', '7z', 'rar', 'zst'].includes(ext)) {
    return { Icon: Archive, color: 'text-orange-400 bg-orange-500/12' };
  }
  if (['sh', 'py', 'ts', 'tsx', 'js', 'jsx', 'json', 'yml', 'yaml', 'toml', 'conf', 'css', 'html'].includes(ext)) {
    return { Icon: FileCode2, color: 'text-sky-400 bg-sky-500/12' };
  }
  if (['txt', 'md', 'log', 'pdf', 'csv'].includes(ext)) {
    return { Icon: FileText, color: 'text-slate-300 bg-white/[0.06]' };
  }
  return { Icon: File, color: 'text-[#8E98A8] bg-white/[0.05]' };
}

export function FilesTab({ backendUrl }: FilesTabProps) {
  const [currentPath, setCurrentPath] = useState<string>('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [selectedEntry, setSelectedEntry] = useState<FileEntry | null>(null);
  const [sheetMode, setSheetMode] = useState<'actions' | 'rename' | 'delete'>('actions');
  const [renameDraft, setRenameDraft] = useState('');

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirDraft, setMkdirDraft] = useState('');

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadName, setUploadName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  }, []);

  const fetchDirectory = useCallback(
    async (targetPath?: string) => {
      setLoading(true);
      setError(null);
      try {
        const query = targetPath ? `?path=${encodeURIComponent(targetPath)}` : '';
        const res = await fetch(getApiUrl(`/api/files${query}`, backendUrl));
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { path?: string; entries?: FileEntry[] };
        const resolvedPath = typeof data.path === 'string' ? data.path : targetPath || '/';
        const rawEntries = Array.isArray(data.entries) ? data.entries : [];

        const sorted = [...rawEntries].sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });

        setCurrentPath(resolvedPath);
        setEntries(sorted);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load directory');
      } finally {
        setLoading(false);
      }
    },
    [backendUrl],
  );

  useEffect(() => {
    void fetchDirectory();
  }, [fetchDirectory]);

  const openEntrySheet = (entry: FileEntry) => {
    triggerHaptic(12);
    setSelectedEntry(entry);
    setSheetMode('actions');
    setRenameDraft(entry.name);
  };

  const handleOpenOnTv = async () => {
    if (!selectedEntry) return;
    triggerHaptic(14);
    const fullPath = joinPosixPath(currentPath, selectedEntry.name);
    try {
      const res = await fetch(getApiUrl('/api/files/open', backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: fullPath }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast(`Opened on TV: ${selectedEntry.name}`);
      setSelectedEntry(null);
    } catch {
      showToast('Failed to open on TV');
    }
  };

  const handleDownload = () => {
    if (!selectedEntry) return;
    triggerHaptic(12);
    const fullPath = joinPosixPath(currentPath, selectedEntry.name);
    const url = getApiUrl(`/api/files/download?path=${encodeURIComponent(fullPath)}`, backendUrl);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedEntry.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setSelectedEntry(null);
    showToast(`Downloading ${selectedEntry.name}`);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry) return;
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === selectedEntry.name) return;

    triggerHaptic(14);
    const from = joinPosixPath(currentPath, selectedEntry.name);
    const to = joinPosixPath(currentPath, trimmed);
    try {
      const res = await fetch(getApiUrl('/api/files/rename', backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSelectedEntry(null);
      showToast('Renamed');
      await fetchDirectory(currentPath);
    } catch {
      showToast('Rename failed');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!selectedEntry) return;
    triggerHaptic([18, 30, 18]);
    const fullPath = joinPosixPath(currentPath, selectedEntry.name);
    try {
      const res = await fetch(getApiUrl('/api/files/delete', backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: fullPath }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSelectedEntry(null);
      showToast('Deleted');
      await fetchDirectory(currentPath);
    } catch {
      showToast('Delete failed');
    }
  };

  const handleMkdirSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = mkdirDraft.trim();
    if (!trimmed) return;
    triggerHaptic(14);
    const newPath = joinPosixPath(currentPath || '/', trimmed);
    try {
      const res = await fetch(getApiUrl('/api/files/mkdir', backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: newPath }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setMkdirOpen(false);
      setMkdirDraft('');
      showToast('Folder created');
      await fetchDirectory(currentPath);
    } catch {
      showToast('Could not create folder');
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    triggerHaptic(12);
    setUploadName(file.name);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      getApiUrl(`/api/files/upload?path=${encodeURIComponent(currentPath || '/')}`, backendUrl),
    );

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      setUploadProgress(null);
      setUploadName('');
      if (xhr.status >= 200 && xhr.status < 300) {
        triggerHaptic(14);
        showToast(`Uploaded ${file.name}`);
        void fetchDirectory(currentPath);
      } else {
        showToast(`Upload failed (${xhr.status})`);
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      setUploadName('');
      showToast('Upload error');
    };

    xhr.send(formData);
  };

  const segments = currentPath
    .split('/')
    .filter(Boolean)
    .map((name, idx, arr) => ({
      name,
      path: `/${arr.slice(0, idx + 1).join('/')}`,
    }));

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Toolbar: Breadcrumbs & Actions */}
      <div className="px-4 pt-3 pb-2.5 border-b border-white/[0.06] bg-[#090A0D] space-y-2.5 shrink-0">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                void fetchDirectory();
              }}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#14171E] border border-white/[0.07] text-[#C2C9D6] hover:text-white flex items-center justify-center shrink-0"
              aria-label="Go to home folder"
            >
              <Home className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  void fetchDirectory('/');
                }}
                className="min-h-[36px] px-2 rounded-lg text-xs font-mono-tabular text-[#8E98A8] hover:text-white hover:bg-white/[0.05] shrink-0"
              >
                /
              </button>
              {segments.map((seg, i) => (
                <div key={seg.path} className="flex items-center gap-1 shrink-0">
                  <ChevronRight className="w-3.5 h-3.5 text-[#565F70]" />
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(8);
                      void fetchDirectory(seg.path);
                    }}
                    className={`min-h-[36px] px-2 rounded-lg text-xs font-medium whitespace-nowrap ${
                      i === segments.length - 1
                        ? 'text-white bg-white/[0.07]'
                        : 'text-[#8E98A8] hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    {seg.name}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                setMkdirDraft('');
                setMkdirOpen(true);
              }}
              className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-[#14171E] border border-white/[0.07] text-[#E5E9F0] hover:bg-[#1C2029] flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap"
              aria-label="New folder"
            >
              <FolderPlus className="w-4 h-4 text-[#4F8EF7]" />
              <span className="hidden sm:inline">New folder</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                fileInputRef.current?.click();
              }}
              className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-[#1D2433] border border-[#4F8EF7]/35 text-white hover:bg-[#242D40] flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap"
              aria-label="Upload file"
            >
              <Upload className="w-4 h-4 text-[#4F8EF7]" />
              <span className="hidden sm:inline">Upload</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                void fetchDirectory(currentPath || undefined);
              }}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#14171E] border border-white/[0.07] text-[#9AA3B5] hover:text-white flex items-center justify-center"
              aria-label="Refresh files"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Upload Progress Bar */}
        {uploadProgress !== null && (
          <div className="max-w-4xl mx-auto p-3 rounded-xl bg-[#14171E] border border-[#4F8EF7]/30 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#E5E9F0] truncate">Uploading {uploadName}</span>
              <span className="font-mono-tabular text-[#4F8EF7] font-medium">
                {uploadProgress}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#4F8EF7] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* Directory Listing */}
      <div className="flex-1 overflow-y-auto px-4 py-3 pb-6">
        <div className="max-w-4xl mx-auto">
          {loading && entries.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#8E98A8]">Loading files…</div>
          ) : error ? (
            <div className="my-8 p-6 rounded-2xl bg-[#14171E] border border-white/[0.08] text-center space-y-3">
              <p className="text-sm text-rose-300">Could not load folder ({error})</p>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(10);
                  void fetchDirectory(currentPath || undefined);
                }}
                className="min-h-[44px] px-5 rounded-xl bg-[#4F8EF7] text-white text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          ) : entries.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#7B8496]">This folder is empty</div>
          ) : (
            <div className="rounded-2xl bg-[#12151C] border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {entries.map((entry) => {
                const { Icon, color } = getFileIcon(entry);
                const dateLabel = formatDate(entry.mtime);
                return (
                  <div
                    key={entry.name}
                    className="flex items-center gap-2 pr-1.5 hover:bg-white/[0.03] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.type === 'dir') {
                          triggerHaptic(10);
                          void fetchDirectory(joinPosixPath(currentPath, entry.name));
                        } else {
                          openEntrySheet(entry);
                        }
                      }}
                      className="flex-1 min-w-0 min-h-[60px] px-3.5 py-2.5 flex items-center gap-3 text-left"
                    >
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-[#F2F4F8] truncate">
                          {entry.name}
                        </div>
                        <div className="text-xs text-[#7B8496] flex items-center gap-1.5 tabular-nums">
                          <span>{entry.type === 'dir' ? 'Folder' : formatBytes(entry.size)}</span>
                          {dateLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{dateLabel}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEntrySheet(entry)}
                      className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#7B8496] hover:text-white hover:bg-white/[0.05] shrink-0"
                      aria-label={`Actions for ${entry.name}`}
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#1E2430] border border-white/[0.12] text-xs font-medium text-white shadow-xl whitespace-nowrap">
          {toast}
        </div>
      )}

      {/* File / Entry Action Sheet */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              triggerHaptic(8);
              setSelectedEntry(null);
            }
          }}
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl">
            <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#F2F4F8] truncate">
                {selectedEntry.name}
              </h3>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setSelectedEntry(null);
                }}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white shrink-0"
                aria-label="Close file menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {sheetMode === 'actions' && (
              <div className="space-y-2">
                {selectedEntry.type === 'file' && (
                  <>
                    <button
                      type="button"
                      onClick={handleOpenOnTv}
                      className="w-full min-h-[54px] px-4 rounded-2xl bg-[#1D2433] border border-[#4F8EF7]/35 text-sm font-medium text-white flex items-center gap-3 hover:bg-[#242D40]"
                    >
                      <ExternalLink className="w-4 h-4 text-[#4F8EF7]" />
                      Open on TV
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="w-full min-h-[54px] px-4 rounded-2xl bg-[#181B23] border border-white/[0.07] text-sm font-medium text-[#E5E9F0] flex items-center gap-3 hover:bg-[#20242F]"
                    >
                      <Download className="w-4 h-4 text-[#9AA3B5]" />
                      Download to phone
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setRenameDraft(selectedEntry.name);
                    setSheetMode('rename');
                  }}
                  className="w-full min-h-[54px] px-4 rounded-2xl bg-[#181B23] border border-white/[0.07] text-sm font-medium text-[#E5E9F0] flex items-center gap-3 hover:bg-[#20242F]"
                >
                  <Pencil className="w-4 h-4 text-[#9AA3B5]" />
                  Rename
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(12);
                    setSheetMode('delete');
                  }}
                  className="w-full min-h-[54px] px-4 rounded-2xl bg-[#1C1418] border border-rose-500/25 text-sm font-medium text-rose-300 flex items-center gap-3 hover:bg-[#261920]"
                >
                  <Trash2 className="w-4 h-4 text-rose-400" />
                  Delete
                </button>
              </div>
            )}

            {sheetMode === 'rename' && (
              <form onSubmit={handleRenameSubmit} className="space-y-3">
                <input
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  autoFocus
                  className="w-full h-12 px-3.5 rounded-xl bg-[#090A0D] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#4F8EF7]"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSheetMode('actions')}
                    className="min-h-[48px] rounded-xl bg-[#1A1D24] text-sm font-medium text-[#D8DEE9]"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    className="min-h-[48px] rounded-xl bg-[#4F8EF7] text-sm font-semibold text-white"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            {sheetMode === 'delete' && (
              <div className="space-y-4">
                <p className="text-sm text-[#C2C9D6]">
                  Permanently delete <span className="font-semibold text-white">{selectedEntry.name}</span>?
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSheetMode('actions')}
                    className="min-h-[50px] rounded-xl bg-[#1A1D24] text-sm font-medium text-[#D8DEE9]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteConfirm}
                    className="min-h-[50px] rounded-xl bg-rose-600 text-sm font-semibold text-white hover:bg-rose-500"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Folder Dialog */}
      {mkdirOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMkdirOpen(false);
          }}
        >
          <form
            onSubmit={handleMkdirSubmit}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#F2F4F8]">New folder</h3>
              <button
                type="button"
                onClick={() => setMkdirOpen(false)}
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              type="text"
              value={mkdirDraft}
              onChange={(e) => setMkdirDraft(e.target.value)}
              placeholder="Folder name"
              autoFocus
              className="w-full h-12 px-3.5 rounded-xl bg-[#090A0D] border border-white/[0.1] text-sm text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMkdirOpen(false)}
                className="min-h-[50px] rounded-xl bg-[#1A1D24] text-sm font-medium text-[#D8DEE9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[50px] rounded-xl bg-[#4F8EF7] text-sm font-semibold text-white"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
