import { useState } from 'react';

export function WakeSetup() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  return <section className="space-y-3">
    <h3 className="text-sm font-medium text-white">OpenWrt Wake-on-LAN</h3>
    <p className="text-xs text-[#9AA3B5]">The VPS sends a wake packet through your OpenWrt router. Configure the dedicated SSH key and router MAC on the VPS first.</p>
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
