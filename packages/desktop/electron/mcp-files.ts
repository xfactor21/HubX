import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { McpError } from './mcp-format';

export const maxConfig = 1024 * 1024;
export interface Snapshot { text: string; identity: string; mode: number }
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
const owner = (stat: {uid: number}) => process.getuid === undefined || stat.uid === process.getuid();
const samePath = (a: string, b: string) => path.relative(a, b) === '';
const same = (a: Snapshot | null,b: Snapshot | null) => a?.identity === b?.identity && a?.text === b?.text && a?.mode === b?.mode;
export const stale = () => new McpError('The configuration changed after review. Reopen the review; no configuration was replaced.');

export async function safeDirectory(dir: string, privateDir = false) {
  if (!path.isAbsolute(dir) || (process.platform === 'win32' && (!/^[a-z]:\\/i.test(dir) || dir.slice(2).includes(':')))) throw new McpError('Choose a local configuration folder.');
  const real = await fs.realpath(dir).catch(e => {
    if (code(e) === 'ENOENT') throw new McpError('Configuration folder not found. Open the host first or pick an existing project directory.');
    throw e;
  });
  const stat = await fs.lstat(dir);
  if (!samePath(real, dir) || !stat.isDirectory() || !owner(stat) ||
    (process.platform !== 'win32' && (stat.mode & (privateDir ? 0o077 : 0o022)) !== 0)) throw new McpError('Use a real, user-owned folder that is not writable by other users. Backup storage must be private.');
  // Refuse ancestors other OS users can replace. The OS temp directory is acceptable if sticky and root-owned.
  if (process.getuid) for (let parent=path.dirname(dir); ; parent=path.dirname(parent)) {
    const s=await fs.lstat(parent);
    if (!s.isDirectory() || (s.uid !== 0 && !owner(s)) || ((s.mode & 0o022) && !(s.uid === 0 && (s.mode & 0o1000))))
      throw new McpError('An ancestor of this folder is not safe for local configuration writes.');
    if (path.dirname(parent) === parent) break;
  }
}

export async function snapshot(file: string, max = maxConfig, privateFile = false): Promise<Snapshot | null> {
  await safeDirectory(path.dirname(file), privateFile);
  const f = await fs.lstat(file).catch(e => { if (code(e) === 'ENOENT') return null; throw e; });
  if (!f) return null;
  const check = (s: typeof f) => {
    if (!s.isFile() || s.nlink !== 1 || !owner(s) || s.size > max ||
      (process.platform !== 'win32' && (s.mode & (privateFile ? 0o7077 : 0o7022)) !== 0))
      throw new McpError('Only regular, user-owned, unlinked files within the size limit can be changed.');
  };
  check(f);
  const fd = await fs.open(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  const id = (s: typeof f) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
  try {
    const before = await fd.stat(); check(before);
    if (id(f) !== id(before)) throw stale();
    const buf = Buffer.alloc(before.size + 1);
    let n = 0;
    while (n < buf.length) {
      const {bytesRead} = await fd.read(buf, n, buf.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n !== before.size || id(await fd.stat()) !== id(before) || id(await fs.lstat(file)) !== id(before)) throw stale();
    const bytes = buf.subarray(0, n);
    const text = bytes.toString('utf8');
    if (!Buffer.from(text).equals(bytes) || text.startsWith('\ufeff') || text.includes('\0')) throw new McpError('Use valid UTF-8 without a byte-order mark or NUL bytes. No changes made.');
    return { text, identity: id(before), mode: before.mode & 0o777 };
  } finally { await fd.close(); }
}

export async function replaceMcpFile(file: string, before: Snapshot | null, next: string | null, opts = {max: maxConfig, privateFile: false}) {
  const check = async () => { if (!same(await snapshot(file, opts.max, opts.privateFile), before)) throw stale(); };
  await check();
  if (next === null) { if (before) await fs.unlink(file); return; }
  if (Buffer.byteLength(next) > opts.max) throw new McpError('The proposed file exceeds the size limit.');
  const temp = path.join(path.dirname(file), `.hubx-mcp-${randomUUID()}.tmp`);
  const fd = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await fd.writeFile(next);
      if (before && process.platform !== 'win32') await fd.chmod(before.mode);
      await fd.sync();
    } finally { await fd.close(); }
    await check();
    // For a new file, publication must fail rather than overwrite any intervening creation.
    if (!before) await fs.link(temp, file);
    else await fs.rename(temp, file);
  } finally { await fs.unlink(temp).catch(() => {}); }
}
