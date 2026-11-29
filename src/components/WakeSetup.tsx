import { useState } from 'react';

export function WakeSetup() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  return <section className="space-y-2">
    <button type="button" className="w-full p-3 rounded-xl bg-[#1A1D24] text-white" onClick={() => setOpen(!open)}>Wake-on-LAN setup</button>
    {open && <form className="space-y-3" onSubmit={async e => {
      e.preventDefault();
      const form = e.currentTarget;
      if (!window.isSecureContext || location.protocol !== 'https:') {
        setMessage('Use the authenticated HTTPS site for SSH setup.');
        return;
      }
      const data = Object.fromEntries(new FormData(form));
      setBusy(true);
      setMessage('');
      try {
        const res = await fetch('/api/wake/setup', {method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...data, origin: location.origin})});
        const result = await res.json();
        setMessage(result.message || result.error || 'Setup failed');
      } catch { setMessage('Setup request failed'); }
      finally {
        for (const name of ['key', 'passphrase', 'token']) {
          const field = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
          if (field) field.value = '';
        }
        setBusy(false);
      }
    }}>
      <p className="text-xs text-[#9AA3B5]">Install the LXC wake helper first. This stages a Caddy routing fragment on your VPS for review. Keys are not saved by the app.</p>
      {[
        ['host', 'VPS IP address', 'text'], ['port', 'SSH port', 'number'],
        ['user', 'SSH username', 'text'], ['fingerprint', 'Verified SSH host SHA256 fingerprint', 'text'],
        ['lxc', 'LXC WireGuard IPv4 address', 'text'], ['token', 'LXC wake token (64 hex characters)', 'password'],
        ['passphrase', 'Optional key passphrase', 'password']
      ].map(([name, label, type]) => <label key={name} className="block text-sm text-[#D8DEE9]">{label}
        <input name={name} type={type} required={name !== 'passphrase'} defaultValue={name === 'port' ? '22' : undefined}
          autoComplete="off" spellCheck={false} className="block w-full p-3 rounded-xl bg-[#0B0C10] text-white" />
      </label>)}
      <label className="block text-sm text-[#D8DEE9]">SSH private key
        <textarea name="key" required rows={5} autoComplete="off" spellCheck={false} autoCapitalize="none"
          className="block w-full p-3 rounded-xl bg-[#0B0C10] text-white font-mono" />
      </label>
      <button disabled={busy} type="submit" className="w-full p-3 rounded-xl bg-[#4F8EF7] text-white">{busy ? 'Connecting…' : 'Verify SSH and stage configuration'}</button>
      {message && <p role="status" className="text-sm text-[#D8DEE9]">{message}</p>}
    </form>}
  </section>;
}
