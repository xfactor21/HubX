import { dialog, app, type BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Store } from './store';
import { buildSkillZip, fetchSkillFiles, installSkill, planSkill, removeSkill } from './skills-installer';
import { ReaController, childEnv } from './rea';
import { installKey, skillById, supportsZip, zipFiles, type InstallTarget, type Scope, type SkillRequest } from '../../../hubx-core/skills';

type Handle = (channel: string, fn: (...args: any[]) => any) => void;

export function registerSkillHandlers(handle: Handle, store: Store, root: string, getWindow: () => BrowserWindow | null, configWrite: <T>(fn: () => Promise<T>) => Promise<T>) {
  // Test-only isolation: HUBX_TEST_HOME redirects every host profile path to a disposable folder.
  const testHome = process.env.HUBX_TEST_HOME && path.isAbsolute(process.env.HUBX_TEST_HOME) ? process.env.HUBX_TEST_HOME : null;
  const home = testHome ?? os.homedir();
  const env = childEnv(process.env, testHome);
  const rea = new ReaController({ home, dataRoot: root, platform: process.platform, env });
  let project: string | null = null;
  let busy = false;
  const exclusive = async <T>(fn: () => Promise<T>) => { if (busy) throw new Error('Another skill operation is running.'); busy = true; try { return await fn(); } finally { busy = false; } };
  const parseReq = (r: unknown): SkillRequest => {
    const q = r as SkillRequest;
    if (!skillById(q?.id) || !(['claude-code', 'codex'] as InstallTarget[]).includes(q.target) || !(['user', 'project'] as Scope[]).includes(q.scope)) throw new Error('Invalid skill request.');
    return { id: q.id, target: q.target, scope: q.scope };
  };
  const plan = (req: SkillRequest) => planSkill(skillById(req.id)!, req, { home, project }, Object.values(store.state.skillInstalls));

  handle('skills:context', () => ({ ok: true, home, project }));
  handle('skills:project', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, { title: 'Choose a project or repository root', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true, home, project };
    project = await fs.realpath(r.filePaths[0]);
    return { ok: true, home, project, message: 'Project folder selected for this session only.' };
  });
  handle('skills:plan', async (r: unknown) => ({ ok: true, plan: await plan(parseReq(r)) }));
  handle('skills:install', async (r: unknown, destination: unknown) => exclusive(async () => {
    const req = parseReq(r); const p = await plan(req);
    if (p.destination !== destination) throw new Error('The destination changed after review. Preview again.');
    if (p.state !== 'ready') throw new Error(p.reason || 'Destination is not ready.');
    const entry = skillById(req.id)!;
    const data = await fetchSkillFiles(entry, AbortSignal.timeout(5 * 60_000));
    await installSkill(p, data);
    const key = installKey(entry.id, req.target, req.scope, p.destination);
    const state = await store.update(s => { s.skillInstalls[key] = { key, id: entry.id, target: req.target, scope: req.scope, destination: p.destination, commit: entry.commit, installedAt: new Date().toISOString(), files: entry.files.map(f => ({ path: f.path, sha256: f.sha256, bytes: f.bytes })) }; });
    return { ok: true, state, message: `Installed ${entry.files.length} SHA-256-verified files to ${p.destination}. No scripts were run. Restart or reload the host, then confirm the skill appears there.` };
  }));
  handle('skills:remove', async (key: unknown) => exclusive(async () => {
    const rec = store.state.skillInstalls[String(key)]; if (!rec) throw new Error('HubX did not install that skill folder.');
    const result = await removeSkill(rec);
    const state = await store.update(s => { delete s.skillInstalls[rec.key]; });
    return { ok: true, state, message: result === 'missing' ? 'The folder was already gone; HubX forgot the record.' : 'Removed the unchanged HubX-installed folder.' };
  }));
  handle('skills:zip', async (id: unknown) => exclusive(async () => {
    const entry = skillById(id); if (!entry || !supportsZip(entry)) throw new Error('This skill is not marked for Claude Desktop import.');
    const data = await fetchSkillFiles(entry, AbortSignal.timeout(5 * 60_000));
    const zip = buildSkillZip(entry.name, data);
    const r = await dialog.showSaveDialog(getWindow()!, { title: 'Save Claude skill ZIP', defaultPath: path.join(testHome ?? app.getPath('downloads'), `${entry.name}.zip`), filters: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    const file = r.filePath.toLowerCase().endsWith('.zip') ? r.filePath : `${r.filePath}.zip`;
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try { await fs.writeFile(temp, zip, { flag: 'wx', mode: 0o644 }); await fs.rename(temp, file); } finally { await fs.rm(temp, { force: true }); }
    return { ok: true, message: `Saved ${path.basename(file)} (${zipFiles(entry).length} verified files, top-level ${entry.name}/). Upload it yourself in Claude: Customize › Skills. HubX did not upload anything.` };
  }));
  handle('rea:prereqs', async () => ({ ok: true, prereqs: await rea.prereqs() }));
  handle('rea:preview', async (client: unknown, consent: unknown) => ({ ok: true, plan: await rea.preview(client, consent) }));
  handle('rea:apply', (planId: unknown) => configWrite(async () => {
    const { record, doctor } = await rea.apply(planId);
    const state = await store.update(s => { s.reaSetups[record.client] = record; });
    return { ok: true, record, doctor, state, message: 'REA setup applied. Restart the host app, then confirm the REA tools in a new session.' };
  }));
  handle('rea:doctor', async (client: unknown, consent: unknown) => ({ ok: true, doctor: await rea.doctor(client, consent) }));
}
