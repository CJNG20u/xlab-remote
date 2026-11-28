import { Folder, Gamepad2, MousePointer2, ShoppingBag, Terminal } from 'lucide-react';
import type { TabId } from '../types';
import { triggerHaptic } from '../utils/haptics';

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

const TABS: { id: TabId; label: string; icon: typeof Gamepad2 }[] = [
  { id: 'remote', label: 'Remote', icon: Gamepad2 },
  { id: 'input', label: 'Input', icon: MousePointer2 },
  { id: 'store', label: 'Store', icon: ShoppingBag },
  { id: 'files', label: 'Files', icon: Folder },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
];

export function BottomNav({ activeTab, onSelectTab }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className="shrink-0 z-40 bg-[#0D0F14]/95 backdrop-blur-md border-t border-white/[0.07] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-3xl mx-auto grid grid-cols-5 h-16">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                triggerHaptic(10);
                onSelectTab(tab.id);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4F8EF7] ${
                isActive ? 'text-[#4F8EF7]' : 'text-[#848E9F] hover:text-[#D1D6E0]'
              }`}
            >
              <div
                className={`px-3 py-1 rounded-full transition-colors ${
                  isActive ? 'bg-[#4F8EF7]/15' : 'bg-transparent'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={isActive ? 2.25 : 1.85} />
              </div>
              <span className="text-[11px] font-medium tracking-tight leading-none">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
