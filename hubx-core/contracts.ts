import type { McpHost, McpReview } from './mcp';
import type { Offer } from './releases';
import type { ScanResult } from './hardware';
import type { ReaClient, ReaDoctor, ReaPlan, ReaPrereqs, ReaSetupRecord, SkillInstall, SkillPlan, SkillRequest } from './skill-types';
export interface Registration { kind: 'file' | 'url'; target: string }
export interface Settings { automaticChecks: boolean }
export interface LocalState { settings: Settings; registrations: Record<string,Registration>; downloads: Record<string,Offer>; welcomed: boolean; skillInstalls: Record<string,SkillInstall>; reaSetups: Partial<Record<ReaClient,ReaSetupRecord>> }
export interface Progress { id: string; received: number; total: number; status: string }
export interface Result { ok: boolean; message?: string; state?: LocalState; cancelled?: boolean }
export interface SkillContext extends Result { home?: string; project?: string | null }
export interface PlanResult extends Result { plan?: SkillPlan }
export interface PrereqResult extends Result { prereqs?: ReaPrereqs }
export interface ReaPlanResult extends Result { plan?: ReaPlan }
export interface ReaApplyResult extends Result { record?: ReaSetupRecord; doctor?: ReaDoctor }
export interface ReaDoctorResult extends Result { doctor?: ReaDoctor }
export interface McpReviewResult extends Result { review?: McpReview }
export interface HubAPI {
  mcpReview(id: string, host: McpHost): Promise<McpReviewResult>;
  mcpApply(token: string, consent: boolean): Promise<Result>;
  mcpUndo(token: string, consent: boolean): Promise<Result>;
  getState(): Promise<LocalState>;
  scanHardware(consent: boolean): Promise<ScanResult>;
  saveSettings(settings: Settings): Promise<Result>;
  welcome(): Promise<Result>;
  setUrl(id: string, url: string): Promise<Result>;
  chooseFile(id: string): Promise<Result>;
  clear(id: string): Promise<Result>;
  launch(id: string): Promise<Result>;
  check(ids: string[]): Promise<Offer[]>;
  download(id: string): Promise<Result>;
  cancel(id: string): Promise<Result>;
  openDownload(id: string): Promise<Result>;
  openOfficial(url: string): Promise<Result>;
  onProgress(cb: (p: Progress) => void): () => void;
  skillContext(): Promise<SkillContext>;
  chooseProject(): Promise<SkillContext>;
  planSkill(req: SkillRequest): Promise<PlanResult>;
  installSkill(req: SkillRequest, destination: string): Promise<Result>;
  removeSkill(key: string): Promise<Result>;
  exportSkillZip(id: string): Promise<Result>;
  reaPrereqs(): Promise<PrereqResult>;
  reaPreview(client: ReaClient, consent: boolean): Promise<ReaPlanResult>;
  reaApply(planId: string): Promise<ReaApplyResult>;
  reaDoctor(client: ReaClient, consent: boolean): Promise<ReaDoctorResult>;
}
export const defaultState = (): LocalState => ({settings:{automaticChecks:false},registrations:{},downloads:{},welcomed:false,skillInstalls:{},reaSetups:{}});
/** Fill fields added after older state shapes (e.g. a pre-Phase-3 main process) so the renderer never reads undefined maps. */
export const normalizeState = (s: Partial<LocalState>): LocalState => ({...defaultState(),...s,skillInstalls:s.skillInstalls ?? {},reaSetups:s.reaSetups ?? {}});
