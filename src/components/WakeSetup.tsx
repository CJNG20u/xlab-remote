import { GATEWAY_WAKE_URL, WAKE_DEVICE_HEADER } from '../config';
import { useState } from 'react';

type Draft = {host:string; mac:string; iface:string; pin:string; public:string; tested:boolean};
export function WakeSetup({ deviceId }: { deviceId?: string }) {
  const [editing,setEditing] = useState(false);
  const [host,setHost] = useState('');
  const [mac,setMac] = useState('');
  const [iface,setIface] = useState('br-lan');
  const [pin,setPin] = useState('');
  const [privateKey,setPrivateKey] = useState('');
  const [draft,setDraft] = useState<Draft|null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function api(action:string, body?:object) {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (deviceId) headers.set(WAKE_DEVICE_HEADER, deviceId);
    // '' = the wake itself (/api/wake); anything else is a config step
    const res = await fetch(GATEWAY_WAKE_URL+(action ? '/config/'+action : ''), {
      method: 'POST', credentials: 'same-origin', redirect: 'error', headers,
      body: JSON.stringify(body || {}),
    });
    if (res.status===204) return {};
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) {
      throw new Error(`Wake service returned HTTP ${res.status} instead of JSON. Check Caddy routing and the wake gateway.`);
    }
    const data = await res.json().catch(() => { throw new Error('Wake service returned invalid JSON. Check the wake gateway.'); });
    if (!res.ok) throw new Error(data.error || `Wake request failed (HTTP ${res.status})`);
    return data;
  }
  async function act(fn:()=>Promise<void>) {
    setBusy(true);setMessage('');
    try {await fn();} catch(e) {setMessage(e instanceof Error ? e.message : 'Request failed');} finally {setBusy(false);}
  }
  function fill(d:Draft|null) {
    setHost(d?.host || '');setMac(d?.mac || '');setIface(d?.iface || 'br-lan');setPin(d?.pin || '');
  }
  const cls='w-full p-3 rounded-xl bg-[#1A1D24] text-white';
  return <section className="space-y-3">
    <h3 className="text-sm font-medium">OpenWrt Wake-on-LAN</h3>
    <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{setEditing(true);const s=await api('status');setDraft(s.draft || null);fill(s.draft || s.active);})}>Edit configuration</button>
    {editing && <div className="space-y-2">
      <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{const s=await api('status');setDraft(s.draft || null);fill(s.draft || s.active);})}>Reload saved configuration</button>
      <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{await api('reset');setDraft(null);setPrivateKey('');fill(null);setMessage('Setup reset. Saved configuration unchanged.');})}>Reset setup</button>
      <fieldset disabled={busy || !!draft} className="space-y-2">
        <label className="block">Router IPv4<input className={cls} value={host} onChange={e=>setHost(e.target.value)}/></label>
        <label className="block">TV MAC<input className={cls} value={mac} onChange={e=>setMac(e.target.value)}/></label>
        <label className="block">LAN interface<input className={cls} value={iface} onChange={e=>setIface(e.target.value)}/></label>
        <label className="block">Router SSH host fingerprint<input className={cls} placeholder="SHA256:..." value={pin} onChange={e=>setPin(e.target.value)}/></label>
        <label className="block">Existing SSH private key (optional)
          <textarea className={cls} value={privateKey} onChange={e=>setPrivateKey(e.target.value)} rows={5} autoComplete="off" spellCheck={false} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"/>
        </label>
        <p className="text-xs">Paste your existing unencrypted id_ed25519 private key to reuse the public key already authorized on OpenWrt. Leave empty to generate a new key. The private key is stored on the wake gateway, not in browser storage.</p>
      </fieldset>
      {!draft && <button type="button" className={cls} disabled={busy || !host || !mac || !pin} onClick={()=>act(async()=>{try {setDraft(await api('prepare',{host,mac,iface,pin,privateKey}));setMessage(privateKey ? 'Existing key imported. Test SSH and Wake-on-LAN.' : 'Install the public key on OpenWrt before testing.');} finally {setPrivateKey('');}})}>{privateKey ? 'Import existing SSH key' : 'Generate new SSH key'}</button>}
      {draft && <>
        <p className="text-xs">If generating a new key, append this restricted public key line to /etc/dropbear/authorized_keys. If importing an already authorized key, test it directly. Existing unrestricted keys retain their existing permissions.</p>
        <textarea className={cls} readOnly value={draft.public} rows={5}/>
        <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{await navigator.clipboard.writeText(draft.public);setMessage('Public key copied');})}>Copy public key</button>
        <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{setDraft({...draft,tested:false});setDraft(await api('test'));setMessage('SSH and wake command succeeded. Verify TV boots.');})}>Test SSH and Wake-on-LAN</button>
        <button type="button" className={cls} disabled={busy || !draft.tested} onClick={()=>act(async()=>{await api('save');const s=await api('status');if (!s.active || s.draft) throw new Error('Save not confirmed. Reload configuration and retry.');setDraft(null);fill(s.active);setEditing(false);setMessage('Configuration saved and verified');})}>Save configuration</button>
      </>}
      <button type="button" className={cls} disabled={busy} onClick={()=>{setPrivateKey('');setEditing(false);}}>Close</button>
    </div>}
    <button type="button" className={cls} disabled={busy} onClick={()=>act(async()=>{const s=await api('status');if (!s.active) {setEditing(true);setDraft(s.draft || null);fill(s.draft);setMessage('No saved configuration. Test SSH, then press Save configuration.');return;}await api('');setMessage('Wake command accepted. Check TV.');})}>Test saved Wake-on-LAN</button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
