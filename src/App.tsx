import { useCallback, useEffect, useState } from 'react';
import { BottomNav } from './components/BottomNav';
import { FilesTab } from './components/FilesTab';
import { InputTab } from './components/InputTab';
import { RemoteTab } from './components/RemoteTab';
import { SettingsSheet } from './components/SettingsSheet';
import { StoreTab } from './components/StoreTab';
import { TerminalTab } from './components/TerminalTab';
import { TopBar } from './components/TopBar';
import { useControlSocket } from './hooks/useControlSocket';
import type { AppSettings, TabId } from './types';
import { setHapticsEnabled } from './utils/haptics';
import { loadSettings, saveSettings } from './utils/storage';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('remote');
  const [terminalMounted, setTerminalMounted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => {
    const initial = loadSettings();
    setHapticsEnabled(initial.hapticsEnabled);
    return initial;
  });

  const { connectionState, status, sendMessage, reconnectNow } = useControlSocket(
    settings.backendUrl,
  );

  useEffect(() => {
    setHapticsEnabled(settings.hapticsEnabled);
  }, [settings.hapticsEnabled]);

  useEffect(() => {
    if (activeTab === 'terminal') {
      setTerminalMounted(true);
    }
  }, [activeTab]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    setHapticsEnabled(next.hapticsEnabled);
    saveSettings(next);
  }, []);

  const deviceName = status.hostname?.trim() || 'xlab-remote';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#090A0D] text-[#F2F4F8] overflow-hidden">
      <TopBar
        deviceName={deviceName}
        connectionState={connectionState}
        onOpenSettings={() => setSettingsOpen(true)}
        onReconnect={reconnectNow}
      />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
        {activeTab === 'remote' && (
          <RemoteTab sendMessage={sendMessage} status={status} backendUrl={settings.backendUrl} />
        )}

        {activeTab === 'input' && (
          <InputTab
            sendMessage={sendMessage}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}

        {activeTab === 'store' && <StoreTab backendUrl={settings.backendUrl} />}

        {activeTab === 'files' && <FilesTab backendUrl={settings.backendUrl} />}

        {terminalMounted && (
          <div
            className={
              activeTab === 'terminal'
                ? 'flex-1 flex flex-col min-h-0'
                : 'hidden'
            }
          >
            <TerminalTab
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
            />
          </div>
        )}
      </main>

      <BottomNav activeTab={activeTab} onSelectTab={setActiveTab} />

      <SettingsSheet
        isOpen={settingsOpen}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onReconnect={reconnectNow}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
