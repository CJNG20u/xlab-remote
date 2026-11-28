import { CornerDownLeft, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { TerminalSnippet } from '../../types';
import { triggerHaptic } from '../../utils/haptics';

interface SnippetsSheetProps {
  isOpen: boolean;
  snippets: TerminalSnippet[];
  onSaveSnippets: (next: TerminalSnippet[]) => void;
  onRunSnippet: (command: string) => void;
  onInsertSnippet: (command: string) => void;
  onClose: () => void;
}

export function SnippetsSheet({
  isOpen,
  snippets,
  onSaveSnippets,
  onRunSnippet,
  onInsertSnippet,
  onClose,
}: SnippetsSheetProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [labelDraft, setLabelDraft] = useState('');
  const [cmdDraft, setCmdDraft] = useState('');

  if (!isOpen) return null;

  const startAdd = () => {
    triggerHaptic(10);
    setEditingId(null);
    setIsAdding(true);
    setLabelDraft('');
    setCmdDraft('');
  };

  const startEdit = (snippet: TerminalSnippet) => {
    triggerHaptic(10);
    setIsAdding(false);
    setEditingId(snippet.id);
    setLabelDraft(snippet.label);
    setCmdDraft(snippet.command);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const label = labelDraft.trim();
    const command = cmdDraft.trim();
    if (!label || !command) return;

    triggerHaptic(14);
    if (isAdding) {
      const next: TerminalSnippet[] = [
        ...snippets,
        { id: `snip-${Date.now()}`, label, command },
      ];
      onSaveSnippets(next);
      setIsAdding(false);
    } else if (editingId) {
      const next = snippets.map((s) =>
        s.id === editingId ? { ...s, label, command } : s,
      );
      onSaveSnippets(next);
      setEditingId(null);
    }
    setLabelDraft('');
    setCmdDraft('');
  };

  const handleDelete = (id: string) => {
    triggerHaptic(14);
    onSaveSnippets(snippets.filter((s) => s.id !== id));
    if (editingId === id) {
      setEditingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command snippets"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          triggerHaptic(8);
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#13151B] border border-white/[0.08] shadow-2xl overflow-hidden">
        <div className="w-10 h-1.5 bg-white/15 rounded-full mx-auto mt-3 mb-1 sm:hidden" />

        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <h3 className="text-base font-semibold text-[#F2F4F8]">Snippets</h3>
          <div className="flex items-center gap-1">
            {!isAdding && !editingId && (
              <button
                type="button"
                onClick={startAdd}
                className="min-h-[40px] px-3 rounded-xl bg-[#1D2433] border border-[#4F8EF7]/35 text-xs font-medium text-white flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-[#4F8EF7]" />
                Add
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onClose();
              }}
              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#8E98A8] hover:text-white"
              aria-label="Close snippets"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {(isAdding || editingId) && (
            <form
              onSubmit={handleSaveForm}
              className="p-4 rounded-2xl bg-[#0B0C10] border border-[#4F8EF7]/40 space-y-3"
            >
              <input
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                placeholder="Label (e.g. Restart Kodi)"
                autoFocus
                className="w-full h-11 px-3 rounded-xl bg-[#13161D] border border-white/[0.1] text-sm text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
              />
              <textarea
                value={cmdDraft}
                onChange={(e) => setCmdDraft(e.target.value)}
                placeholder="Command (e.g. systemctl --user restart plasma-bigscreen)"
                rows={2}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full p-3 rounded-xl bg-[#13161D] border border-white/[0.1] text-xs font-mono-tabular text-white placeholder-[#5B6373] focus:outline-none focus:border-[#4F8EF7]"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAdding(false);
                    setEditingId(null);
                  }}
                  className="min-h-[44px] rounded-xl bg-[#1A1D24] text-xs font-medium text-[#D8DEE9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-[#4F8EF7] text-xs font-semibold text-white"
                >
                  Save snippet
                </button>
              </div>
            </form>
          )}

          {snippets.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#7B8496]">
              No saved snippets yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {snippets.map((snip) => (
                <div
                  key={snip.id}
                  className="p-3.5 rounded-2xl bg-[#171A22] border border-white/[0.07] space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F2F4F8] truncate">
                        {snip.label}
                      </div>
                      <div className="text-xs font-mono-tabular text-[#8E98A8] break-all mt-0.5">
                        {snip.command}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(snip)}
                        className="min-w-[36px] min-h-[36px] rounded-lg text-[#8E98A8] hover:text-white hover:bg-white/[0.06] flex items-center justify-center"
                        aria-label={`Edit ${snip.label}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(snip.id)}
                        className="min-w-[36px] min-h-[36px] rounded-lg text-rose-400/80 hover:text-rose-300 hover:bg-rose-500/10 flex items-center justify-center"
                        aria-label={`Delete ${snip.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(12);
                        onInsertSnippet(snip.command);
                        onClose();
                      }}
                      className="min-h-[42px] rounded-xl bg-[#1E232E] border border-white/[0.07] text-xs font-medium text-[#D8DEE9] hover:bg-[#252B38] flex items-center justify-center gap-1.5"
                    >
                      <CornerDownLeft className="w-3.5 h-3.5 text-[#8E98A8]" />
                      Insert
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(14);
                        onRunSnippet(snip.command);
                        onClose();
                      }}
                      className="min-h-[42px] rounded-xl bg-[#1D2433] border border-[#4F8EF7]/35 text-xs font-semibold text-white hover:bg-[#242D40] flex items-center justify-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5 text-[#4F8EF7] fill-current" />
                      Run
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
