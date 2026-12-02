export type HostId = 'claude-code' | 'claude-desktop' | 'codex-cli' | 'codex-desktop';
export type InstallTarget = 'claude-code' | 'codex';
export type Scope = 'user' | 'project';
export type ReaClient = 'claude_code' | 'claude_desktop' | 'codex';
export interface SkillFile { path: string; sourcePath: string; bytes: number; sha256: string }
export interface SkillEntry {
  id: string; name: string; title: string; category: string; description: string;
  repo: string; commit: string; sourcePath: string; checkedAt: string; sourceUpdatedAt: string;
  license: string; licenseUrl: string; sourceUrl: string; hosts: HostId[]; requirements: string;
  files: SkillFile[]; bytes: number; caveat: string; delivery: 'files' | 'rea-setup';
  version?: string; integrity?: string; tarball?: string; tarballBytes?: number; npmFiles?: SkillFile[];
}
export interface SkillRequest { id: string; target: InstallTarget; scope: Scope }
export interface SkillPlan extends SkillRequest {
  name: string; base: string; resolvedBase: string; destination: string;
  state: 'ready' | 'exists-pinned' | 'exists-different' | 'blocked';
  reason?: string; files: SkillFile[]; bytes: number; sourceUrl: string; managed: boolean;
}
export interface SkillInstall { key: string; id: string; target: InstallTarget; scope: Scope; destination: string; commit: string; installedAt: string; files: { path: string; sha256: string; bytes: number }[] }
export interface ReaPrereqs {
  platform: string; node: { found: boolean; version?: string; path?: string; compatible: boolean };
  npx: boolean; ps: boolean | null; clients: { client: ReaClient; label: string; profile: string; detected: boolean; note?: string }[];
}
export interface ReaAction { id: string; kind: string; label: string; target: string; operation: string; backupPath?: string; detail: string }
export interface ReaPlan { planId: string; client: ReaClient; skill: boolean; actions: ReaAction[]; integrity: string; createdAt: string }
export interface ReaDoctor { healthy: boolean; node?: string; registration?: string; skill?: string; toolCount?: number; liveServer: string; packageVersion?: string; skillVersion?: string; checks: { name: string; ok: boolean; detail?: string }[] }
export interface ReaSetupRecord { client: ReaClient; appliedAt: string; backups: string[]; actions: string[] }
