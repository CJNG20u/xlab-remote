import { useCallback, useEffect, useState } from 'react';
import { GATEWAY_WAKE_URL, WAKE_DEVICE_HEADER } from '../config';

type Status = {
  routerDevice: string | null;
  router: { host: string; iface: string } | null;
  mac: string | null;
  iface: string | null;
};

/**
 * Wake-on-LAN for a TV that shares the router setup saved on another TV:
 * just this TV's MAC address, plus a test button.
 */
export function DeviceWake({ deviceId, routerDeviceName }: { deviceId: string; routerDeviceName?: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [mac, setMac] = useState('');
  const [iface, setIface] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [ok, setOk] = useState<boolean | null>(null);

  const call = useCallback(async (path: string, body?: object) => {
    const res = await fetch(GATEWAY_WAKE_URL + path, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', [WAKE_DEVICE_HEADER]: deviceId },
      body: JSON.stringify(body || {}),
    });
    if (res.status === 204) return {};
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) {
      throw new Error(`Wake service returned HTTP ${res.status} instead of JSON. Check Caddy routing and the wake gateway.`);
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Wake request failed (HTTP ${res.status})`);
    return data;
  }, [deviceId]);

  const load = useCallback(async () => {
    try {
      const s = (await call('/config/status')) as Status;
      setStatus(s);
      setMac(s.mac || '');
      setIface(s.iface || '');
    } catch (e) {
      setOk(false);
      setMessage(e instanceof Error ? e.message : 'Could not load Wake-on-LAN settings');
    }
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage('');
    setOk(null);
    try {
      setMessage(await fn());
      setOk(true);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Request failed');
      setOk(false);
    } finally {
      setBusy(false);
    }
  };

  const cls = 'w-full min-h-[48px] p-3 rounded-xl bg-[#1A1D24] text-white disabled:opacity-50';
  const validMac = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(mac.trim());
  const validIface = iface.trim() === '' || /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,31}$/.test(iface.trim());
  const changed = mac.trim().toUpperCase() !== (status?.mac || '') || iface.trim() !== (status?.iface || '');

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">Wake-on-LAN</h3>
      {status && (
        <p className="text-xs text-[#8E98A8]">
          {status.router
            ? <>Uses the router setup saved on <b>{routerDeviceName || status.routerDevice}</b> ({status.router.host}, {status.router.iface}).</>
            : <>Set up the router first on <b>{routerDeviceName || status.routerDevice || 'the router TV'}</b>.</>}
        </p>
      )}
      <label className="block space-y-1">
        <span className="text-xs text-[#8E98A8]">This TV's MAC address (wired Ethernet)</span>
        <input
          className={cls + ' font-mono-tabular'}
          value={mac}
          onChange={(e) => setMac(e.target.value)}
          placeholder="AA:BB:CC:DD:EE:FF"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-[#8E98A8]">
          Router interface for this TV (leave empty to use {status?.router?.iface || 'the router setup\'s'})
        </span>
        <input
          className={cls + ' font-mono-tabular'}
          value={iface}
          onChange={(e) => setIface(e.target.value)}
          placeholder={status?.router?.iface || 'br-lan'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <button
        type="button"
        className={cls}
        disabled={busy || !changed || (mac.trim() !== '' && !validMac) || !validIface}
        onClick={() => run(async () => {
          const r = await call('/config/save', { mac: mac.trim(), iface: iface.trim() });
          setStatus((s) => (s ? { ...s, mac: r.mac ?? null, iface: r.iface ?? null } : s));
          setMac(r.mac || '');
          setIface(r.iface || '');
          return r.mac ? 'Saved. Reopen the app to see Power On in the power menu.' : 'MAC removed.';
        })}
      >
        {mac.trim() ? 'Save' : 'Remove MAC address'}
      </button>
      <button
        type="button"
        className={cls}
        disabled={busy || !status?.mac || !status?.router || changed}
        onClick={() => run(async () => {
          await call('');
          return 'Wake command sent through the router. If the PC is off it should boot in a few seconds.';
        })}
      >
        {busy ? 'Working…' : 'Test Wake-on-LAN'}
      </button>
      {message && (
        <p role="status" className={`text-sm ${ok === false ? 'text-rose-300' : 'text-emerald-300'}`}>{message}</p>
      )}
      <p className="text-xs text-[#6B7385]">
        Find the MAC on this TV with <code>ip link</code> (the <code>link/ether</code> of the wired port). The interface is the
        router port/bridge the TV is on: if <code>etherwake -b -i br-lan MAC</code> works on the router, enter <code>br-lan</code>.
      </p>
    </section>
  );
}
