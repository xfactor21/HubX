import { isDeepStrictEqual } from 'node:util';
import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import { parse as parseToml, type TomlTable } from 'smol-toml';
import type { McpEntry, McpWriteHost } from '../../../hubx-core/mcp';

export class McpError extends Error {}
export const serverKey = (entry: McpEntry) => `hubx-${entry.id}`;
export const snippetFor = (entry: McpEntry, host: McpWriteHost) => host === 'claude-code'
  ? JSON.stringify({ mcpServers: { [serverKey(entry)]: { type: 'http', url: entry.url! } } }, null, 2)
  : `[mcp_servers.${serverKey(entry)}]\nurl = ${JSON.stringify(entry.url)}`;
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.prototype.toString.call(v) === '[object Object]' && [Object.prototype, null].includes(Object.getPrototypeOf(v));

function jsonTree(text: string) {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  if (errors.length || tree?.type !== 'object') throw new McpError('HubX requires a valid, strict JSON object for .mcp.json. No changes made.');
  const pending: Node[] = [tree];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const property of node.children ?? []) {
        const key = property.children![0]!.value as string;
        if (keys.has(key)) throw new McpError('Duplicate JSON keys are ambiguous. No changes made.');
        keys.add(key);
      }
    }
    for (const child of node.children ?? []) pending.push(child);
  }
  return tree;
}

export function patchMcp(original: string | null, entry: McpEntry, host: McpWriteHost): string | null {
  const key = serverKey(entry);
  if (host === 'claude-code') {
    const text = original ?? '{}\n';
    const tree = jsonTree(text);
    const current = JSON.parse(text) as Record<string, unknown>;
    if (Object.hasOwn(current, 'mcpServers') && !object(current.mcpServers)) throw new McpError('The existing mcpServers value is not an object. No changes made.');
    const servers = current.mcpServers as Record<string, unknown> | undefined;
    if (servers && Object.hasOwn(servers, key)) return null;
    const container = tree.children?.find(p => p.children?.[0]?.value === 'mcpServers')?.children?.[1] ?? tree;
    const inner = { type: 'http', url: entry.url! };
    const item = servers ? inner : { [key]: inner };
    const field = servers ? key : 'mcpServers';
    const offset = container.offset + container.length - 1;
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    // Insert just before the final property’s trailing whitespace, so no unrelated bytes move or change.
    const last = container.children?.at(-1);
    const at = last ? last.offset + last.length : container.offset + 1;
    const addition = `${last ? ',' : ''}${nl}${servers?'    ':'  '}${JSON.stringify(field)}: ${JSON.stringify(item)}${text.slice(at, offset).includes('\n') ? '' : `${nl}${servers?'  ':''}`}`;
    const next = text.slice(0, at) + addition + text.slice(at);
    const expected = { ...current, mcpServers: { ...servers, [key]: inner } };
    if (!isDeepStrictEqual(JSON.parse(next), expected)) throw new McpError('Could not preserve the existing JSON configuration.');
    return next;
  }
  const text = original ?? '';
  let current: TomlTable;
  try { current = parseToml(text, { integersAsBigInt: 'asNeeded' }); } catch { throw new McpError('HubX could not validate the existing Codex TOML. No changes made.'); }
  if (Object.hasOwn(current, 'mcp_servers') && !object(current.mcp_servers)) throw new McpError('The existing mcp_servers value is not a table. No changes made.');
  const servers = current.mcp_servers as Record<string, unknown> | undefined;
  if (servers && Object.hasOwn(servers, key)) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const next = text + (!text ? '' : text.endsWith('\n') ? nl : nl + nl) + snippetFor(entry, host).replace('\n', nl) + nl;
  try {
    const result = parseToml(next, { integersAsBigInt: 'asNeeded' });
    if (!object(result.mcp_servers) || !Object.hasOwn(result.mcp_servers, key) ||
        !object(result.mcp_servers[key]) || !isDeepStrictEqual({ ...result.mcp_servers[key] }, { url: entry.url })) throw new Error();
    delete result.mcp_servers[key];
    if (!servers) delete result.mcp_servers;
    if (!isDeepStrictEqual(result, current)) throw new Error();
  } catch { throw new McpError('This TOML layout cannot be updated without risking existing settings. Use the host’s own setup guide.'); }
  return next;
}
