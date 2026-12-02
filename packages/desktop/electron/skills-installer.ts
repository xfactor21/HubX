import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { gunzipSync, zipSync } from 'fflate';
import { installKey, installTargets, rawUrl, safeRelativePath, supportsTarget, validSkillName, validateEntry, zipFiles, type SkillEntry, type SkillFile, type SkillInstall, type SkillPlan, type SkillRequest } from '../../../hubx-core/skills';

const sha256 = (d: Uint8Array) => crypto.createHash('sha256').update(d).digest('hex');
const lstat = (p: string) => fs.lstat(p).catch(e => { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; });
/** realpath of the deepest existing ancestor, with the not-yet-created segments appended. */
async function realpathExisting(p: string): Promise<string> {
  const rest: string[] = []; let cur = p;
  for (;;) {
    try { return path.join(await fs.realpath(cur), ...rest.reverse()); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      const parent = path.dirname(cur); if (parent === cur) throw e;
      rest.push(path.basename(cur)); cur = parent;
    }
  }
}

/** Read a response body without ever buffering more than `limit` bytes. */
export async function boundedBody(response: Response, limit: number) {
  if (!response.body) throw new Error('Empty response.');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    total += value.length; if (total > limit) { await reader.cancel(); throw new Error('Response exceeded the pinned size.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

async function fetchPinned(url: string, host: string, bytes: number, signal: AbortSignal, fetcher: typeof fetch) {
  const u = new URL(url); if (u.protocol !== 'https:' || u.hostname !== host) throw new Error('Unapproved source host.');
  const response = await fetcher(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]), redirect: 'error', headers: { 'User-Agent': 'HubX/3.2 skills' } });
  if (!response.ok) throw new Error(`Source returned HTTP ${response.status}.`);
  const data = await boundedBody(response, bytes);
  if (data.length !== bytes) throw new Error('Size does not match the reviewed snapshot.');
  return data;
}

/** Download every pinned file and verify size + SHA-256 before anything is written. */
export async function fetchSkillFiles(entry: SkillEntry, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const errors = validateEntry(entry); if (errors.length) throw new Error(`Snapshot rejected: ${errors.join(', ')}`);
  if (entry.delivery === 'rea-setup') return fetchReaSkill(entry, signal, fetcher);
  const out = new Map<string, Uint8Array>(); const queue = [...entry.files];
  const worker = async () => { for (let f = queue.shift(); f; f = queue.shift()) {
    const data = await fetchPinned(rawUrl(entry, f), 'raw.githubusercontent.com', f.bytes, signal, fetcher);
    if (sha256(data) !== f.sha256) throw new Error(`SHA-256 mismatch for ${f.path}; nothing was installed.`);
    out.set(f.path, data);
  } };
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

/** Parse ustar/pax entries from an already integrity-checked npm tarball. */
export function readTar(tar: Uint8Array) {
  const files = new Map<string, Uint8Array>(); const special = new Set<string>(); let pax: string | null = null;
  const text = (a: number, b: number) => { const v = new TextDecoder().decode(tar.subarray(a, b)); const z = v.indexOf('\0'); return z < 0 ? v : v.slice(0, z); };
  for (let o = 0; o + 512 <= tar.length;) {
    if (tar.subarray(o, o + 512).every(b => b === 0)) break;
    const size = parseInt(text(o + 124, o + 136).trim() || '0', 8); const type = text(o + 156, o + 157) || '0';
    const prefix = text(o + 345, o + 500); let name = pax ?? (prefix ? `${prefix}/${text(o, o + 100)}` : text(o, o + 100)); pax = null;
    const body = tar.subarray(o + 512, o + 512 + size); o += 512 + Math.ceil(size / 512) * 512;
    if (!Number.isFinite(size) || size < 0 || o > tar.length + 512) throw new Error('Malformed package archive.');
    if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body)); pax = m?.[1] ?? null; continue; }
    if (type === 'g') continue;
    if (type === '0') files.set(name, body); else special.add(name);
  }
  return { files, special };
}

export async function fetchReaSkill(entry: SkillEntry, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const tgz = await fetchPinned(entry.tarball!, 'registry.npmjs.org', entry.tarballBytes!, signal, fetcher);
  const [algo, want] = entry.integrity!.split('-', 2);
  if (algo !== 'sha512' || crypto.createHash('sha512').update(tgz).digest('base64') !== want) throw new Error('npm integrity mismatch; the package was discarded.');
  return extractReaSkill(gunzipSync(tgz), entry);
}
export function extractReaSkill(tar: Uint8Array, entry: SkillEntry) {
  const { files, special } = readTar(tar); const out = new Map<string, Uint8Array>();
  const wanted = entry.npmFiles ?? [];
  const odd = wanted.find(f => special.has(f.sourcePath)); if (odd) throw new Error(`${odd.path} is not a regular file.`);
  for (const f of wanted) {
    const data = files.get(f.sourcePath); if (!data) throw new Error(`${f.path} is missing from the package.`);
    if (data.length !== f.bytes || sha256(data) !== f.sha256) throw new Error(`SHA-256 mismatch for ${f.path}.`);
    out.set(f.path, data);
  }
  return out;
}

/** Account-import ZIP: a single top-level <name>/ folder containing SKILL.md. */
export function buildSkillZip(name: string, files: Map<string, Uint8Array>) {
  if (!validSkillName(name) || !files.has('SKILL.md')) throw new Error('Invalid skill bundle.');
  const tree: Record<string, Uint8Array> = {};
  for (const [p, d] of files) { if (!safeRelativePath(p)) throw new Error('Unsafe path.'); tree[`${name}/${p}`] = d; }
  return zipSync(tree, { level: 6, mtime: new Date('2026-10-24T00:00:00Z') });
}

/** Resolve and inspect a destination. Never writes. */
export async function planSkill(entry: SkillEntry, req: SkillRequest, roots: { home: string; project: string | null }, managed: SkillInstall[]): Promise<SkillPlan> {
  const files = entry.files;
  const root = req.scope === 'user' ? roots.home : roots.project;
  const blank = { ...req, name: entry.name, files, bytes: entry.bytes, sourceUrl: entry.sourceUrl, managed: false };
  if (!supportsTarget(entry, req.target)) return { ...blank, base: '', resolvedBase: '', destination: '', state: 'blocked', reason: 'This skill is not marked compatible with that host. Install it manually only after your own review.' };
  if (!root || !path.isAbsolute(root)) return { ...blank, base: '', resolvedBase: '', destination: '', state: 'blocked', reason: 'Choose a project folder first.' };
  const base = path.join(root, ...installTargets[req.target].segments); const destination = path.join(base, entry.name);
  const rootStat = await lstat(root);
  if (!rootStat?.isDirectory()) return { ...blank, base, resolvedBase: base, destination, state: 'blocked', reason: 'The selected root folder is missing or is not a real folder.' };
  let cursor = root; let linked = false;
  for (const seg of [...installTargets[req.target].segments, entry.name]) {
    cursor = path.join(cursor, seg); const st = await lstat(cursor); if (!st) break;
    if (st.isSymbolicLink()) {
      if (req.scope === 'project' || cursor === destination) return { ...blank, base, resolvedBase: base, destination, state: 'blocked', reason: `${cursor} is a symbolic link or junction. HubX will not write through it in project scope; review it and install manually.` };
      linked = true; continue;
    }
    if (!st.isDirectory()) return { ...blank, base, resolvedBase: base, destination, state: 'blocked', reason: `${cursor} exists and is not a folder.` };
  }
  const resolvedBase = linked ? await realpathExisting(base) : base;
  const isManaged = managed.some(m => m.key === installKey(entry.id, req.target, req.scope, destination));
  const dest = await lstat(destination);
  if (!dest) return { ...blank, base, resolvedBase, destination, state: 'ready', managed: isManaged };
  const same = await matchesFiles(destination, files);
  return { ...blank, base, resolvedBase, destination, managed: isManaged, state: same ? 'exists-pinned' : 'exists-different',
    reason: same ? 'An identical pinned copy is already present. Presence does not prove the host has loaded it.' : 'A different skill folder already exists. HubX will not overwrite or merge it.' };
}

/** True only when the folder contains exactly these regular files with matching hashes. */
export async function matchesFiles(dir: string, files: { path: string; sha256: string; bytes: number }[]) {
  const found: string[] = [];
  const walk = async (d: string, rel: string): Promise<boolean> => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!await walk(path.join(d, e.name), r)) return false; }
      else if (e.isFile()) found.push(r); else return false;
      if (found.length > 2000) return false;
    }
    return true;
  };
  try { if (!(await fs.lstat(dir)).isDirectory() || !await walk(dir, '')) return false; } catch { return false; }
  if (found.length !== files.length) return false;
  for (const f of files) {
    if (!found.includes(f.path)) return false;
    const st = await fs.lstat(path.join(dir, ...f.path.split('/'))); if (!st.isFile() || st.size !== f.bytes) return false;
    if (sha256(await fs.readFile(path.join(dir, ...f.path.split('/')))) !== f.sha256) return false;
  }
  return true;
}

/** Stage verified bytes beside the destination, then publish with one rename. Refuses any existing destination. */
export async function installSkill(plan: SkillPlan, data: Map<string, Uint8Array>) {
  if (plan.state !== 'ready') throw new Error(plan.reason || 'Destination is not ready.');
  for (const f of plan.files) { const d = data.get(f.path); if (!d || d.length !== f.bytes || sha256(d) !== f.sha256) throw new Error(`Verified content missing for ${f.path}.`); }
  await fs.mkdir(plan.base, { recursive: true });
  const staging = await fs.mkdtemp(path.join(plan.base, '.hubx-staging-'));
  try {
    for (const f of plan.files) {
      const target = path.join(staging, ...f.path.split('/'));
      if (!target.startsWith(staging + path.sep)) throw new Error('Path escaped the staging folder.');
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, data.get(f.path)!, { flag: 'wx', mode: 0o644 });
    }
    if (await lstat(plan.destination)) throw new Error('The destination appeared while installing. Nothing was replaced.');
    await fs.rename(staging, plan.destination);
  } finally { await fs.rm(staging, { recursive: true, force: true }); }
  if (!await matchesFiles(plan.destination, plan.files)) throw new Error('Post-install verification failed. Review the folder manually.');
}

/** Remove only an unchanged HubX-installed folder. */
export async function removeSkill(record: SkillInstall) {
  if (!await lstat(record.destination)) return 'missing';
  if (!await matchesFiles(record.destination, record.files)) throw new Error('The folder changed after HubX installed it, so HubX left it in place. Remove it manually if intended.');
  const trash = `${record.destination}.hubx-removing-${crypto.randomUUID()}`;
  await fs.rename(record.destination, trash); await fs.rm(trash, { recursive: true, force: true });
  return 'removed';
}
export const zipEntryFiles = (entry: SkillEntry): SkillFile[] => zipFiles(entry);
