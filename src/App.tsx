import { useCallback, useEffect, useState } from 'react';
import { DEVICE_REGISTRY_URL, getDeviceBase, WAKE_DEVICE_HEADER } from './config';
import { BottomNav } from './components/BottomNav';
import { DeviceSheet } from './components/DeviceSheet';
import { FilesTab } from './components/FilesTab';
import { InputTab } from './components/InputTab';
import { RemoteTab } from './components/RemoteTab';
import { SettingsSheet } from './components/SettingsSheet';
import { StoreTab } from './components/StoreTab';
import { TerminalTab } from './components/TerminalTab';
import { TopBar } from './components/TopBar';
import { useControlSocket } from './hooks/useControlSocket';
import type { AppSettings, Device, TabId } from './types';
import { setHapticsEnabled } from './utils/haptics';
import { loadSettings, safeGetItem, safeSetItem, saveSettings } from './utils/storage';

const SELECTED_DEVICE_KEY = 'xlab_remote_device_v1';

interface DeviceRegistry {
  devices: Device[];
  wakeDevice: string | null;
}

export default function App() {
  const [registry, setRegistry] = useState<DeviceRegistry>();
  const [selectedId, setSelectedId] = useState(() => safeGetItem(SELECTED_DEVICE_KEY));
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('remote');
  const [terminalMounted, setTerminalMounted] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;

    const refresh = async () => {
      try {
        const response = await fetch(DEVICE_REGISTRY_URL, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 404 || response.status === 405 ||
            (response.ok && !response.headers.get('Content-Type')?.includes('application/json'))) {
          setRegistry({ devices: [], wakeDevice: null });
        } else {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const devices: Device[] = await response.json();
          if (!Array.isArray(devices)) throw new Error('Invalid device registry');
          if (!controller.signal.aborted) {
            setRegistry({ devices, wakeDevice: response.headers.get(WAKE_DEVICE_HEADER) });
          }
        }
        if (devicesOpen && !controller.signal.aborted) {
          timer = window.setTimeout(refresh, 5000);
        }
      } catch {
        if (controller.signal.aborted) return;
        // Keep the selected TV during a gateway restart.
        setRegistry((current) => current ?? { devices: [], wakeDevice: null });
        timer = window.setTimeout(refresh, 5000);
      }
    };

    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [devicesOpen]);

  const device = registry?.devices.find(({ id }) => id === selectedId) ?? registry?.devices[0];

  if (!registry) {
    return <div role="status" className="h-[100dvh] grid place-items-center bg-[#090A0D] text-[#F2F4F8]">Connecting…</div>;
  }

  return (
    <>
      <DeviceRemote
        key={device?.id ?? ''}
        device={device}
        canWake={!device || device.wake === true || device.id === registry.wakeDevice}
        canConfigureWake={!device || device.id === registry.wakeDevice}
        wakeRouterDevice={registry.wakeDevice}
        wakeRouterName={registry.devices.find(({ id }) => id === registry.wakeDevice)?.name}
        onOpenDevices={registry.devices.length ? () => setDevicesOpen(true) : undefined}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'terminal') setTerminalMounted(true);
        }}
        terminalMounted={terminalMounted}
      />
      {devicesOpen && (
        <DeviceSheet
          devices={registry.devices}
          selectedId={device?.id}
          onSelect={(id) => {
            setSelectedId(id);
            safeSetItem(SELECTED_DEVICE_KEY, id);
            setDevicesOpen(false);
          }}
          onClose={() => setDevicesOpen(false)}
        />
      )}
    </>
  );
}

interface DeviceRemoteProps {
  device?: Device;
  canWake: boolean;
  canConfigureWake: boolean;
  wakeRouterDevice: string | null;
  wakeRouterName?: string;
  onOpenDevices?: () => void;
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  terminalMounted: boolean;
}

function DeviceRemote({
  device,
  canWake,
  canConfigureWake,
  wakeRouterDevice,
  wakeRouterName,
  onOpenDevices,
  activeTab,
  onSelectTab,
  terminalMounted,
}: DeviceRemoteProps) {
  const deviceId = device?.id;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => {
    const initial = loadSettings();
    setHapticsEnabled(initial.hapticsEnabled);
    return initial;
  });

  const backendUrl = getDeviceBase(deviceId, settings.backendUrl);
  const deviceSettings = { ...settings, backendUrl };
  const { connectionState, status, sendMessage, reconnectNow } = useControlSocket(backendUrl);

  useEffect(() => {
    setHapticsEnabled(settings.hapticsEnabled);
  }, [settings.hapticsEnabled]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    const saved = deviceId ? { ...next, backendUrl: settings.backendUrl } : next;
    setSettings(saved);
    setHapticsEnabled(saved.hapticsEnabled);
    saveSettings(saved);
  }, [deviceId, settings.backendUrl]);

  const deviceName = device?.name || status.hostname?.trim() || 'xlab-remote';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#090A0D] text-[#F2F4F8] overflow-hidden">
      <TopBar
        deviceName={deviceName}
        connectionState={connectionState}
        onOpenDevices={onOpenDevices}
        onOpenSettings={() => setSettingsOpen(true)}
        onReconnect={reconnectNow}
      />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
        {activeTab === 'remote' && (
          <RemoteTab deviceId={deviceId} sendMessage={sendMessage} status={status} backendUrl={backendUrl} canWake={canWake} />
        )}

        {activeTab === 'input' && (
          <InputTab
            sendMessage={sendMessage}
            settings={deviceSettings}
            onUpdateSettings={handleUpdateSettings}
          />
        )}

        {activeTab === 'store' && <StoreTab backendUrl={backendUrl} />}

        {activeTab === 'files' && <FilesTab backendUrl={backendUrl} />}

        {terminalMounted && (
          <div
            className={
              activeTab === 'terminal'
                ? 'flex-1 flex flex-col min-h-0'
                : 'hidden'
            }
          >
            <TerminalTab
              deviceId={deviceId}
              settings={deviceSettings}
              onUpdateSettings={handleUpdateSettings}
            />
          </div>
        )}
      </main>

      <BottomNav activeTab={activeTab} onSelectTab={onSelectTab} />

      <SettingsSheet
        deviceId={deviceId}
        canWake={canConfigureWake}
        wakeRouterDevice={wakeRouterDevice}
        wakeRouterName={wakeRouterName}
        isOpen={settingsOpen}
        settings={deviceSettings}
        onUpdateSettings={handleUpdateSettings}
        onReconnect={reconnectNow}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
