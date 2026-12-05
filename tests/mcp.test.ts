import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mcpById, mcpCatalog, mcpHosts, canReviewMcp } from '../hubx-core/mcp';
import { McpController, reviewedRequest } from '../packages/desktop/electron/mcp-controller';
import { patchMcp } from '../packages/desktop/electron/mcp-format';
import { maxConfig } from '../packages/desktop/electron/mcp-files';

const learn = mcpById('microsoft-learn')!;
const cf = mcpById('cloudflare-docs')!;
const json = '{\r\n\t"mcpServers": { "other": { "command": "existing", "env": { "TEST_ONLY": "fixture-value" } } },\r\n\t"extra": [1,true]\r\n}\r\n';
const toml = '# header\r\nmodel = "test"\r\nlarge = 9223372036854775807\r\n[mcp_servers.other]\r\ncommand = "existing"\r\n';
const allow = async () => true;

describe('MCP catalog and formats', () => {
  test('30 unique records, precise transports, credentials, licenses, host ownership', () => {
    expect(mcpCatalog).toHaveLength(30);
    expect(new Set(mcpCatalog.map(e=>e.id)).size).toBe(30);
    expect(mcpCatalog.filter(e=>e.transport==='hosted')).toHaveLength(18);
    expect(mcpCatalog.filter(e=>e.transport==='local')).toHaveLength(2);
    expect(mcpCatalog.filter(e=>e.transport==='stdio')).toHaveLength(10);
    for (const e of mcpCatalog) {
      expect(e.id).toMatch(/^[a-z][a-z\d-]*$/);
      expect(new URL(e.docs).protocol).toBe('https:');
      for (const val of [e.name,e.package,e.runtime,e.credentials,e.permissions,e.license]) expect(val.length).toBeGreaterThan(3);
      expect(e.hosts.every(h=>Object.hasOwn(mcpHosts,h))).toBeTrue();
      const url = e.url ? new URL(e.url) : null;
      if (e.transport==='local') expect(url?.hostname).toBe('127.0.0.1');
      if (e.reviewedWrite) expect([url?.protocol,url?.username,url?.password,url?.search,url?.hash]).toEqual(['https:','','','','']);
      expect(canReviewMcp(e,'claude-desktop')).toBeFalse();
    }
    expect(mcpCatalog.filter(e=>e.reviewedWrite).map(e=>e.id)).toEqual(['microsoft-learn','cloudflare-docs','notion','linear','figma-cloud']);
    expect(mcpById('rea')?.route).toBe('rea');
    expect(mcpById('voicebox')?.docs).toBe('https://github.com/xfactor21/voicebox');
  });
  test('unsupported hosts, raw endpoint, object or command requests cannot configure', () => {
    for (const [id,host] of [['https://example.test/mcp','codex-cli'], [{url:learn.url},'codex-cli'], ['rea','codex-cli'], ['voicebox','claude-code'], [learn.id,'claude-desktop'], [learn.id,'toString'], [learn.id,{host:'codex-cli'}]]) expect(()=>reviewedRequest(id,host)).toThrow('reviewed endpoint');
    for (const host of ['codex-cli','codex-desktop','claude-code'] as const) expect(reviewedRequest(learn.id,host).host).toBe(host);
  });
  test('strict JSON inserts one property without rewriting unrelated bytes including CRLF', () => {
    const patched = patchMcp(json,learn,'claude-code')!;
    const old = JSON.parse(json);
    const next = JSON.parse(patched);
    expect(next).toEqual({ ...old, mcpServers: {...old.mcpServers, 'hubx-microsoft-learn': {type:'http',url:learn.url}} });
    expect(patched.replace(/,\r\n    "hubx-microsoft-learn": \{[^\n]+\}\r\n  /,'')).toBe(json);
    expect(patchMcp(patched,learn,'claude-code')).toBeNull();
    expect(JSON.parse(patchMcp(null,learn,'claude-code')!)).toHaveProperty('mcpServers');
    expect(JSON.parse(patchMcp('{"__proto__":"unchanged","mcpServers":{}}',learn,'claude-code')!).__proto__).toBe('unchanged');
  });
  test.each(['{"mcpServers":[]}', '[]', '{ "a":1, "\\u0061":2 }','{"other":{"key":0,"key":1}}','{"mcpServers":{},}', '{ /* hi */ }','{} {}',''])('refuses malformed or ambiguous JSON: %s', text => {
    expect(()=>patchMcp(text,learn,'claude-code')).toThrow();
  });
  test('TOML keeps comments, CRLF, large integers, other servers and literals', () => {
    const next = patchMcp(toml,learn,'codex-cli')!;
    expect(next).toBe(`${toml}\r\n[mcp_servers.hubx-microsoft-learn]\r\nurl = "${learn.url}"\r\n`);
    expect(patchMcp(next,learn,'codex-cli')).toBeNull();
    expect(patchMcp('when = 2026-10-01\n[mcp_servers]\n',learn,'codex-desktop')).toContain('2026-10-01');
  });
  test.each(['x = "not closed', 'mcp_servers = 5', 'mcp_servers = {}','[[mcp_servers]]\nurl="x"','a=0\na=1','mcp_servers.other = {command="test"}\n[mcp_servers]\n'])('refuses ambiguous TOML: %s', text => {
    expect(()=>patchMcp(text,learn,'codex-cli')).toThrow();
  });
});

describe('MCP native transaction', () => {
  let dir: string, root: string, codex: string, project: string, config: string, controller: McpController;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'hubx-mcp-'));
    root = path.join(dir,'data'); codex=path.join(dir,'custom-codex'); project=path.join(dir,'project'); config=path.join(codex,'config.toml');
    await fs.mkdir(codex); await fs.mkdir(project);
    controller = new McpController(root,codex);
  });
  afterEach(()=>fs.rm(dir,{recursive:true,force:true}));
  test('review read-only; apply backs up exact bytes privately; restart-safe undo', async () => {
    await fs.writeFile(config,toml,{mode:0o640});
    const first = await controller.review(learn,'codex-cli');
    expect(first).toMatchObject({status:'ready',target:config,hasBackup:true});
    expect(first.snippet).not.toContain('existing');
    expect(await fs.readFile(config,'utf8')).toBe(toml);
    expect(await fs.stat(root).catch(()=>null)).toBeNull();
    const applied = await controller.commit(first.token,'apply',allow);
    expect(applied.ok).toBeTrue();
    expect(await fs.readFile(config,'utf8')).toBe(patchMcp(toml,learn,'codex-cli')!);
    const dir = path.join(root,'mcp-private-backups');
    const [name] = await fs.readdir(dir);
    const file = path.join(dir,name!);
    expect(JSON.parse(await fs.readFile(file,'utf8')).previous).toBe(toml);
    if (process.platform !== 'win32') {
      expect((await fs.stat(dir)).mode & 0o777).toBe(0o700);
      expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
      expect((await fs.stat(config)).mode & 0o777).toBe(0o640);
    }
    const resumed=new McpController(root,codex);
    const review=await resumed.review(learn,'codex-desktop');
    expect(review.status).toBe('managed');
    expect((await resumed.commit(review.token,'undo',allow)).ok).toBeTrue();
    expect(await fs.readFile(config,'utf8')).toBe(toml);
    expect(await fs.readdir(dir)).toEqual([]);
  });
  test('a new Claude project file is explicit, then removed only on unchanged undo', async () => {
    await expect(controller.review(learn,'claude-code','./relative')).rejects.toThrow('Select an existing');
    const ready=await controller.review(learn,'claude-code',project);
    const target=path.join(project,'.mcp.json');
    expect(ready).toMatchObject({status:'ready', target,hasBackup:false});
    await controller.commit(ready.token,'apply',allow);
    expect(JSON.parse(await fs.readFile(target,'utf8')).mcpServers['hubx-microsoft-learn']).toEqual({type:'http',url:learn.url});
    const undo=await controller.review(learn,'claude-code',project);
    expect(undo).toMatchObject({status:'managed',hasBackup:false});
    await controller.commit(undo.token,'undo',allow);
    expect(await fs.stat(target).catch(()=>null)).toBeNull();
  });
  test('token is single-use, short-lived and scoped to latest review + operation', async () => {
    let time=1000;
    const c=new McpController(root,codex,()=>time);
    const first=await c.review(learn,'codex-cli');
    await c.review(cf,'codex-cli');
    await expect(c.commit(first.token,'apply',allow)).rejects.toThrow('invalid or expired');
    const second=await c.review(cf,'codex-cli');
    await expect(c.commit(second.token,'undo',allow)).rejects.toThrow('invalid or expired');
    const cancelled=await c.review(cf,'codex-cli');
    expect(await c.commit(cancelled.token,'apply',async()=>false)).toEqual({ok:false,cancelled:true});
    await expect(c.commit(cancelled.token,'apply',allow)).rejects.toThrow('invalid or expired');
    const last=await c.review(cf,'codex-cli');
    time+=5*60_000;
    await expect(c.commit(last.token,'apply',allow)).rejects.toThrow('expired');
    expect(await fs.stat(root).catch(()=>null)).toBeNull();
  });
  test('stale review blocks changes even when bytes change during native confirmation', async () => {
    await fs.writeFile(config,toml);
    const r=await controller.review(learn,'codex-cli');
    const latest=toml + '# unrelated update\r\n';
    await expect(controller.commit(r.token,'apply',async()=>{await fs.writeFile(config,latest);return true;})).rejects.toThrow('changed after review');
    expect(await fs.readFile(config,'utf8')).toBe(latest);
    expect(await fs.stat(root).catch(()=>null)).toBeNull();
  });
  test('user-owned collisions and edited files are never overwritten; undo rechecks bytes', async () => {
    await fs.writeFile(config,patchMcp(toml,learn,'codex-cli')!);
    const conflict=await controller.review(learn,'codex-cli');
    expect(conflict.status).toBe('conflict'); expect(conflict.token).toBeUndefined();
    const r=await controller.review(cf,'codex-cli');
    await controller.commit(r.token,'apply',allow);
    const u=await controller.review(cf,'codex-cli');
    const edited=(await fs.readFile(config,'utf8'))+'# edited\n';
    await expect(controller.commit(u.token,'undo',async()=>{await fs.writeFile(config,edited);return true;})).rejects.toThrow('changed after review');
    const changed=await controller.review(cf,'codex-cli');
    expect(changed.status).toBe('changed'); expect(changed.token).toBeUndefined();
    expect(await fs.readFile(config,'utf8')).toBe(edited);
  });
  test('multiple HubX changes can be reverted safely in reverse order', async () => {
    const one=await controller.review(learn,'codex-cli'); await controller.commit(one.token,'apply',allow);
    const two=await controller.review(cf,'codex-cli'); await controller.commit(two.token,'apply',allow);
    expect((await controller.review(learn,'codex-cli')).status).toBe('changed');
    await controller.commit((await controller.review(cf,'codex-cli')).token,'undo',allow);
    await controller.commit((await controller.review(learn,'codex-cli')).token,'undo',allow);
    expect(await fs.stat(config).catch(()=>null)).toBeNull();
  });
  test('oversized, invalid UTF-8 and hardlinked target files are rejected', async () => {
    await fs.writeFile(config,Buffer.alloc(maxConfig+1,0x20));
    await expect(controller.review(learn,'codex-cli')).rejects.toThrow('size limit');
    await fs.writeFile(config,Buffer.from([0xff]));
    await expect(controller.review(learn,'codex-cli')).rejects.toThrow('UTF-8');
    await fs.writeFile(config,toml);
    await fs.link(config,path.join(dir,'other-link'));
    await expect(controller.review(learn,'codex-cli')).rejects.toThrow('unlinked');
    expect(await fs.readFile(config,'utf8')).toBe(toml);
  });
  test.skipIf(process.platform==='win32')('symlinked target, ancestor and non-private backup paths are rejected', async () => {
    await fs.writeFile(path.join(dir,'other'),toml);
    await fs.symlink(path.join(dir,'other'),config);
    await expect(controller.review(learn,'codex-cli')).rejects.toThrow('unlinked');
    const alias=path.join(dir,'alias'); await fs.symlink(codex,alias);
    await expect(new McpController(root,alias).review(learn,'codex-cli')).rejects.toThrow('user-owned');
    await fs.unlink(config); await fs.writeFile(config,toml);
    const r=await controller.review(learn,'codex-cli');
    await fs.mkdir(root); await fs.mkdir(path.join(root,'mcp-private-backups'),{mode:0o755});
    await expect(controller.commit(r.token,'apply',allow)).rejects.toThrow('private');
    expect(await fs.readFile(config,'utf8')).toBe(toml);
  });
  test('operations serialize and reject a tampered backup without exposing its contents', async () => {
    let resolve!:()=>void;
    const hold=controller.exclusive(()=>new Promise<void>(ok=>{resolve=ok;}));
    await expect(controller.exclusive(async()=>null)).rejects.toThrow('already open');
    resolve(); await hold;
    const review=await controller.review(learn,'codex-cli'); await controller.commit(review.token,'apply',allow);
    const back=path.join(root,'mcp-private-backups'); const [name]=await fs.readdir(back);
    await fs.writeFile(path.join(back,name!),'{"private":"do not expose"}');
    await expect(controller.review(learn,'codex-cli')).rejects.toThrow('local backup record could not be verified');
  });
});
