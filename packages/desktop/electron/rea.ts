import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { REA_VERSION, nodeSatisfies, skillById, type ReaAction, type ReaClient, type ReaDoctor, type ReaPlan, type ReaPrereqs, type ReaSetupRecord } from '../../../hubx-core/skills';

export const REA_PACKAGE = `rea-agents@${REA_VERSION}`;
const CLIENTS: ReaClient[] = ['claude_code', 'claude_desktop', 'codex'];
export const validClient = (c: unknown): c is ReaClient => CLIENTS.includes(c as ReaClient);
const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

export interface Runtime { node: string; version: string; npxCli: string | null; npmCli: string | null }
export interface ExecResult { code: number; stdout: string; stderr: string }
export type Exec = (file: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; timeout: number }) => Promise<ExecResult>;

export const defaultExec: Exec = (file, args, opts) => new Promise(resolve => {
  execFile(file, args, { ...opts, maxBuffer: 16 * 1024 * 1024, windowsHide: true, shell: false }, (error, stdout, stderr) => {
    const code = error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0;
    resolve({ code, stdout: String(stdout), stderr: String(stderr) + (error && typeof (error as any).code !== 'number' ? `\n${error.message}` : '') });
  });
});

/** Inherited user environment minus Electron/Node injection; HOME override only for isolated tests. */
export function childEnv(base: NodeJS.ProcessEnv, home: string | null) {
  const env = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(base)) if (!/^(ELECTRON_|NODE_OPTIONS$|NODE_PATH$|HUBX_)/.test(k)) env[k] = v;
  if (home) { env.HOME = home; env.USERPROFILE = home; }
  env.npm_config_update_notifier = 'false'; env.npm_config_fund = 'false'; env.npm_config_audit = 'false';
  return env;
}

export async function resolveRuntime(exec: Exec, env: NodeJS.ProcessEnv, cwd: string): Promise<Runtime | null> {
  const r = await exec('node', ['-p', 'process.execPath+"\\n"+process.version'], { env, cwd, timeout: 15_000 });
  if (r.code !== 0) return null;
  const [node, version] = r.stdout.trim().split(/\r?\n/);
  if (!node || !version || !path.isAbsolute(node)) return null;
  const dir = path.dirname(node);
  const roots = [path.join(dir, 'node_modules', 'npm', 'bin'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin')];
  const find = async (f: string) => { for (const r of roots) if (await exists(path.join(r, f))) return path.join(r, f); return null; };
  return { node, version, npxCli: await find('npx-cli.js'), npmCli: await find('npm-cli.js') };
}

export function claudeDesktopProfile(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude');
}

export async function detectPrereqs(exec: Exec, home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<ReaPrereqs> {
  const rt = await resolveRuntime(exec, env, home);
  let ps: boolean | null = null;
  if (platform === 'linux') ps = (await exec('ps', ['-o', 'pid=', '-p', String(process.pid)], { env, cwd: home, timeout: 10_000 })).code === 0;
  const codexHome = env.CODEX_HOME || path.join(home, '.codex');
  const desktop = claudeDesktopProfile(home, platform, env);
  let msix = false;
  if (platform === 'win32' && env.LOCALAPPDATA) msix = (await fs.readdir(path.join(env.LOCALAPPDATA, 'Packages')).catch(() => [] as string[])).some(n => /^Claude_/i.test(n));
  return {
    platform,
    node: { found: !!rt, version: rt?.version, path: rt?.node, compatible: !!rt && nodeSatisfies(rt.version) },
    npx: !!rt?.npxCli, ps,
    clients: [
      { client: 'claude_code', label: 'Claude Code', profile: path.join(home, '.claude'), detected: await exists(path.join(home, '.claude')) || await exists(path.join(home, '.claude.json')), note: env.CLAUDE_CONFIG_DIR ? 'CLAUDE_CONFIG_DIR is set; REA setup decides the profile root. Review the preview targets.' : undefined },
      { client: 'codex', label: 'Codex CLI + desktop', profile: codexHome, detected: await exists(codexHome), note: env.CODEX_HOME ? 'CODEX_HOME override detected.' : undefined },
      { client: 'claude_desktop', label: 'Claude Desktop', profile: desktop, detected: await exists(desktop) || msix, note: msix ? 'Microsoft Store (MSIX) package detected. Its configuration location differs; trust only the preview target.' : undefined },
    ],
  };
}

const SECRET = /((?:token|secret|password|passwd|api[_-]?key|authorization|bearer)[^\s"'=:]*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi;
export const redact = (s: string) => s.replace(SECRET, '$1[redacted]').replace(/\b(sk|ghp|gho|github_pat|xox[bp])[-_][A-Za-z0-9_-]{12,}/g, '[redacted]');

export function parseJson(stdout: string): any {
  const t = stdout.trim();
  try { return JSON.parse(t); } catch {}
  for (const line of t.split(/\r?\n/).reverse()) { try { const v = JSON.parse(line); if (v && typeof v === 'object' && !('rea_progress' in v)) return v; } catch {} }
  throw new Error('REA did not return JSON output.');
}

const inside = (root: string, p: string) => { const r = path.relative(root, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
export function sanitizeActions(json: any, roots: string[]): ReaAction[] {
  if (json?.status !== 'planned' || !Array.isArray(json.plannedActions)) throw new Error('REA did not return a setup plan.');
  const actions: ReaAction[] = json.plannedActions.map((a: any) => ({
    id: String(a.id ?? ''), kind: String(a.kind ?? ''), label: String(a.label ?? ''), target: String(a.target ?? ''), operation: String(a.operation ?? ''),
    backupPath: typeof a.backupPath === 'string' ? a.backupPath : undefined, detail: redact(String(a.detail ?? '')).slice(0, 900),
  }));
  if (!actions.length || actions.length > 6) throw new Error('Unexpected REA setup plan size.');
  if (json.plannedActions.some((a: any) => a.external !== false)) throw new Error('REA proposed an external action. HubX stopped.');
  for (const a of actions) {
    if (!['configure_client', 'install_skill'].includes(a.kind)) throw new Error(`REA proposed an unreviewed action (${a.kind}). HubX stopped; run it manually only after review.`);
    if (!path.isAbsolute(a.target) || !roots.some(r => inside(r, a.target))) throw new Error(`REA target ${a.target} is outside your user profile. HubX stopped.`);
  }
  return actions;
}

export function summarizeDoctor(json: any, client?: ReaClient): ReaDoctor {
  const id = json?.identity ?? {};
  const regs: any[] = Array.isArray(id.registrations) ? id.registrations : [];
  // Doctor lists every known client; only the requested one counts (never registrations[0]).
  const reg = client ? regs.find(r => r?.client === client) : regs.length === 1 ? regs[0] : undefined;
  const checks = [...(json?.scope_checks ?? [])].map((c: any) => ({ name: String(c.name), ok: c.ok === true, detail: c.detail ? redact(String(c.detail)).slice(0, 300) : undefined }));
  return {
    healthy: json?.healthy === true, node: checks.find(c => c.name === 'node')?.detail,
    registration: typeof reg?.state === 'string' ? reg.state : 'missing', skill: id.skill?.state ?? 'unknown', toolCount: id.catalog?.counts?.mcp_tools,
    liveServer: id.live_server?.state ?? 'unknown', packageVersion: id.cli_package_version, skillVersion: id.expected_skill_version, checks,
  };
}

async function fingerprint(actions: ReaAction[]) {
  const parts: string[] = [];
  for (const a of actions) {
    const st = await fs.lstat(a.target).catch(() => null);
    if (!st) parts.push(`${a.target}:absent`);
    else if (st.isFile()) parts.push(`${a.target}:${crypto.createHash('sha256').update(await fs.readFile(a.target)).digest('hex')}`);
    else parts.push(`${a.target}:${st.isDirectory() ? 'dir' : 'other'}:${st.mtimeMs}`);
  }
  return parts.join('|');
}

export class ReaController {
  private plans = new Map<string, ReaPlan & { fp: string; at: number; roots: string[] }>();
  private busy = false;
  constructor(private o: { home: string; dataRoot: string; platform: NodeJS.Platform; env: NodeJS.ProcessEnv; exec?: Exec; now?: () => number }) {}
  private get exec() { return this.o.exec ?? defaultExec; }
  prereqs() { return detectPrereqs(this.exec, this.o.home, this.o.platform, this.o.env); }
  private async once<T>(fn: () => Promise<T>) { if (this.busy) throw new Error('Another REA operation is running.'); this.busy = true; try { return await fn(); } finally { this.busy = false; } }
  private async rt() {
    const rt = await resolveRuntime(this.exec, this.o.env, this.o.home);
    if (!rt) throw new Error('Node.js was not found on PATH. Install a supported Node.js release from nodejs.org, then check again.');
    if (!nodeSatisfies(rt.version)) throw new Error(`Node ${rt.version} does not satisfy REA ${REA_VERSION} (${'^22.19.0 || ^24.11.0 || >=26.0.0'}).`);
    if (!rt.npxCli || !rt.npmCli) throw new Error('npm/npx were not found beside Node.js. Use the commands in the walkthrough manually.');
    return rt;
  }
  private run(rt: Runtime, args: string[], timeout = 300_000) { return this.exec(rt.node, [rt.npxCli!, '-y', REA_PACKAGE, ...args], { env: this.o.env, cwd: this.o.home, timeout }); }
  private roots() { return [this.o.home, this.o.env.CODEX_HOME, this.o.env.CLAUDE_CONFIG_DIR, this.o.env.APPDATA, this.o.env.LOCALAPPDATA].filter((r): r is string => !!r && path.isAbsolute(r)); }
  /** Registry integrity must equal the reviewed pin before npx is allowed to fetch/run the package. */
  private async verifyRegistry(rt: Runtime) {
    const r = await this.exec(rt.node, [rt.npmCli!, 'view', REA_PACKAGE, 'dist.integrity', '--json'], { env: this.o.env, cwd: this.o.home, timeout: 60_000 });
    if (r.code !== 0) throw new Error('Could not read npm registry metadata. Check your connection and try again.');
    const got = String(JSON.parse(r.stdout.trim()));
    if (got !== skillById('rea')!.integrity) throw new Error('npm registry integrity does not match the reviewed REA 6.7.0 pin. HubX stopped.');
    return got;
  }
  preview(client: unknown, consent: unknown) {
    if (!validClient(client)) throw new Error('Unknown REA client.');
    if (consent !== true) throw new Error('Explicit consent to fetch rea-agents@6.7.0 from npm is required.');
    return this.once(async () => {
      const rt = await this.rt(); const integrity = await this.verifyRegistry(rt);
      const skill = client !== 'claude_desktop';
      const r = await this.run(rt, ['setup', '--client', client, ...(skill ? [] : ['--skill=false']), '--dry-run', '--json']);
      if (r.code !== 0) throw new Error(`REA setup preview failed: ${redact(r.stderr).slice(-400)}`);
      const roots = this.roots(); const actions = sanitizeActions(parseJson(r.stdout), roots);
      const plan: ReaPlan = { planId: crypto.randomUUID(), client, skill, actions, integrity, createdAt: new Date(this.now()).toISOString() };
      this.plans.clear(); this.plans.set(plan.planId, { ...plan, fp: await fingerprint(actions), at: this.now(), roots });
      return plan;
    });
  }
  private now() { return this.o.now?.() ?? Date.now(); }
  apply(planId: unknown) {
    return this.once(async () => {
      const plan = this.plans.get(String(planId));
      if (!plan || this.now() - plan.at > 15 * 60_000) throw new Error('Preview again before applying; the reviewed plan expired.');
      if (await fingerprint(plan.actions) !== plan.fp) { this.plans.delete(plan.planId); throw new Error('A target changed after the preview. Nothing was applied; preview again.'); }
      const rt = await this.rt();
      const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
      const dir = path.join(this.o.dataRoot, 'rea-backups', `${stamp}-${plan.client}`); const backups: string[] = [];
      for (const [i, a] of plan.actions.entries()) {
        if (a.kind !== 'configure_client') continue;
        const st = await fs.lstat(a.target).catch(() => null); if (!st?.isFile()) continue;
        if (st.size > 5 * 1024 * 1024) throw new Error('Client configuration is unexpectedly large; HubX stopped.');
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const copy = path.join(dir, `${i}-${path.basename(a.target)}`); await fs.copyFile(a.target, copy, fs.constants.COPYFILE_EXCL); await fs.chmod(copy, 0o600);
        backups.push(copy);
      }
      if (backups.length) await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ client: plan.client, originals: plan.actions.filter(a => a.kind === 'configure_client').map(a => a.target), backups }, null, 2), { mode: 0o600 });
      this.plans.delete(plan.planId);
      const r = await this.run(rt, ['setup', '--client', plan.client, ...(plan.skill ? [] : ['--skill=false']), '--yes', '--json']);
      const out = (() => { try { return parseJson(r.stdout); } catch { return null; } })();
      if (r.code !== 0 || !out || out.status !== 'ready') throw new Error(`REA setup did not finish (${out?.status ?? `exit ${r.code}`}). Your backups: ${backups.join(', ') || 'none needed'}. ${redact(r.stderr).slice(-300)}`);
      const record: ReaSetupRecord = { client: plan.client, appliedAt: new Date(this.now()).toISOString(), backups, actions: (out.appliedActions ?? []).map(String) };
      const doctor = await this.doctorNow(rt, plan.client);
      return { record, doctor };
    });
  }
  private async doctorNow(rt: Runtime, client: ReaClient) {
    const r = await this.run(rt, ['doctor', '--client', client, '--json'], 180_000);
    return summarizeDoctor(parseJson(r.stdout), client);
  }
  doctor(client: unknown, consent: unknown) {
    if (!validClient(client)) throw new Error('Unknown REA client.');
    if (consent !== true) throw new Error('Explicit consent is required.');
    return this.once(async () => { const rt = await this.rt(); await this.verifyRegistry(rt); return this.doctorNow(rt, client); });
  }
}
