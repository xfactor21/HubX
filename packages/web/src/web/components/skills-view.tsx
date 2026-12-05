import { useEffect, useState } from 'react';
import { formatBytes } from '../../../../../hubx-core/releases';
import type { LocalState, Result } from '../../../../../hubx-core/contracts';
import { SKILLS_CHECKED, hostInfo, hostSupport, installTargets, skillDocs, skills, supportLabel, supportsTarget, supportsZip, zipFiles, type HostId, type InstallTarget, type Scope, type SkillEntry, type SkillPlan } from '../../../../../hubx-core/skills';
import { hub } from '../lib/hubx';
import { Modal } from './modal';

const hostIds = Object.keys(hostInfo) as HostId[];
const origin = (s: SkillEntry) => s.repo === 'anthropics/skills' ? 'Anthropic' : s.repo === 'openai/plugins' ? 'OpenAI plugins' : 'morluto/rea';
const short = (c: string) => c.slice(0, 7);
type Act = (fn: () => Promise<Result>) => Promise<Result>;

export function SkillsView({ native, local, act, openRea }: { native: boolean; local: LocalState; act: Act; openRea: () => void }) {
  const [host, setHost] = useState<HostId | 'all'>('all');
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<SkillEntry | null>(null);
  const categories = ['All', ...new Set(skills.map(s => s.category))];
  const q = query.trim().toLowerCase();
  const list = skills.filter(s => (host === 'all' || s.hosts.includes(host)) && (category === 'All' || s.category === category) && [s.title, s.name, s.description, s.category, origin(s), s.license].join(' ').toLowerCase().includes(q));
  const installed = Object.values(local.skillInstalls);
  return <section className="skills-view" aria-labelledby="skills-title">
    <div className="skills-head"><div><p className="eyebrow">SKILLS · {skills.length} CURATED · REVIEWED {SKILLS_CHECKED}</p><h2 id="skills-title">Agent skills, pinned and explained.</h2><p>Each entry is pinned to a reviewed source commit with per-file SHA-256 records. HubX bundles no skill content: installing downloads only the pinned files, verifies them, then writes one new folder. Bundled scripts are never run.</p></div>
      <div className="skills-count"><strong>{installed.length}</strong><span>installed by HubX</span></div></div>
    <ul className="host-matrix" aria-label="Supported hosts">{hostIds.map(h => <li key={h} className={host === h ? 'active' : ''}><strong>{hostInfo[h].label}</strong><span>{hostInfo[h].method}</span><code>{hostInfo[h].user}</code><small>Project: {hostInfo[h].project}</small><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(hostInfo[h].docs))}>Official docs ↗</button></li>)}</ul>
    <p className="scope-note"><strong>Personal (user-global)</strong> means this OS user’s folder for that host, not every agent on the PC. <strong>Project</strong> writes inside a repository you choose. Claude Desktop does not read local folders; export a ZIP and upload it in Customize › Skills.</p>
    <section className="toolbar" aria-label="Skill filters"><div className="search-wrap"><span aria-hidden="true">⌕</span><input aria-label="Search skills" type="search" placeholder="Search skills, sources or licenses" value={query} onChange={e => setQuery(e.target.value)} /></div>
      <div className="filter-row"><button type="button" className={`filter ${host === 'all' ? 'active' : ''}`} aria-pressed={host === 'all'} onClick={() => setHost('all')}>All hosts</button>{hostIds.map(h => <button type="button" key={h} className={`filter ${host === h ? 'active' : ''}`} aria-pressed={host === h} onClick={() => setHost(h)}>{hostInfo[h].label}</button>)}</div>
      <div className="filter-row">{categories.map(c => <button type="button" key={c} className={`filter ${category === c ? 'active' : ''}`} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div></section>
    <div className="skill-grid" aria-live="polite">{list.map(s => <article className={`skill-card ${s.id === 'rea' ? 'featured' : ''}`} key={s.id}>
      <div className="card-top"><span className="skill-origin">{origin(s)}</span><span className="status">{s.delivery === 'rea-setup' ? 'Skill + MCP' : `${s.files.length} files · ${formatBytes(s.bytes)}`}</span></div>
      <span className="category-label">{s.category}</span><h3>{s.title}</h3><p>{s.description}</p>
      <div className="host-chips">{hostIds.map(h => <span key={h} className={`chip ${hostSupport(s, h)}`} title={supportLabel[hostSupport(s, h)]}>{hostInfo[h].label}</span>)}</div>
      <div className="card-meta"><span className="license">{s.license}</span><span>@{short(s.commit)}</span></div>
      <div className="card-actions"><button className="secondary" type="button" onClick={() => setSelected(s)}>Details</button>{s.id === 'rea' ? <button className="primary" type="button" onClick={openRea}>Setup walkthrough</button> : <button className="primary" type="button" onClick={() => setSelected(s)}>Review & install</button>}</div>
    </article>)}{!list.length && <div className="empty">No skill matches. Try another host, category or search.</div>}</div>
    {selected && <SkillDialog skill={selected} native={native} local={local} act={act} close={() => setSelected(null)} openRea={() => { setSelected(null); openRea(); }} />}
  </section>;
}

function SkillDialog({ skill, native, local, act, close, openRea }: { skill: SkillEntry; native: boolean; local: LocalState; act: Act; close: () => void; openRea: () => void }) {
  const targets = (Object.keys(installTargets) as InstallTarget[]).filter(t => supportsTarget(skill, t));
  const [target, setTarget] = useState<InstallTarget | null>(targets[0] ?? null);
  const [scope, setScope] = useState<Scope>('user');
  const [project, setProject] = useState<string | null>(null);
  const [plan, setPlan] = useState<SkillPlan | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (native) void hub().skillContext().then(c => setProject(c.project ?? null)); }, [native]);
  const scopedProject = scope === 'project' ? project : null;
  useEffect(() => { setPlan(null); setReviewed(false); }, [target, scope, scopedProject]);
  const records = Object.values(local.skillInstalls).filter(r => r.id === skill.id);
  const preview = async () => { if (!target) return; setBusy(true); try { const r = await hub().planSkill({ id: skill.id, target, scope }); if (r.plan) setPlan(r.plan); else await act(async () => r); } finally { setBusy(false); } };
  const install = async () => { if (!plan || !target) return; setBusy(true); try { const r = await act(() => hub().installSkill({ id: skill.id, target, scope }, plan.destination)); if (r.ok) await preview(); } finally { setBusy(false); } };
  const files = zipFiles(skill);
  return <Modal title={skill.title} close={close} wide>
    <p className="dialog-kicker">{origin(skill)} · {skill.category} · <code>{skill.name}</code></p>
    <p className="dialog-description">{skill.description}</p>
    <div className="detail-grid"><div className="detail-block"><strong>License</strong><span>{skill.license}</span></div><div className="detail-block"><strong>Pinned source</strong><span>{skill.repo} @ {short(skill.commit)} · source updated {skill.sourceUpdatedAt.slice(0, 10)} · reviewed {skill.checkedAt}</span></div><div className="detail-block"><strong>Needs</strong><span>{skill.requirements}</span></div></div>
    <p className="caveat-line">{skill.caveat}</p>
    <div className="dialog-actions"><button className="secondary" type="button" onClick={() => act(() => hub().openOfficial(skill.sourceUrl))}>Pinned source ↗</button><button className="secondary" type="button" onClick={() => act(() => hub().openOfficial(skill.licenseUrl))}>License ↗</button></div>
    <h3>Host compatibility</h3>
    <table className="host-table"><thead><tr><th>Host</th><th>Method</th><th>Personal</th><th>Project</th></tr></thead><tbody>{hostIds.map(h => { const sup = hostSupport(skill, h); return <tr key={h}><td>{hostInfo[h].label}</td><td><span className={`chip ${sup}`}>{supportLabel[sup]}</span></td><td><code>{sup === 'folder' ? hostInfo[h].user.replace('<name>', skill.name) : sup === 'zip' ? 'ZIP upload' : sup === 'rea' ? 'REA setup' : '—'}</code></td><td><code>{sup === 'folder' ? hostInfo[h].project.replace('<name>', skill.name) : '—'}</code></td></tr>; })}</tbody></table>
    {skill.delivery === 'rea-setup' ? <section className="registration"><h3>Use the REA walkthrough</h3><p>Copying REA’s SKILL.md alone does not register its MCP server or expose any tools. The walkthrough checks prerequisites, previews the exact upstream setup and asks for approval.</p><button className="primary" type="button" onClick={openRea}>Open REA setup walkthrough</button></section> :
    <section className="registration skill-install"><h3>Install a local folder</h3>
      {!targets.length ? <p>No folder-based host is marked compatible. Use ZIP export for Claude Desktop, or install manually after your own review.</p> : <>
      <fieldset className="segmented" aria-label="Host">{targets.map(t => <button key={t} type="button" aria-pressed={target === t} className={target === t ? 'active' : ''} onClick={() => setTarget(t)}>{installTargets[t].label}</button>)}</fieldset>
      <fieldset className="segmented" aria-label="Scope"><button type="button" aria-pressed={scope === 'user'} className={scope === 'user' ? 'active' : ''} onClick={() => setScope('user')}>Personal (this OS user)</button><button type="button" aria-pressed={scope === 'project'} className={scope === 'project' ? 'active' : ''} onClick={() => setScope('project')}>Project folder</button></fieldset>
      {scope === 'project' && <div className="project-row"><code>{project ?? 'No project selected'}</code><button className="secondary" type="button" disabled={!native} onClick={async () => { const r = await hub().chooseProject(); if (r.project) setProject(r.project); else if (!r.cancelled) await act(async () => r); }}>Choose folder…</button></div>}
      <div className="dialog-actions"><button className="secondary" type="button" disabled={!native || busy || (scope === 'project' && !project)} onClick={preview}>Preview destination</button></div>
      {!native && <p className="error-text">Desktop app required: browser preview cannot read or write agent folders.</p>}
      {plan && <div className={`plan-card ${plan.state}`} aria-live="polite"><strong>{plan.state === 'ready' ? 'Ready: one new folder' : plan.state === 'exists-pinned' ? 'Already present (identical)' : plan.state === 'exists-different' ? 'Conflict: different folder exists' : 'Blocked'}</strong>
        {plan.destination && <code>{plan.destination}</code>}{plan.resolvedBase !== plan.base && <small>Skills folder is a link resolving to <code>{plan.resolvedBase}</code></small>}
        {plan.reason && <small>{plan.reason}</small>}
        <small>{plan.files.length} files · {formatBytes(plan.bytes)} from raw.githubusercontent.com at commit {short(skill.commit)}. Each file must match its pinned size and SHA-256; files are written non-executable and nothing runs.</small>
        {plan.state === 'ready' && <><label className="scan-consent-check"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} aria-label="I reviewed the source and license" /><span>I reviewed the source and license and want this folder created.</span></label>
        <button className="primary" type="button" disabled={!reviewed || busy} onClick={install}>{busy ? 'Downloading and verifying…' : 'Download verified files & install'}</button></>}
      </div>}</>}
    </section>}
    {supportsZip(skill) && <section className="registration"><h3>Claude Desktop / claude.ai</h3><p>Exports <code>{skill.name}.zip</code> with a single top-level <code>{skill.name}/</code> folder ({files.length} verified files). Upload it yourself in Claude: Customize › Skills, then enable it. HubX never signs in or uploads.</p><div className="dialog-actions"><button className="secondary" type="button" disabled={!native || busy} onClick={async () => { setBusy(true); try { await act(() => hub().exportSkillZip(skill.id)); } finally { setBusy(false); } }}>Export verified ZIP…</button><button className="text-button" type="button" onClick={() => act(() => hub().openOfficial(skillDocs.claudeUpload))}>Upload guide ↗</button></div></section>}
    {records.length > 0 && <section className="managed-section"><h3>Installed by HubX</h3>{records.map(r => <div className="managed-item" key={r.key}><span><strong>{installTargets[r.target].label} · {r.scope === 'user' ? 'Personal' : 'Project'}</strong><small>{r.destination} · {r.installedAt.slice(0, 10)}</small></span><button className="secondary mini-button" type="button" disabled={busy} onClick={async () => { if (window.confirm(`Remove ${r.destination}? HubX deletes it only if every file is unchanged.`)) { await act(() => hub().removeSkill(r.key)); setPlan(null); } }}>Remove</button></div>)}</section>}
    <details className="file-list"><summary>{files.length} pinned files</summary><ul>{files.map(f => <li key={f.path}><code>{f.path}</code><small>{formatBytes(f.bytes)} · {f.sha256.slice(0, 12)}…</small></li>)}</ul></details>
    <p className="setup-footnote">A folder on disk is not proof the host loaded it. Restart or reload the host and confirm the skill appears there. Runtime dependencies and companion tools are separate.</p>
  </Modal>;
}
