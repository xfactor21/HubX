import { test, expect, describe } from 'bun:test';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync } from '../packages/desktop/node_modules/fflate';
import { skills, skillById, validateEntry, safeRelativePath, nodeSatisfies, supportsTarget, supportsZip, hostSupport, rawUrl, installKey, allSkillLinks, REA_VERSION, type SkillEntry, type SkillInstall } from '../hubx-core/skills';
import { buildSkillZip, extractReaSkill, fetchReaSkill, fetchSkillFiles, installSkill, matchesFiles, planSkill, readTar, removeSkill } from '../packages/desktop/electron/skills-installer';
import { ReaController, childEnv, redact, sanitizeActions, summarizeDoctor, parseJson, type Exec } from '../packages/desktop/electron/rea';
import { Store } from '../packages/desktop/electron/store';

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const enc = (s: string) => new TextEncoder().encode(s);
async function withDir(fn: (p: string) => Promise<void>) { const p = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hubx-skill-'))); try { await fn(p); } finally { await fs.rm(p, { recursive: true, force: true }); } }

const content: Record<string, Uint8Array> = { 'SKILL.md': enc('---\nname: test-skill\ndescription: Test\n---\nBody\n'), 'scripts/run.sh': enc('#!/bin/sh\necho never-run\n'), 'references/a.md': enc('ref') };
const base = skills.find(s => s.repo === 'anthropics/skills' && s.delivery === 'files')!;
const files = Object.entries(content).map(([p, d]) => ({ path: p, sourcePath: `skills/test-skill/${p}`, bytes: d.length, sha256: sha(d) }));
const entry: SkillEntry = { ...base, id: 'test', name: 'test-skill', files, bytes: files.reduce((a, f) => a + f.bytes, 0), hosts: ['claude-code', 'codex-cli', 'codex-desktop', 'claude-desktop'] };
const served = (over: Record<string, Uint8Array> = {}) => {
  const calls: { url: string; redirect?: string }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url, redirect: init?.redirect });
    const f = entry.files.find(x => rawUrl(entry, x) === url); if (!f) return new Response('missing', { status: 404 });
    return new Response(over[f.path] ?? content[f.path]);
  }) as unknown as typeof fetch;
  return { fetcher, calls };
};
const signal = () => new AbortController().signal;
const verified = () => new Map(Object.entries(content));

describe('curated snapshot', () => {
  test('30 unique skills, every entry passes validation and pins a commit', () => {
    expect(skills).toHaveLength(30);
    expect(new Set(skills.map(s => s.id)).size).toBe(30);
    expect(new Set(skills.map(s => s.name)).size).toBe(30);
    for (const s of skills) expect([s.id, validateEntry(s)]).toEqual([s.id, []]);
  });
  test('REA is pinned to the npm 6.7.0 artifact, not repository main', () => {
    const rea = skillById('rea')!;
    expect(rea.delivery).toBe('rea-setup'); expect(rea.version).toBe(REA_VERSION);
    expect(rea.integrity).toBe('sha512-yhIx2ioJYYT1C/tONfYeitC6LhnKmCh+ZwRUOgYuhSc733lGhkkt73zhug9WmLgxoMdKuqIYGCoBfD4fXkOhFw==');
    expect(rea.npmFiles).toHaveLength(8); expect(rea.tarballBytes).toBe(6276963);
    expect(rea.licenseUrl).toContain('1d896e03b776453282beca7fd89338be778bfca2');
    expect(supportsTarget(rea, 'codex')).toBe(false);
    expect(hostSupport(rea, 'claude-code')).toBe('rea');
  });
  test('excluded and caveated sources', () => {
    expect(skills.some(s => s.name === 'doc-coauthoring')).toBe(false);
    for (const s of skills.filter(s => s.repo === 'openai/plugins')) { expect(s.hosts).not.toContain('claude-code'); expect(s.hosts).not.toContain('claude-desktop'); }
    expect(skills.filter(s => s.repo === 'anthropics/skills').every(s => s.commit === 'dbd4588f9e1033efb41dad4bef2f7947c8993d44')).toBe(true);
    expect(skills.filter(s => s.repo === 'openai/plugins').every(s => s.commit === '0722921d5542fc593105c27bd52630babd8b8c2a')).toBe(true);
  });
  test('all skill links are HTTPS and pinned sources point at reviewed repos', () => {
    for (const l of allSkillLinks()) expect(l).toStartWith('https://');
    for (const s of skills) expect(s.sourceUrl).toContain(s.repo);
  });
  test('safeRelativePath rejects traversal and Windows-hostile names', () => {
    for (const ok of ['SKILL.md', 'references/a.md', 'scripts/x (1).py']) expect(safeRelativePath(ok)).toBe(true);
    for (const bad of ['', '../x', 'a/../b', '/abs', 'a\\b', 'C:x', 'con', 'aux.txt', 'LPT1/x', 'trail.', 'trail /x', './a', 'a//b', 'x'.repeat(241), 'a/b?c']) expect([bad, safeRelativePath(bad)]).toEqual([bad, false]);
  });
  test('validateEntry catches tampered records', () => {
    expect(validateEntry({ ...entry, commit: 'main' })).toContain('commit is not pinned');
    expect(validateEntry({ ...entry, repo: 'evil/skills' })).toContain('unapproved repository');
    expect(validateEntry({ ...entry, files: [...entry.files, { ...entry.files[0]!, path: 'skill.md' }] }).some(e => e.startsWith('case collision'))).toBe(true);
    expect(validateEntry({ ...entry, bytes: 1 })).toContain('byte total mismatch');
    expect(validateEntry({ ...entry, files: entry.files.filter(f => f.path !== 'SKILL.md'), bytes: 0 })).toContain('missing SKILL.md');
  });
  test('nodeSatisfies matches the REA engine range', () => {
    for (const [v, ok] of [['v22.19.0', true], ['22.18.9', false], ['v23.5.0', false], ['v24.11.0', true], ['v24.10.9', false], ['v25.9.0', false], ['v26.0.0', true], ['v26.8.2', true], ['nope', false]] as const) expect([v, nodeSatisfies(v)]).toEqual([v, ok]);
  });
});

describe('pinned downloads', () => {
  test('downloads, verifies and forbids redirects', async () => {
    const { fetcher, calls } = served();
    const data = await fetchSkillFiles(entry, signal(), fetcher);
    expect([...data.keys()].sort()).toEqual(Object.keys(content).sort());
    expect(calls.every(c => c.redirect === 'error' && c.url.startsWith('https://raw.githubusercontent.com/anthropics/skills/dbd4588'))).toBe(true);
  });
  test('hash mismatch with correct size is rejected', async () => {
    const t = content['references/a.md']!; const { fetcher } = served({ 'references/a.md': enc('REF'.slice(0, t.length)) });
    await expect(fetchSkillFiles(entry, signal(), fetcher)).rejects.toThrow('SHA-256 mismatch');
  });
  test('oversize and undersize bodies are rejected', async () => {
    await expect(fetchSkillFiles(entry, signal(), served({ 'references/a.md': enc('ref-plus') }).fetcher)).rejects.toThrow('exceeded');
    await expect(fetchSkillFiles(entry, signal(), served({ 'references/a.md': enc('r') }).fetcher)).rejects.toThrow('Size does not match');
  });
  test('HTTP errors and transport redirect failures propagate', async () => {
    await expect(fetchSkillFiles({ ...entry, files: [...entry.files.slice(0, 2), { ...entry.files[2]!, sourcePath: 'skills/test-skill/gone.md' }] }, signal(), served().fetcher)).rejects.toThrow('HTTP 404');
    const redirecting = (async () => { throw new TypeError('fetch failed: redirect mode is set to error'); }) as unknown as typeof fetch;
    await expect(fetchSkillFiles(entry, signal(), redirecting)).rejects.toThrow('redirect');
  });
  test('tampered snapshot is refused before any request', async () => {
    const { fetcher, calls } = served();
    await expect(fetchSkillFiles({ ...entry, commit: 'main' }, signal(), fetcher)).rejects.toThrow('Snapshot rejected'); expect(calls).toHaveLength(0);
  });
});

describe('plan, install, remove', () => {
  const req = { id: 'test', target: 'claude-code' as const, scope: 'user' as const };
  test('user scope resolves under ~/.claude/skills and Codex under ~/.agents/skills', () => withDir(async home => {
    const p = await planSkill(entry, req, { home, project: null }, []);
    expect(p.state).toBe('ready'); expect(p.destination).toBe(path.join(home, '.claude', 'skills', 'test-skill'));
    const c = await planSkill(entry, { ...req, target: 'codex' }, { home, project: null }, []);
    expect(c.destination).toBe(path.join(home, '.agents', 'skills', 'test-skill'));
  }));
  test('project scope needs a project and refuses symlinks', () => withDir(async root => {
    const home = path.join(root, 'home'); const proj = path.join(root, 'proj'); const elsewhere = path.join(root, 'elsewhere');
    await Promise.all([fs.mkdir(home), fs.mkdir(proj), fs.mkdir(elsewhere)]);
    expect((await planSkill(entry, { ...req, scope: 'project' }, { home, project: null }, [])).state).toBe('blocked');
    await fs.symlink(elsewhere, path.join(proj, '.claude'));
    const p = await planSkill(entry, { ...req, scope: 'project' }, { home, project: proj }, []);
    expect(p.state).toBe('blocked'); expect(p.reason).toContain('symbolic link');
    await fs.symlink(elsewhere, path.join(home, '.claude'));
    const u = await planSkill(entry, req, { home, project: null }, []);
    expect(u.state).toBe('ready'); expect(u.resolvedBase).toBe(path.join(elsewhere, 'skills'));
  }));
  test('a symlinked destination is blocked even in user scope', () => withDir(async home => {
    await fs.mkdir(path.join(home, '.claude', 'skills'), { recursive: true }); await fs.mkdir(path.join(home, 'x'));
    await fs.symlink(path.join(home, 'x'), path.join(home, '.claude', 'skills', 'test-skill'));
    expect((await planSkill(entry, req, { home, project: null }, [])).state).toBe('blocked');
  }));
  test('incompatible host is blocked', () => withDir(async home => {
    expect((await planSkill({ ...entry, hosts: ['claude-code'] }, { ...req, target: 'codex' }, { home, project: null }, [])).state).toBe('blocked');
  }));
  test('installs non-executable files atomically, then detects identical copy', () => withDir(async home => {
    const p = await planSkill(entry, req, { home, project: null }, []);
    await installSkill(p, verified());
    const st = await fs.stat(path.join(p.destination, 'scripts', 'run.sh')); expect(st.mode & 0o111).toBe(0);
    expect((await fs.readdir(p.base)).filter(n => n.startsWith('.hubx-staging'))).toHaveLength(0);
    expect(await matchesFiles(p.destination, entry.files)).toBe(true);
    const again = await planSkill(entry, req, { home, project: null }, [{ key: installKey('test', 'claude-code', 'user', p.destination) } as SkillInstall]);
    expect(again.state).toBe('exists-pinned'); expect(again.managed).toBe(true);
  }));
  test('never overwrites a different folder or one that appears after review', () => withDir(async home => {
    const p = await planSkill(entry, req, { home, project: null }, []);
    await fs.mkdir(p.destination, { recursive: true }); await fs.writeFile(path.join(p.destination, 'SKILL.md'), 'mine');
    await expect(installSkill(p, verified())).rejects.toThrow('appeared');
    expect(await fs.readFile(path.join(p.destination, 'SKILL.md'), 'utf8')).toBe('mine');
    expect((await planSkill(entry, req, { home, project: null }, [])).state).toBe('exists-different');
    expect((await fs.readdir(p.base)).filter(n => n.startsWith('.hubx-staging'))).toHaveLength(0);
  }));
  test('refuses unverified data', () => withDir(async home => {
    const p = await planSkill(entry, req, { home, project: null }, []);
    const bad = verified(); bad.set('SKILL.md', enc('tampered'));
    await expect(installSkill(p, bad)).rejects.toThrow('Verified content missing'); expect(existsSync(p.destination)).toBe(false);
  }));
  test('removes only an unchanged folder', () => withDir(async home => {
    const p = await planSkill(entry, req, { home, project: null }, []); await installSkill(p, verified());
    const rec: SkillInstall = { key: 'k', id: 'test', target: 'claude-code', scope: 'user', destination: p.destination, commit: entry.commit, installedAt: '', files: entry.files };
    await fs.writeFile(path.join(p.destination, 'notes.txt'), 'user file');
    await expect(removeSkill(rec)).rejects.toThrow('changed'); expect(existsSync(path.join(p.destination, 'notes.txt'))).toBe(true);
    await fs.rm(path.join(p.destination, 'notes.txt'));
    expect(await removeSkill(rec)).toBe('removed'); expect(existsSync(p.destination)).toBe(false);
    expect(await removeSkill(rec)).toBe('missing');
  }));
});

describe('archives', () => {
  test('Claude ZIP has a single top-level <name>/ folder with SKILL.md', () => {
    const z = unzipSync(buildSkillZip('test-skill', verified()));
    expect(Object.keys(z).every(k => k.startsWith('test-skill/'))).toBe(true);
    expect(new TextDecoder().decode(z['test-skill/SKILL.md'])).toContain('name: test-skill');
    expect(() => buildSkillZip('../evil', verified())).toThrow(); expect(() => buildSkillZip('ok', new Map([['README.md', enc('x')]]))).toThrow();
    expect(supportsZip(entry)).toBe(true);
  });
  const header = (name: string, size: number, type: string) => {
    const h = new Uint8Array(512); h.set(enc(name.slice(0, 100)), 0); h.set(enc('0000644\0'), 100);
    h.set(enc(size.toString(8).padStart(11, '0') + '\0'), 124); h[156] = type.charCodeAt(0); h.set(enc('ustar\0' + '00'), 257); return h;
  };
  const block = (d: Uint8Array) => { const b = new Uint8Array(Math.ceil(d.length / 512) * 512); b.set(d); return b; };
  const tar = (...parts: Uint8Array[]) => { const all = [...parts, new Uint8Array(1024)]; const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of all) { out.set(p, o); o += p.length; } return out; };
  test('readTar handles pax long paths and records non-regular entries', () => {
    const long = `package/${'d/'.repeat(60)}f.md`; const pax = enc(`${(` path=${long}\n`).length + 3} path=${long}\n`);
    const t = tar(header('PaxHeader', pax.length, 'x'), block(pax), header('ignored', 3, '0'), block(enc('abc')), header('package/link', 0, '2'));
    const r = readTar(t); expect(new TextDecoder().decode(r.files.get(long))).toBe('abc'); expect(r.special.has('package/link')).toBe(true);
  });
  test('extractReaSkill rejects a symlinked SKILL.md', () => {
    const rea = skillById('rea')!; const skillPath = rea.npmFiles!.find(f => f.path === 'SKILL.md')!.sourcePath;
    expect(() => extractReaSkill(tar(header(skillPath, 0, '2')), rea)).toThrow('not a regular file');
  });
  const tgz = path.join(import.meta.dir, '..', 'research', 'phase3', 'rea-6.7.0.tgz');
  test.skipIf(!existsSync(tgz))('real rea-agents 6.7.0 tarball: integrity and all 8 skill files verify', async () => {
    const bytes = new Uint8Array(await fs.readFile(tgz)); const rea = skillById('rea')!;
    const ok = (async (url: string) => { expect(url).toBe(rea.tarball); return new Response(bytes); }) as unknown as typeof fetch;
    const files = await fetchReaSkill(rea, signal(), ok); expect(files.size).toBe(8); expect(files.has('SKILL.md')).toBe(true);
    const flipped = bytes.slice(); flipped[flipped.length - 100]! ^= 1;
    await expect(fetchReaSkill(rea, signal(), (async () => new Response(flipped)) as unknown as typeof fetch)).rejects.toThrow('integrity mismatch');
  });
});

describe('REA setup controller', () => {
  const rea = skillById('rea')!;
  const plannedFor = (home: string, client: string, extra: object[] = []) => ({ status: 'planned', plannedActions: [
    { id: `configure_client:${client}`, kind: 'configure_client', label: client, target: path.join(home, '.codex', 'config.toml'), external: false, operation: 'update', backupPath: path.join(home, '.codex', 'config.toml.rea.backup'), detail: 'Command: "npx" "-y" "rea-agents@6.7.0" "mcp". token=abc123secret' },
    ...(client === 'claude_desktop' ? [] : [{ id: 'install_skill', kind: 'install_skill', label: 'skill', target: path.join(home, '.agents', 'skills', 'reverse-engineer-anything'), external: false, operation: 'install' }]),
    ...extra] });
  const doctorJson = { healthy: true, scope_checks: [{ name: 'node', ok: true, detail: 'v26.8.2' }, { name: 'registration:codex', ok: true }], identity: { cli_package_version: '6.7.0', expected_skill_version: '42', live_server: { state: 'unknown' }, skill: { state: 'aligned' }, registrations: [{ client: 'codex', state: 'aligned' }], catalog: { counts: { mcp_tools: 207 } } } };
  async function rig(root: string, o: { integrity?: string; version?: string; planned?: object; applyStatus?: string } = {}) {
    const home = path.join(root, 'home'); const data = path.join(root, 'data'); const bin = path.join(root, 'node', 'bin');
    await fs.mkdir(path.join(bin, 'node_modules', 'npm', 'bin'), { recursive: true }); await fs.mkdir(path.join(home, '.codex'), { recursive: true });
    for (const f of ['npx-cli.js', 'npm-cli.js']) await fs.writeFile(path.join(bin, 'node_modules', 'npm', 'bin', f), '');
    await fs.writeFile(path.join(home, '.codex', 'config.toml'), 'model = "x"\n[mcp_servers.other]\ncommand = "other"\n');
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => {
      calls.push([file, ...args]);
      if (file === 'node') return { code: 0, stdout: `${path.join(bin, 'node')}\n${o.version ?? 'v26.8.2'}\n`, stderr: '' };
      if (args.includes('view')) return { code: 0, stdout: JSON.stringify(o.integrity ?? rea.integrity), stderr: '' };
      if (args.includes('--dry-run')) return { code: 0, stdout: '{"rea_progress":1}\n' + JSON.stringify(o.planned ?? plannedFor(home, args[args.indexOf('--client') + 1]!)), stderr: '' };
      if (args.includes('--yes')) { await fs.appendFile(path.join(home, '.codex', 'config.toml'), '[mcp_servers.rea]\n'); return { code: 0, stdout: JSON.stringify({ status: o.applyStatus ?? 'ready', appliedActions: ['configured_codex', 'installed_skill'] }), stderr: '' }; }
      if (args.includes('doctor')) return { code: 0, stdout: JSON.stringify(doctorJson), stderr: '' };
      return { code: 1, stdout: '', stderr: 'unexpected' };
    };
    let now = Date.parse('2026-10-24T00:00:00Z');
    const c = new ReaController({ home, dataRoot: data, platform: 'linux', env: { PATH: '/usr/bin' }, exec, now: () => now });
    return { c, calls, home, data, bin, advance: (ms: number) => { now += ms; } };
  }
  const run = (calls: string[][], flag: string) => calls.filter(c => c.includes(flag));
  test('requires consent and a known client', () => withDir(async root => {
    const { c, calls } = await rig(root);
    expect(() => c.preview('codex', false)).toThrow('consent'); expect(() => c.preview('cursor', true)).toThrow('Unknown');
    expect(calls).toHaveLength(0);
  }));
  test('integrity mismatch stops before npx runs setup', () => withDir(async root => {
    const { c, calls } = await rig(root, { integrity: 'sha512-other' });
    await expect(c.preview('codex', true)).rejects.toThrow('does not match'); expect(run(calls, 'setup')).toHaveLength(0);
  }));
  test('incompatible Node is refused', () => withDir(async root => {
    const { c, calls } = await rig(root, { version: 'v22.12.0' });
    await expect(c.preview('codex', true)).rejects.toThrow('does not satisfy'); expect(run(calls, 'setup')).toHaveLength(0);
  }));
  test('preview pins the package through npx-cli with shell-free args; Claude Desktop skips the skill', () => withDir(async root => {
    const { c, calls, bin } = await rig(root);
    const p = await c.preview('codex', true);
    expect(p.actions.map(a => a.kind)).toEqual(['configure_client', 'install_skill']); expect(p.actions[0]!.detail).toContain('[redacted]'); expect(p.actions[0]!.detail).not.toContain('abc123secret');
    const setup = run(calls, 'setup')[0]!; expect(setup.slice(0, 4)).toEqual([path.join(bin, 'node'), path.join(bin, 'node_modules', 'npm', 'bin', 'npx-cli.js'), '-y', 'rea-agents@6.7.0']);
    expect(setup).not.toContain('--skill=false');
    const d = await c.preview('claude_desktop', true); expect(d.skill).toBe(false); expect(run(calls, 'setup').at(-1)).toContain('--skill=false');
  }));
  test('apply backs up configs, runs --yes and returns doctor; unrelated config kept', () => withDir(async root => {
    const { c, calls, home, data } = await rig(root);
    const original = await fs.readFile(path.join(home, '.codex', 'config.toml'), 'utf8');
    const p = await c.preview('codex', true); const { record, doctor } = await c.apply(p.planId);
    expect(record.backups).toHaveLength(1); expect(record.backups[0]!.startsWith(path.join(data, 'rea-backups'))).toBe(true);
    expect(await fs.readFile(record.backups[0]!, 'utf8')).toBe(original);
    const manifest = JSON.parse(await fs.readFile(path.join(path.dirname(record.backups[0]!), 'manifest.json'), 'utf8')); expect(manifest.originals).toEqual([path.join(home, '.codex', 'config.toml')]);
    expect((await fs.stat(record.backups[0]!)).mode & 0o077).toBe(0);
    expect(await fs.readFile(path.join(home, '.codex', 'config.toml'), 'utf8')).toStartWith(original);
    expect(run(calls, '--yes')).toHaveLength(1); expect(doctor.registration).toBe('aligned'); expect(doctor.toolCount).toBe(207); expect(doctor.liveServer).toBe('unknown');
    await expect(c.apply(p.planId)).rejects.toThrow('Preview again');
  }));
  test('a target changed after preview blocks apply', () => withDir(async root => {
    const { c, calls, home } = await rig(root);
    const p = await c.preview('codex', true); await fs.appendFile(path.join(home, '.codex', 'config.toml'), '# edited\n');
    await expect(c.apply(p.planId)).rejects.toThrow('changed after the preview'); expect(run(calls, '--yes')).toHaveLength(0);
  }));
  test('an expired plan blocks apply', () => withDir(async root => {
    const { c, calls, advance } = await rig(root);
    const p = await c.preview('codex', true); advance(16 * 60_000);
    await expect(c.apply(p.planId)).rejects.toThrow('expired'); expect(run(calls, '--yes')).toHaveLength(0);
  }));
  test('a non-ready upstream result is reported with backup locations', () => withDir(async root => {
    const { c } = await rig(root, { applyStatus: 'partial' });
    const p = await c.preview('codex', true); await expect(c.apply(p.planId)).rejects.toThrow('partial');
  }));
  test('sanitizeActions rejects external, unknown, outside-home and oversized plans', () => {
    const home = '/home/u'; const ok = plannedFor(home, 'codex');
    expect(sanitizeActions(ok, [home])).toHaveLength(2);
    expect(() => sanitizeActions({ ...ok, status: 'ready' }, [home])).toThrow('setup plan');
    expect(() => sanitizeActions(plannedFor(home, 'codex', [{ id: 'x', kind: 'install_skill', target: '/home/u/x', external: true }]), [home])).toThrow('external');
    expect(() => sanitizeActions(plannedFor(home, 'codex', [{ id: 'x', kind: 'install_provider', target: '/home/u/x', external: false }]), [home])).toThrow('unreviewed');
    expect(() => sanitizeActions(plannedFor(home, 'codex', [{ id: 'x', kind: 'configure_client', target: '/etc/x', external: false }]), [home])).toThrow('outside');
    expect(() => sanitizeActions(plannedFor(home, 'codex', [{ id: 'x', kind: 'configure_client', target: home, external: false }]), [home])).toThrow('outside');
    expect(() => sanitizeActions(plannedFor(home, 'codex', Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, kind: 'install_skill', target: `/home/u/${i}`, external: false }))), [home])).toThrow('size');
  });
  test('helpers: redact, parseJson, summarizeDoctor, childEnv', () => {
    expect(redact('api_key=sk-abcdefghijklmnop TOKEN: "x y" ghp_abcdefghijklmnopqrst')).not.toMatch(/sk-abc|x y|ghp_abc/);
    expect(parseJson('{"rea_progress":1}\n{"status":"planned"}')).toEqual({ status: 'planned' }); expect(() => parseJson('nope')).toThrow();
    expect(summarizeDoctor(doctorJson)).toMatchObject({ healthy: true, skill: 'aligned', registration: 'aligned', packageVersion: '6.7.0', skillVersion: '42', node: 'v26.8.2' });
    // Real doctor output lists every client; the requested one must be selected, not registrations[0].
    const multi = { ...doctorJson, identity: { ...doctorJson.identity, registrations: [{ client: 'claude_code', state: 'missing' }, { client: 'codex', state: 'aligned' }] } };
    expect(summarizeDoctor(multi, 'codex').registration).toBe('aligned'); expect(summarizeDoctor(multi, 'claude_code').registration).toBe('missing');
    expect(summarizeDoctor(multi, 'claude_desktop').registration).toBe('missing'); expect(summarizeDoctor(multi).registration).toBe('missing');
    const env = childEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x', NODE_PATH: '/x', HUBX_TEST_HOME: '/t', HOME: '/real' }, '/iso');
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/iso', USERPROFILE: '/iso' }); for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_PATH', 'HUBX_TEST_HOME']) expect(env[k]).toBeUndefined();
  });
});

test('store imports only valid skill and REA records', () => withDir(async root => {
  const dest = path.join(root, '.claude', 'skills', 'anthropic-frontend-design'); const key = installKey('anthropic-frontend-design', 'claude-code', 'user', dest);
  const good = { key, id: 'anthropic-frontend-design', target: 'claude-code', scope: 'user', destination: dest, commit: 'c', installedAt: 'now', files: [{ path: 'SKILL.md', sha256: 'a'.repeat(64), bytes: 3 }] };
  await fs.writeFile(path.join(root, 'hubx-state.json'), JSON.stringify({ skillInstalls: {
    [key]: good, wrongkey: good, [installKey('nope', 'claude-code', 'user', dest)]: { ...good, id: 'nope' },
    [installKey('anthropic-frontend-design', 'claude-code', 'user', 'relative')]: { ...good, destination: 'relative' },
    [installKey('anthropic-frontend-design', 'claude-code', 'project', dest)]: { ...good, scope: 'project', files: [{ path: '../x', sha256: 'a'.repeat(64), bytes: 1 }] },
  }, reaSetups: { codex: { appliedAt: 'now', backups: ['/b', 4], actions: ['a'] }, cursor: { appliedAt: 'x', backups: [] } } }));
  const s = await new Store(root).load();
  expect(Object.keys(s.skillInstalls)).toEqual([key]); expect(s.reaSetups.codex).toEqual({ client: 'codex', appliedAt: 'now', backups: ['/b'], actions: ['a'] });
  expect(Object.keys(s.reaSetups)).toEqual(['codex']);
}));
