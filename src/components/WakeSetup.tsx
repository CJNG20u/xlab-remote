import { useState } from 'react';

export function WakeSetup() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [router, setRouter] = useState('');
  const [mac, setMac] = useState('');
  const [iface, setIface] = useState('br-lan');
  const valid = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(router) && router.split('.').every(n => Number(n) <= 255) && /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac) && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(iface);
  const config = 'XLAB_ROUTER_IP=' + router + '\nXLAB_WOL_MAC=' + mac + '\nXLAB_WOL_INTERFACE=' + iface;
  return <section className="space-y-3">
    <h3 className="text-sm font-medium text-white">OpenWrt Wake-on-LAN</h3>
    <p className="text-xs text-[#9AA3B5]">The VPS sends a wake packet through your OpenWrt router. Configure the dedicated SSH key and router MAC on the VPS first.</p>
    <button type="button" className="w-full p-3 rounded-xl bg-[#1A1D24] text-white" onClick={() => setEditing(!editing)}>{editing ? 'Close editor' : 'Edit configuration'}</button>
    {editing && <div className="space-y-2">
      <p className="text-xs text-[#9AA3B5]">Enter corrected values. This generates VPS configuration; it does not change the server automatically.</p>
      <label className="block text-sm">Router IPv4<input className="block w-full p-2 bg-[#1A1D24]" value={router} onChange={e => setRouter(e.target.value)} /></label>
      <label className="block text-sm">TV MAC<input className="block w-full p-2 bg-[#1A1D24]" value={mac} onChange={e => setMac(e.target.value)} /></label>
      <label className="block text-sm">LAN interface<input className="block w-full p-2 bg-[#1A1D24]" value={iface} onChange={e => setIface(e.target.value)} /></label>
      <button type="button" onClick={() => {setRouter(''); setMac(''); setIface('br-lan'); setMessage('');}}>Reset fields</button>
      {valid && <><pre className="whitespace-pre-wrap text-xs select-all">{config}</pre><p className="text-xs">On the VPS, edit /etc/xlab-router-wake/config with these values, preserving XLAB_WOL_TOKEN. Update the forced command in the router authorized_keys if MAC or interface changed. Restart with sudo systemctl restart xlab-router-wake.</p></>}
      <a className="block text-sm underline" href="https://github.com/CJNG20u/xlab-remote/blob/main/deploy/openwrt-wake.md" target="_blank" rel="noreferrer">Deployment and SSH key instructions</a>
    </div>}
    <button type="button" disabled={busy} className="w-full p-3 rounded-xl bg-[#1A1D24] text-white" onClick={async () => {
      setBusy(true);
      setMessage('');
      try {
        const res = await fetch('/api/wake', {method:'POST', credentials:'same-origin', redirect:'error'});
        setMessage(res.status === 204 ? 'Wake command accepted by router. Check whether the TV boots.' : 'Wake failed. Check VPS service and router SSH configuration.');
      } catch { setMessage('Could not reach wake endpoint'); }
      finally { setBusy(false); }
    }}>{busy ? 'Testing…' : 'Test Wake-on-LAN'}</button>
    {message && <p role="status" className="text-sm text-[#D8DEE9]">{message}</p>}
  </section>;
}
