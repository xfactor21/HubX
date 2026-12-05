import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { canReviewMcp, mcpById, type McpEntry, type McpReview, type McpWriteHost } from '../../../hubx-core/mcp';
import { McpError, patchMcp, snippetFor } from './mcp-format';
import { hash, maxConfig, replaceMcpFile, safeDirectory, snapshot, stale, type Snapshot } from './mcp-files';

export function reviewedRequest(id: unknown, host: unknown): {entry: McpEntry; host: McpWriteHost} {
  const entry = mcpById(id);
  if (!entry || (host !== 'codex-cli' && host !== 'codex-desktop' && host !== 'claude-code') || !canReviewMcp(entry, host))
    throw new McpError('HubX only writes reviewed endpoint entries for supported hosts. Use the official guide for this combination.');
  return { entry, host };
}

type Receipt = { version: 1; previous: string | null; appliedHash: string; mode: number };
type Pending = { token: string; expires: number; target: string; entry: McpEntry; host: McpWriteHost; before: Snapshot | null;
  after: string | null; receiptFile: string; operation: 'apply' | 'undo' };
const receiptOpts = { max: 6 * maxConfig + 4096, privateFile: true };
const checkMode = (s: Snapshot | null, expected: number) => process.platform === 'win32' || s?.mode === expected;
export class McpController {
  private pending?: Pending;
  private busy = false;
  private expiry?: ReturnType<typeof setTimeout>;
  constructor(private root: string, private codexHome: string, private now = Date.now) {}
  private get backupDir() { return path.join(this.root, 'mcp-private-backups'); }
  async exclusive<T>(fn: () => Promise<T>) {
    if (this.busy) throw new McpError('Another MCP operation is already open.');
    this.busy = true;
    try { return await fn(); } finally { this.busy = false; }
  }
  clear() { clearTimeout(this.expiry); this.expiry = undefined; this.pending = undefined; }
  async review(entry: McpEntry, host: McpWriteHost, project?: string): Promise<McpReview> {
    this.clear();
    if (!canReviewMcp(entry, host)) throw new McpError('This endpoint is guide-only.');
    const folder = host === 'claude-code' ? project : this.codexHome;
    if (!folder || !path.isAbsolute(folder)) throw new McpError('Select an existing local project or use an absolute CODEX_HOME.');
    const target = path.join(folder, host === 'claude-code' ? '.mcp.json' : 'config.toml');
    const before = await snapshot(target);
    const receiptKey = hash(`${process.platform === 'win32' ? target.toLowerCase() : target}\0${entry.id}`);
    const receiptFile = path.join(this.backupDir, `${receiptKey}.json`);
    const record = await this.readReceipt(receiptFile, entry, host);
    const base = { target, snippet: snippetFor(entry, host), hasBackup: before !== null };
    const issue = (status: 'ready' | 'managed', operation: Pending['operation'], after: string | null, hasBackup: boolean): McpReview => {
      const token = randomUUID();
      this.pending = { token, expires: this.now() + 5 * 60_000, entry, host, target, before, after, operation, receiptFile };
      this.expiry = setTimeout(() => this.clear(), 5 * 60_000);
      this.expiry.unref();
      return { ...base, status, hasBackup, token };
    };
    if (record && before && hash(before.text) === record.appliedHash && checkMode(before, record.mode))
      return issue('managed', 'undo', record.previous, record.previous !== null);
    if (record && (before?.text ?? null) !== record.previous) return { ...base, status: 'changed', hasBackup: record.previous !== null };
    const after = patchMcp(before?.text ?? null, entry, host);
    if (after === null) return { ...base, status: 'conflict', hasBackup: false };
    if (Buffer.byteLength(after) > maxConfig) throw new McpError('The proposed host configuration is too large.');
    return issue('ready', 'apply', after, before !== null);
  }
  async commit(token: unknown, operation: Pending['operation'], confirm: (review: Pick<Pending,'target'|'entry'|'host'|'operation'>) => Promise<boolean>) {
    const p = this.pending;
    this.clear();
    if (!p || p.token !== token || p.operation !== operation || p.expires <= this.now()) throw new McpError('The review is invalid or expired. Review the configuration again.');
    if (!(await confirm({target:p.target, entry:p.entry, host:p.host, operation:p.operation}))) return { ok: false, cancelled: true };
    if (p.expires <= this.now()) throw new McpError('The review expired. Review the configuration again.');
    const optional = await snapshot(p.target);
    if (optional?.identity !== p.before?.identity || optional?.text !== p.before?.text || optional?.mode !== p.before?.mode) throw stale();
    if (operation === 'apply') {
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      await safeDirectory(this.root);
      await fs.mkdir(this.backupDir, { mode: 0o700 }).catch(e => { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; });
      await safeDirectory(this.backupDir, true);
      const priorReceipt = await snapshot(p.receiptFile, receiptOpts.max, true);
      const record: Receipt = { version: 1, previous: p.before?.text ?? null, appliedHash: hash(p.after!), mode: p.before?.mode ?? 0o600 };
      await replaceMcpFile(p.receiptFile, priorReceipt, JSON.stringify(record), receiptOpts);
      // The backup is written before publishing the new config, including when the old file did not exist.
      await replaceMcpFile(p.target, p.before, p.after);
      return { ok: true, message: 'Configuration written. Restart or reload the host, authorize there if needed, and verify the server and tool permissions. HubX did not connect.' };
    }
    const record = await this.readReceipt(p.receiptFile, p.entry, p.host);
    if (!record || !p.before || hash(p.before.text) !== record.appliedHash || !checkMode(p.before, record.mode) || p.after !== record.previous) throw stale();
    await replaceMcpFile(p.target, p.before, p.after);
    // If cleanup fails, the intact receipt is safe: the old bytes no longer match its applied hash.
    await fs.unlink(p.receiptFile).catch(() => {});
    return { ok: true, message: 'Undid the unchanged HubX configuration. Account connections and OAuth grants were not revoked; manage those in the host.' };
  }
  private async readReceipt(file: string, entry: McpEntry, host: McpWriteHost): Promise<Receipt | null> {
    try { await fs.lstat(this.backupDir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
    const rec = await snapshot(file, receiptOpts.max, true);
    if (!rec) return null;
    try {
      const v = JSON.parse(rec.text) as Receipt;
      if (v.version !== 1 || (v.previous !== null && (typeof v.previous !== 'string' || Buffer.byteLength(v.previous) > maxConfig)) || !Number.isInteger(v.mode) || v.mode < 0 || v.mode > 0o777) throw new Error();
      // A receipt is never authority to write an arbitrary file or restore arbitrary settings.
      const expected = patchMcp(v.previous, entry, host);
      if (!expected || hash(expected) !== v.appliedHash) throw new Error();
      return v;
    } catch { throw new McpError('The local backup record could not be verified. Nothing was changed.'); }
  }
}
