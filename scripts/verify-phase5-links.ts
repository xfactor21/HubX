// Availability and selector metadata only. No vendor binaries, host auth, or MCP calls.
import fs from 'node:fs/promises';
import { tools } from '../hubx-core/catalog';
import { snapshots } from '../hubx-core/snapshots';
import { mcpLinks } from '../hubx-core/mcp';
import { allSkillLinks, hostInfo } from '../hubx-core/skills';
import { selectAsset, sources, VERSION, type Release } from '../hubx-core/releases';

const output = process.argv[2];
if (!output) throw new Error('Pass a new JSON output path for the audit.');
const groups = {
  tools: [...tools.flatMap(t=>[t.sourceUrl,t.setupUrl,...t.downloads.map(d=>d.url)]),...sources.map(s=>`https://github.com/${s.repo}/releases`)],
  provenance: Object.values(snapshots).map(s=>`https://github.com/${s.repo}/commit/${s.commit}`),
  skills: [...allSkillLinks(),...Object.values(hostInfo).map(h=>h.docs)],
  mcpDocs: mcpLinks(),
};
const urls = [...new Set(Object.values(groups).flat())].sort();
const headers = {'User-Agent':`HubX/${VERSION}`};
async function check(url:string) {
  let method = 'HEAD';
  try {
    let r=await fetch(url,{method,headers,signal:AbortSignal.timeout(18_000)});
    if ([400,403,405,501].includes(r.status)) {
      method = 'GET (range request)';
      r=await fetch(url,{headers:{...headers,Range:'bytes=0-0'},signal:AbortSignal.timeout(18_000)});
      await r.body?.cancel();
    }
    return {url,method,status:r.status,finalUrl:r.url.split('?')[0]};
  } catch (e) {return {url,method,status:0,error:(e as Error).message};}
}
const links:Awaited<ReturnType<typeof check>>[]=[];
for (let i=0;i<urls.length;i+=12) links.push(...await Promise.all(urls.slice(i,i+12).map(check)));
const releaseCache=new Map<string, Promise<Release[]>>();
function getReleases(repo:string) {
  if (!releaseCache.has(repo)) releaseCache.set(repo,(async()=>{
    const r=await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`,{headers:{...headers,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30_000)});
    if (!r.ok) throw new Error(`Official GitHub API HTTP ${r.status}`);
    const data=await r.json();
    if (!Array.isArray(data)) throw new Error('Invalid releases response');
    return data;
  })());
  return releaseCache.get(repo)!;
}
const releases=await Promise.all(sources.map(async source=>{
  try {
    const {release,asset}=selectAsset(source,await getReleases(source.repo));
    return {id:source.id,tag:release.tag_name,name:asset.name,bytes:asset.size,url:asset.browser_download_url,publisherDigest:asset.digest??null};
  } catch (e) {return {id:source.id,error:(e as Error).message};}
}));
const resolved=(status:number)=>status>=200&&status<400;
const summary={uniqueLinks:urls.length,resolvedLinks:links.filter(r=>resolved(r.status)).length,selectors:sources.length,selected:releases.filter(r=>!r.error).length,groups:Object.fromEntries(Object.entries(groups).map(([group,values])=>[group,{total:new Set(values).size,resolved:links.filter(r=>values.includes(r.url)&&resolved(r.status)).length}]))};
await fs.writeFile(output,JSON.stringify({checkedAt:new Date().toISOString(),summary,links,releases},null,2)+'\n',{flag:'wx'});
console.log(summary);
if (summary.resolvedLinks!==urls.length || summary.selected!==sources.length) process.exitCode=1;
