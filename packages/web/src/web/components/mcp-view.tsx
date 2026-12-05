import { useState } from 'react';
import { canReviewMcp, claudeDesktopStdioDocs, mcpCatalog, mcpHostDocs, mcpHosts, mcpTransports, type McpEntry, type McpHost, type McpReview, type McpTransport } from '../../../../../hubx-core/mcp';
import { hub } from '../lib/hubx';
import { Modal } from './modal';

const hostKeys = Object.keys(mcpHosts) as McpHost[];
const transportKeys = Object.keys(mcpTransports) as McpTransport[];
const statuses = {
  ready: 'Ready for review · not applied',
  managed: 'Configuration matches the HubX write',
  conflict: 'A matching name already exists and is not owned by HubX. Nothing will be overwritten.',
  changed: 'Configuration changed since HubX wrote it. Undo is blocked to preserve your edits. If you added another entry via HubX, review and undo the latest entry first.',
};
const hostInstructions = (entry: McpEntry, host: McpHost) => {
  if (host === 'claude-desktop') return entry.transport === 'hosted'
    ? 'Use Claude’s Custom connectors in your account, if available to your plan and organization. Do not add a hosted URL to the local stdio JSON file.'
    : 'Follow the host’s local stdio setup. Review the program that the host will run, and keep credentials in your own supported settings.';
  if (host === 'claude-code') return 'Project configuration lives in .mcp.json at the project root. Use only trusted projects; this file can be shared with collaborators. For Personal scope, follow the host guide.';
  return 'Personal scope uses ~/.codex/config.toml, or config.toml in CODEX_HOME when set. Both Codex surfaces can use the same local profile.';
};

function McpDetails({ entry, initialHost, native, close, openRelated }: { entry: McpEntry; initialHost: McpHost | ''; native: boolean; close: () => void; openRelated: (route: 'rea' | 'voicebox') => void }) {
  const [host, setHost] = useState<McpHost>(initialHost && entry.hosts.includes(initialHost) ? initialHost : entry.hosts[0]!);
  const [review, setReview] = useState<McpReview>();
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [written, setWritten] = useState(false);
  const canReview = canReviewMcp(entry, host);
  const canWrite = native && (window as Window & { electronAPI?: { platform?: string } }).electronAPI?.platform === 'linux';
  const open = async (url: string) => {
    try { const r = await hub().openOfficial(url); if (!r.ok) setFeedback(r.message ?? 'Could not open the official link.'); }
    catch { setFeedback('Could not open the official link.'); }
  };
  const run = async (operation: 'review' | 'apply' | 'undo') => {
    const token = review?.token;
    if (busy) return;
    setBusy(true); setFeedback(''); setReview(undefined); setAccepted(false);
    try {
      if (operation === 'review') {
        const r = await hub().mcpReview(entry.id, host);
        setReview(r.review);
        if (!r.ok && !r.cancelled) setFeedback(r.message ?? 'Configuration review failed.');
      } else if (token && accepted) {
        const r = await (operation === 'apply' ? hub().mcpApply(token, true) : hub().mcpUndo(token, true));
        if (r.ok) setWritten(operation === 'apply');
        setFeedback(r.cancelled ? 'No changes made. Review again to continue.' : r.message ?? 'Operation did not complete.');
      }
    } catch { setFeedback('The desktop action did not complete. Review the target again to confirm its state.'); }
    finally { setBusy(false); }
  };
  return <Modal wide title={entry.name} close={close}>
    <p className="dialog-kicker">{mcpTransports[entry.transport]} · publisher guide</p>
    <dl className="detail-grid mcp-details">
      {Object.entries({ Distribution:entry.package, Runtime:entry.runtime, 'Account & credentials':entry.credentials, License:entry.license, Permissions:entry.permissions, ...(entry.url ? { Endpoint:entry.url } : {}) }).map(([label, value]) =>
        <div className="detail-block" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="dialog-actions"><button className="secondary" onClick={()=>void open(entry.docs)}>Official server guide ↗</button>
      {entry.route && <button className="secondary" onClick={()=>openRelated(entry.route!)}>{entry.route==='rea'?'Open existing REA setup':'Open existing Voicebox guide'}</button>}</div>
    <section className="mcp-setup">
      <h3>Host setup</h3>
      <label className="mcp-field">Setup host<select aria-label="Setup host" value={host} disabled={busy} onChange={e=>{setHost(e.target.value as McpHost);setReview(undefined);setAccepted(false);setFeedback('');setWritten(false);}}>
        {entry.hosts.map(h=><option value={h} key={h}>{mcpHosts[h]}</option>)}</select></label>
      <p>{hostInstructions(entry, host)} Host and account eligibility can vary; check both official guides.</p>
      <div className="mcp-status"><div><strong>Configuration</strong><span>{review ? statuses[review.status] : written ? 'Written · reload the host' : canReview ? 'Not checked' : 'Manual setup · not checked'}</span></div>
        <div><strong>Runtime</strong><span>Not verified · check tools and permissions in the host</span></div></div>
      {!native && <p className="mcp-hint">Browser preview: guides only. HubX cannot read or write local host settings here.</p>}
      {native && !canWrite && <p className="mcp-hint">Use the manual guide on this OS. Native MCP configuration writes are enabled only on Linux in this preview.</p>}
      {!canReview && <p className="mcp-hint">Guide only. HubX does not install packages, start local servers, configure credentials, or create account connections.</p>}
      <div className="dialog-actions">
        <button className="secondary" onClick={()=>void open(host==='claude-desktop'&&entry.transport==='stdio'?claudeDesktopStdioDocs:mcpHostDocs[host])}>Official host guide ↗</button>
        {canReview && canWrite && <button className="primary" disabled={busy} onClick={()=>void run('review')}>{busy ? 'Working…' : host==='claude-code' ? 'Choose project & review' : 'Review configuration'}</button>}
      </div>
      {review && <div className="mcp-review">
        <strong>Target file</strong><code>{review.target}</code>
        <strong>Connection entry only</strong><pre>{review.snippet}</pre>
        {review.token && <p>Stop or close the host before writing or undoing a change.</p>}
        {review.token && <><p>{review.status==='managed'
          ? review.hasBackup ? 'Undo restores the original backed-up file only while the exact HubX version is still on disk.' : 'Undo removes this unchanged file because HubX created it.'
          : review.hasBackup ? 'HubX saves the original to private local backup storage and leaves unrelated entries in place. Backups may contain settings already on disk; keep the app data folder private.' : 'A new local config file will be created. HubX records that no original existed.'}</p>
          <label className="mcp-consent"><input type="checkbox" aria-label="I reviewed this target and change" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/> I reviewed this target and change</label>
          <button className={review.status==='managed'?'secondary':'primary'} disabled={!accepted||busy} onClick={()=>void run(review.status==='managed'?'undo':'apply')}>{review.status==='managed'?'Undo reviewed change':'Apply reviewed configuration'}</button></>}
      </div>}
      {feedback && <output className="mcp-feedback">{feedback}</output>}
    </section>
  </Modal>;
}

export function McpView({ native, openRea, openVoicebox }: { native: boolean; openRea: () => void; openVoicebox: () => void }) {
  const [query, setQuery] = useState('');
  const [transport, setTransport] = useState<McpTransport | ''>('');
  const [host, setHost] = useState<McpHost | ''>('');
  const [selected, setSelected] = useState<McpEntry>();
  const entries = mcpCatalog.filter(s=>(!transport||s.transport===transport)&&(!host||s.hosts.includes(host))&&
    [s.name,s.package,s.permissions,s.credentials].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="mcp-catalog" aria-label="MCP server catalog">
    <header className="mcp-head"><div><p className="eyebrow">HUBX / CONNECTORS</p><h2>MCP servers</h2><p>Browse what each server can access before connecting it to your agent.</p></div>
      <div className="mcp-tallies">{transportKeys.map(t=><div key={t}><strong>{mcpCatalog.filter(s=>s.transport===t).length}</strong><span>{mcpTransports[t]}</span></div>)}</div></header>
    <div className="mcp-filters">
      <label className="mcp-field">Search servers<input type="search" aria-label="Search servers" placeholder="Name, package or capability" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label className="mcp-field">Transport<select aria-label="Transport" value={transport} onChange={e=>setTransport(e.target.value as McpTransport|'')}><option value="">All transports</option>{transportKeys.map(t=><option key={t} value={t}>{mcpTransports[t]}</option>)}</select></label>
      <label className="mcp-field">Host<select aria-label="Host" value={host} onChange={e=>setHost(e.target.value as McpHost|'')}><option value="">All hosts</option>{hostKeys.map(h=><option key={h} value={h}>{mcpHosts[h]}</option>)}</select></label>
    </div>
    <p className="mcp-index-label" aria-live="polite">{entries.length} of {mcpCatalog.length} servers <span>·</span> Host filters indicate setup paths, not live compatibility tests.</p>
    <div className="mcp-index">{entries.map(s=><article className="mcp-row" key={s.id} data-server={s.id}>
      <div><h3>{s.name}</h3><span className={`mcp-badge ${s.transport}`}>{mcpTransports[s.transport]}</span></div>
      <p>{s.permissions}</p>
      <button className="secondary" aria-label={`Setup details: ${s.name}`} onClick={()=>setSelected(s)}>{s.reviewedWrite?'Setup details':'View guide'}</button>
    </article>)}</div>
    {!entries.length && <div className="empty">No servers match these filters.</div>}
    {selected && <McpDetails entry={selected} initialHost={host} native={native} close={()=>setSelected(undefined)} openRelated={route=>{setSelected(undefined);if(route==='rea')openRea();else openVoicebox();}}/>}
  </section>;
}
