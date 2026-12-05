import { useState } from 'react';
import type { LocalState, Result } from '../../../../../hubx-core/contracts';
import { REA_ENGINE, REA_VERSION, reaClients, skillById, skillDocs, type ReaClient, type ReaDoctor, type ReaPlan, type ReaPrereqs } from '../../../../../hubx-core/skills';
import { hub } from '../lib/hubx';
import { Modal } from './modal';

type Act = (fn: () => Promise<Result>) => Promise<Result>;
const rea = skillById('rea')!;
const pkg = `rea-agents@${REA_VERSION}`;
const label = (c: ReaClient) => reaClients.find(r => r.client === c)!.label;
const manual = (c: ReaClient) => `npx -y ${pkg} setup --client ${c}${c === 'claude_desktop' ? ' --skill=false' : ''} --dry-run`;

export function ReaPanel({ local, open }: { local: LocalState; open: () => void }) {
  const done = Object.values(local.reaSetups).filter(Boolean);
  return <section className="rea-panel" aria-labelledby="rea-title">
    <div className="rea-copy"><p className="eyebrow">FEATURED SKILL · MORLUTO/REA · NPM {pkg}</p>
      <h2 id="rea-title">Reverse Engineer Anything</h2>
      <p>An agent workflow skill plus an MCP server with 207 analysis tools for artifacts you are authorised to inspect: binaries, Android apps, JavaScript bundles and more. HubX walks you through the upstream setup — previewed first, applied only after you approve.</p>
      <div className="rea-facts"><span><strong>207</strong> MCP tools</span><span><strong>v42</strong> skill workflow</span><span><strong>Node</strong> {REA_ENGINE}</span><span><strong>MIT</strong> license</span></div>
    </div>
    <div className="rea-side">
      <ol className="rea-steps"><li>Check Node.js and agent hosts</li><li>Preview the exact config + skill changes</li><li>Approve; HubX backs up configs first</li><li>Restart the host and confirm the tools live</li></ol>
      {done.length > 0 && <p className="rea-done">Applied for {done.map(d => label(d!.client)).join(', ')}</p>}
      <div className="card-actions"><button className="primary" type="button" onClick={open}>Start REA setup</button></div>
    </div>
  </section>;
}

export function ReaDialog({ native, local, act, close }: { native: boolean; local: LocalState; act: Act; close: () => void }) {
  const [pre, setPre] = useState<ReaPrereqs | null>(null);
  const [client, setClient] = useState<ReaClient>('codex');
  const [consent, setConsent] = useState(false);
  const [plan, setPlan] = useState<ReaPlan | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [doctor, setDoctor] = useState<ReaDoctor | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const run = async <T extends Result>(what: string, fn: () => Promise<T>) => {
    setBusy(what); setError('');
    try { const r = await fn(); if (!r.ok) setError(r.message || 'The step did not complete.'); else if (r.state || r.message) await act(async () => r); return r; }
    catch (e) { setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); return null; }
    finally { setBusy(null); }
  };
  const pick = (c: ReaClient) => { setClient(c); setPlan(null); setConfirm(false); setDoctor(null); setError(''); };
  const record = local.reaSetups[client];
  const info = pre?.clients.find(c => c.client === client);
  const blocked = !!pre && (!pre.node.compatible || !pre.npx);
  const aligned = !!doctor && doctor.registration === 'aligned' && (client === 'claude_desktop' || doctor.skill === 'aligned');
  return <Modal title="Set up Reverse Engineer Anything" close={close} wide>
    <p className="dialog-kicker">morluto/rea · npm {pkg} · {rea.license}</p>
    <p className="dialog-description">HubX runs REA’s own setup command for one host at a time. It first verifies the npm registry integrity against the reviewed pin, runs a dry run, shows you every change, and only then applies it. Native decompiler providers (Ghidra, Hopper, IDA, jadx) are never installed by HubX.</p>
    {!native && <p className="error-text">Desktop app required: the browser preview cannot check Node.js or change agent configuration. The manual commands below work in any terminal.</p>}

    <ol className="rea-flow">
      <li className={pre ? 'done' : ''}><h3>1 · Prerequisites</h3>
        <p>Needs Node.js {REA_ENGINE} with npm/npx on PATH. Static JavaScript analysis needs no native provider.</p>
        <button className="secondary" type="button" disabled={!native || !!busy} onClick={async () => { const r = await run('pre', () => hub().reaPrereqs()); if (r?.prereqs) setPre(r.prereqs); }}>{busy === 'pre' ? 'Checking…' : pre ? 'Check again' : 'Check prerequisites'}</button>
        {pre && <ul className="rea-checks">
          <li className={pre.node.compatible ? 'ok' : 'bad'}><strong>Node.js</strong><span>{pre.node.found ? `${pre.node.version} · ${pre.node.compatible ? 'compatible' : `needs ${REA_ENGINE}`}` : 'Not found on PATH — install the current LTS from nodejs.org'}</span></li>
          <li className={pre.npx ? 'ok' : 'bad'}><strong>npm / npx</strong><span>{pre.npx ? 'Found beside Node.js' : 'Not found beside Node.js'}</span></li>
          {pre.ps !== null && <li className={pre.ps ? 'ok' : 'warn'}><strong>ps (Linux)</strong><span>{pre.ps ? 'Available for child-process ownership checks' : 'Missing: install procps for clean MCP shutdown'}</span></li>}
          {pre.clients.map(c => <li key={c.client} className={c.detected ? 'ok' : 'warn'}><strong>{c.label}</strong><span>{c.detected ? 'Profile found' : 'Not detected (setup still previews)'} · <code>{c.profile}</code>{c.note && <small>{c.note}</small>}</span></li>)}
        </ul>}
      </li>

      <li className={plan ? 'done' : ''}><h3>2 · Choose a host</h3>
        <fieldset className="segmented" aria-label="REA host">{reaClients.map(c => <button key={c.client} type="button" aria-pressed={client === c.client} className={client === c.client ? 'active' : ''} onClick={() => pick(c.client)}>{c.label}</button>)}</fieldset>
        {client === 'claude_desktop' ? <p className="caveat-line">Claude Desktop: HubX registers the MCP server only (<code>--skill=false</code>), because upstream would place the skill in a Codex folder. Quit Claude Desktop fully (including the tray icon) before applying, then import the skill ZIP below in Customize › Skills.</p>
          : client === 'codex' ? <p className="scope-note">Codex CLI and the Codex desktop app share <code>~/.codex/config.toml</code> and <code>~/.agents/skills</code>.</p>
          : <p className="scope-note">Claude Code: registers in <code>~/.claude.json</code> and installs the skill under <code>~/.claude/skills</code>.</p>}
        {info && !info.detected && <p className="setup-footnote">{info.label} was not detected. The preview will still show what would be created.</p>}
        {record && <p className="rea-done">Applied {record.appliedAt.slice(0, 16).replace('T', ' ')} · {record.actions.join(', ') || 'no actions'}{record.backups.length > 0 && <> · backups: <code>{record.backups.join(', ')}</code></>}</p>}
      </li>

      <li className={plan ? 'done' : ''}><h3>3 · Consent and preview</h3>
        <label className="scan-consent-check"><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setPlan(null); }} aria-label="Allow npm registry check and REA dry run" /><span>Allow HubX to read npm registry metadata and run <code>npx -y {pkg} setup --dry-run</code>. This downloads the package into your npm cache; nothing is configured yet.</span></label>
        <button className="secondary" type="button" disabled={!native || !consent || blocked || !!busy} onClick={async () => { setPlan(null); setConfirm(false); setDoctor(null); const r = await run('preview', () => hub().reaPreview(client, true)); if (r?.plan) setPlan(r.plan); }}>{busy === 'preview' ? 'Verifying integrity and planning…' : 'Preview exact changes'}</button>
        {blocked && <p className="error-text">Fix the prerequisites above first.</p>}
        {plan && <div className="plan-card ready rea-plan" aria-live="polite"><strong>{plan.actions.length} planned change{plan.actions.length === 1 ? '' : 's'} for {label(plan.client)}</strong>
          <small>Registry integrity matched the reviewed pin <code>{plan.integrity.slice(0, 22)}…</code></small>
          <ul>{plan.actions.map(a => <li key={a.id}><span className="chip rea">{a.kind === 'configure_client' ? 'Register MCP' : 'Install skill'}</span><code>{a.target}</code><small>{a.operation}{a.backupPath ? ` · upstream backup ${a.backupPath}` : ''}{a.detail ? ` · ${a.detail}` : ''}</small></li>)}</ul>
          <small>Before applying, HubX also copies each existing config file to its own backup folder. Existing MCP servers and settings are kept; only the <code>rea</code> entry is added or updated.</small>
        </div>}
      </li>

      <li className={doctor ? 'done' : ''}><h3>4 · Apply</h3>
        <label className="scan-consent-check"><input type="checkbox" disabled={!plan} checked={confirm} onChange={e => setConfirm(e.target.checked)} aria-label="I reviewed these changes" /><span>I reviewed these changes{client === 'claude_desktop' ? ' and Claude Desktop is fully quit' : ''}.</span></label>
        <button className="primary" type="button" disabled={!plan || !confirm || !!busy} onClick={async () => { const r = await run('apply', () => hub().reaApply(plan!.planId)); setPlan(null); setConfirm(false); if (r?.doctor) setDoctor(r.doctor); }}>{busy === 'apply' ? 'Applying REA setup…' : 'Apply reviewed setup'}</button>
      </li>

      <li><h3>5 · Verify</h3>
        <div className="dialog-actions"><button className="secondary" type="button" disabled={!native || !consent || blocked || !!busy} onClick={async () => { const r = await run('doctor', () => hub().reaDoctor(client, true)); if (r?.doctor) setDoctor(r.doctor); }}>{busy === 'doctor' ? 'Running doctor…' : 'Run REA doctor'}</button></div>
        {doctor && <div className="rea-verify">
          <div className={`verify-tier ${aligned ? 'ok' : 'warn'}`}><strong>Configuration {aligned ? 'aligned' : 'not aligned yet'}</strong><span>Registration: {doctor.registration} · Skill: {client === 'claude_desktop' ? 'ZIP import (manual)' : doctor.skill} · REA {doctor.packageVersion ?? '?'} · workflow v{doctor.skillVersion ?? '?'} · {doctor.toolCount ?? '?'} tools in catalog</span></div>
          <div className="verify-tier pending"><strong>Live tools in the host: {doctor.liveServer === 'connected' ? 'connected' : 'not verified'}</strong><span>HubX cannot see inside the agent. Restart {label(client)}, open a new session and ask it to call <code>binary_session</code>. Only a successful call proves the tools are live.</span></div>
          {doctor.checks.filter(c => !c.ok).length > 0 && <details className="file-list"><summary>{doctor.checks.filter(c => !c.ok).length} optional checks not met (often native providers)</summary><ul>{doctor.checks.filter(c => !c.ok).map(c => <li key={c.name}><code>{c.name}</code><small>{c.detail}</small></li>)}</ul></details>}
        </div>}
      </li>
    </ol>
    {error && <p className="error-text" role="alert">{error}</p>}

    <section className="registration"><h3>Claude Desktop skill ZIP</h3><p>Exports <code>{rea.name}.zip</code> from the integrity-checked npm package ({rea.npmFiles?.length} files, top-level <code>{rea.name}/</code>). Upload it yourself in Claude: Customize › Skills. HubX never uploads.</p>
      <div className="dialog-actions"><button className="secondary" type="button" disabled={!native || !!busy} onClick={async () => { setBusy('zip'); try { await act(() => hub().exportSkillZip('rea')); } finally { setBusy(null); } }}>{busy === 'zip' ? 'Downloading and verifying…' : 'Export verified ZIP…'}</button><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(skillDocs.claudeUpload))}>Upload guide ↗</button></div></section>

    <details className="file-list rea-manual"><summary>Manual commands (any terminal)</summary>
      <p>Pin the version. Run the dry run first, read the plan, then repeat with <code>--yes</code> instead of <code>--dry-run</code>.</p>
      <ul>{reaClients.map(c => <li key={c.client}><small>{c.label}</small><code>{manual(c.client)}</code></li>)}<li><small>Health check</small><code>npx -y {pkg} doctor --client {client}</code></li></ul>
    </details>
    <section className="rea-notes"><h3>Native providers</h3><p>Binary decompilation uses a provider you install and license yourself: Ghidra (free), Hopper (macOS/Linux), IDA, or jadx for Android. REA reports them as “not configured” until present. HubX does not download or configure them.</p>
      <div className="dialog-actions"><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(skillDocs.reaInstall))}>Installation docs ↗</button><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(skillDocs.reaClients))}>Client configuration ↗</button><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(skillDocs.reaNpm))}>npm 6.7.0 ↗</button><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(rea.licenseUrl))}>License ↗</button></div>
      <p className="setup-footnote">The repository main branch documents a newer workflow. HubX pins the published npm 6.7.0 artifact, whose bundled skill (workflow v42) matches its MCP server.</p></section>
  </Modal>;
}
