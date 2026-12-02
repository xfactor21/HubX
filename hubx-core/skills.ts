import { skillSnapshot } from './skills-snapshot';
import type { HostId, InstallTarget, ReaClient, Scope, SkillEntry, SkillFile } from './skill-types';
export type * from './skill-types';

export const skills: SkillEntry[] = skillSnapshot;
export const SKILLS_CHECKED = '2026-10-24';
export const REA_VERSION = '6.7.0';
export const REA_ENGINE = '^22.19.0 || ^24.11.0 || >=26.0.0';
export const skillRepos = ['anthropics/skills', 'openai/plugins', 'morluto/rea'] as const;

export const skillDocs = {
  claudeCode: 'https://code.claude.com/docs/en/skills',
  claudeUpload: 'https://claude.com/docs/skills/how-to',
  codex: 'https://learn.chatgpt.com/docs/build-skills',
  reaRepo: 'https://github.com/morluto/rea',
  reaNpm: 'https://www.npmjs.com/package/rea-agents/v/6.7.0',
  reaInstall: 'https://github.com/morluto/rea/blob/1d896e03b776453282beca7fd89338be778bfca2/docs/installation.md',
  reaClients: 'https://github.com/morluto/rea/blob/1d896e03b776453282beca7fd89338be778bfca2/docs/client-configuration.md',
  anthropicRepo: 'https://github.com/anthropics/skills',
  openaiPlugins: 'https://github.com/openai/plugins',
} as const;

export const hostInfo: Record<HostId, { label: string; method: string; user: string; project: string; docs: string }> = {
  'claude-code': { label: 'Claude Code', method: 'Local skill folder', user: '~/.claude/skills/<name>', project: '<project>/.claude/skills/<name>', docs: skillDocs.claudeCode },
  'codex-cli': { label: 'Codex CLI', method: 'Local skill folder', user: '~/.agents/skills/<name>', project: '<repo>/.agents/skills/<name>', docs: skillDocs.codex },
  'codex-desktop': { label: 'Codex desktop', method: 'Same local folder as Codex CLI', user: '~/.agents/skills/<name>', project: '<repo>/.agents/skills/<name>', docs: skillDocs.codex },
  'claude-desktop': { label: 'Claude Desktop', method: 'Account ZIP import (Customize › Skills)', user: 'Not a local folder', project: 'Not supported', docs: skillDocs.claudeUpload },
};
export const installTargets: Record<InstallTarget, { label: string; hosts: HostId[]; segments: string[]; reaClient: ReaClient }> = {
  'claude-code': { label: 'Claude Code', hosts: ['claude-code'], segments: ['.claude', 'skills'], reaClient: 'claude_code' },
  codex: { label: 'Codex CLI + Codex desktop', hosts: ['codex-cli', 'codex-desktop'], segments: ['.agents', 'skills'], reaClient: 'codex' },
};
export const reaClients: { client: ReaClient; label: string; hosts: HostId[] }[] = [
  { client: 'claude_code', label: 'Claude Code', hosts: ['claude-code'] },
  { client: 'codex', label: 'Codex CLI + desktop', hosts: ['codex-cli', 'codex-desktop'] },
  { client: 'claude_desktop', label: 'Claude Desktop', hosts: ['claude-desktop'] },
];

export const skillById = (id: unknown) => skills.find(s => s.id === id);
export const supportsTarget = (s: SkillEntry, t: InstallTarget) => s.delivery === 'files' && installTargets[t].hosts.every(h => s.hosts.includes(h));
export const supportsZip = (s: SkillEntry) => s.hosts.includes('claude-desktop');
export const zipFiles = (s: SkillEntry) => s.delivery === 'rea-setup' ? s.npmFiles ?? [] : s.files;
export type HostSupport = 'folder' | 'zip' | 'rea' | 'manual';
export function hostSupport(s: SkillEntry, h: HostId): HostSupport {
  if (!s.hosts.includes(h)) return 'manual';
  if (s.delivery === 'rea-setup') return 'rea';
  return h === 'claude-desktop' ? 'zip' : 'folder';
}
export const supportLabel: Record<HostSupport, string> = { folder: 'Folder install', zip: 'ZIP export', rea: 'REA setup', manual: 'Manual / unverified' };

const SEGMENT = /^[A-Za-z0-9._ ()+-]+$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
export function safeRelativePath(p: unknown): p is string {
  if (typeof p !== 'string' || !p || p.length > 240 || p.includes('\\') || p.includes(':') || p.startsWith('/')) return false;
  return p.split('/').every(seg => SEGMENT.test(seg) && seg !== '.' && seg !== '..' && !RESERVED.test(seg) && !/[. ]$/.test(seg));
}
export const validSkillName = (n: unknown): n is string => typeof n === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(n);

export function validateEntry(s: SkillEntry): string[] {
  const errors: string[] = [];
  if (!validSkillName(s.name)) errors.push('invalid name');
  if (!(skillRepos as readonly string[]).includes(s.repo)) errors.push('unapproved repository');
  if (!/^[0-9a-f]{40}$/.test(s.commit)) errors.push('commit is not pinned');
  const files = zipFiles(s);
  if (!files.some(f => f.path === 'SKILL.md')) errors.push('missing SKILL.md');
  const seen = new Set<string>();
  for (const f of files) {
    if (!safeRelativePath(f.path) || !safeRelativePath(f.sourcePath)) errors.push(`unsafe path ${f.path}`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256) || !Number.isInteger(f.bytes) || f.bytes < 0 || f.bytes > 2_000_000) errors.push(`bad record ${f.path}`);
    const k = f.path.toLowerCase(); if (seen.has(k)) errors.push(`case collision ${f.path}`); seen.add(k);
    if (files.some(o => o !== f && o.path.toLowerCase().startsWith(k + '/'))) errors.push(`file/folder collision ${f.path}`);
  }
  if (s.delivery === 'files' && s.bytes !== files.reduce((a, f) => a + f.bytes, 0)) errors.push('byte total mismatch');
  if (s.delivery === 'rea-setup' && (s.version !== REA_VERSION || !s.integrity?.startsWith('sha512-') || s.tarball !== `https://registry.npmjs.org/rea-agents/-/rea-agents-${REA_VERSION}.tgz`)) errors.push('REA npm pin mismatch');
  return errors;
}
export const rawUrl = (s: SkillEntry, f: SkillFile) => `https://raw.githubusercontent.com/${s.repo}/${s.commit}/${f.sourcePath.split('/').map(encodeURIComponent).join('/')}`;
export const installKey = (id: string, target: InstallTarget, scope: Scope, destination: string) => `${id}|${target}|${scope}|${destination}`;

/** Minimal semver range check for the npm-published REA engine ranges (^ and >= alternatives). */
export function nodeSatisfies(version: string, range = REA_ENGINE): boolean {
  const v = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim()); if (!v) return false;
  const [maj, min, pat] = [Number(v[1]), Number(v[2]), Number(v[3])];
  const cmp = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
  return range.split('||').some(part => {
    const m = /^\s*(\^|>=)(\d+)\.(\d+)\.(\d+)\s*$/.exec(part); if (!m) return false;
    const want = [Number(m[2]), Number(m[3]), Number(m[4])];
    if (m[1] === '>=') return cmp([maj, min, pat], want) >= 0;
    return maj === want[0] && cmp([maj, min, pat], want) >= 0;
  });
}
export const allSkillLinks = () => [...Object.values(skillDocs), ...skills.flatMap(s => [s.sourceUrl, s.licenseUrl])];
