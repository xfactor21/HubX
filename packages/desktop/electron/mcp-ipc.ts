import { dialog, type BrowserWindow } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { mcpHosts } from '../../../hubx-core/mcp';
import { McpController, reviewedRequest } from './mcp-controller';
import { McpError } from './mcp-format';

type Handle = (channel: string, fn: (...args: any[]) => any) => void;
export function registerMcpHandlers(handle: Handle, root: string, getWindow: () => BrowserWindow | null, configWrite: <T>(fn: () => Promise<T>) => Promise<T>) {
  const testHome = process.env.HUBX_TEST_HOME;
  const codexHome = testHome && path.isAbsolute(testHome) ? path.join(testHome, '.codex') : process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const controller = new McpController(root, codexHome);
  const guarded = <T>(fn: () => Promise<T>) => controller.exclusive(fn).catch((e: unknown) => ({ ok: false,
    message: e instanceof McpError ? e.message : 'HubX could not safely complete the local MCP operation. Check file access and reopen the review to confirm its current state.' }));
  const requirePilotPlatform = () => {
    if (process.platform !== 'linux') throw new McpError('Native MCP writes are enabled only on Linux in this preview. Use the official host guide on this OS.');
  };
  handle('mcp:review', (id: unknown, candidate: unknown) => guarded(async () => {
    requirePilotPlatform();
    controller.clear();
    const {entry, host} = reviewedRequest(id, candidate);
    let project: string | undefined;
    if (host === 'claude-code') {
      const result = await dialog.showOpenDialog(getWindow()!, { title: 'Choose the trusted Claude Code project root', properties: ['openDirectory'] });
      if (result.canceled || !result.filePaths[0]) return { ok: false, cancelled: true };
      project = result.filePaths[0];
    }
    return { ok: true, review: await controller.review(entry, host, project) };
  }));
  const commit = (operation: 'apply' | 'undo', token: unknown, consent: unknown) => guarded(async () => {
    requirePilotPlatform();
    if (consent !== true) throw new McpError('Explicit consent is required.');
    return configWrite(() => controller.commit(token, operation, async ({target, entry, host}) => {
      const apply = operation === 'apply';
      const result = await dialog.showMessageBox(getWindow()!, {
        type: 'warning', title: 'HubX · MCP configuration',
        message: `${apply ? 'Add' : 'Undo'} ${entry.name} in ${mcpHosts[host]}?`,
        detail: `${target}\n${entry.url}\n\n${apply ? 'HubX writes only this connection setting. The host may contact the server after loading the configuration. Review tool permissions in the host.' : 'HubX only restores the unchanged config. OAuth grants and external changes are not revoked.'}`,
        buttons: ['Cancel', apply ? 'Write configuration' : 'Undo configuration'], cancelId: 0, defaultId: 0, noLink: true,
      });
      return result.response === 1;
    }));
  });
  handle('mcp:apply', (token: unknown, consent: unknown) => commit('apply', token, consent));
  handle('mcp:undo', (token: unknown, consent: unknown) => commit('undo', token, consent));
}
