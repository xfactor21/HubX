"""Generate pinned metadata only; never copy vendor payload into HubX or execute skill scripts.
Requires local checkouts under ignored research/phase3. Review before refreshing pins.
"""
import hashlib
import json
import subprocess
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parent.parent
BASE = ROOT / 'research/phase3'
ROWS = [
 ('anthropic','frontend-design','Frontend design','Design','HTML/CSS and a project runtime; generated UI still needs testing.'),
 ('anthropic','algorithmic-art','Algorithmic art','Creative','Browser and p5.js workflow; review generated code before running.'),
 ('anthropic','brand-guidelines','Brand guidelines','Design','Anthropic-specific brand rules; adapt only with permission.'),
 ('anthropic','internal-comms','Internal communications','Writing','Approved internal source material; do not expose private business information.'),
 ('anthropic','mcp-builder','MCP builder','Development','Python or Node, MCP SDK and host-specific authentication/permissions.'),
 ('anthropic','skill-creator','Skill creator','Development','Python/agent evaluation runtime; no evaluation commands run during install.'),
 ('anthropic','slack-gif-creator','Slack GIF creator','Creative','Python, Pillow and GIF validation dependencies; Slack upload is separate.'),
 ('anthropic','theme-factory','Theme factory','Design','A compatible document/artifact tool; template preview is included.'),
 ('anthropic','web-artifacts-builder','Web artifacts builder','Development','Node/Bun project tools; downloaded build scripts are not run by HubX.'),
 ('anthropic','webapp-testing','Web app testing','Testing','Python/Playwright and an installed browser; target authorization required.'),
 ('anthropic','claude-api','Claude API','Development','Anthropic SDK/account/API credentials; keep secrets out of skill files.'),
 ('anthropic','pdf','PDF workflow','Documents','Python PDF libraries; optional Poppler/OCR tools. Source-available license, not open source.'),
 ('superpowers','brainstorming','Brainstorming','Planning','A development workspace and user-approved problem statement; companion workflow references may require the full plugin.'),
 ('superpowers','writing-plans','Writing plans','Planning','Project context and approved requirements; companion workflow skills are separate.'),
 ('superpowers','systematic-debugging','Systematic debugging','Testing','Reproducible failing case and the project test/runtime tools.'),
 ('superpowers','test-driven-development','Test-driven development','Testing','A supported project test runner; review edits before committing.'),
 ('superpowers','verification-before-completion','Verify before completion','Testing','Actual build/test commands and evidence; never substitute an installation check for execution.'),
 ('superpowers','requesting-code-review','Request code review','Development','Git workspace; subagent/reviewer facilities may require the full plugin/host.'),
 ('superpowers','receiving-code-review','Receive code review','Development','Review feedback and project tests; no automatic merge.'),
 ('build-web-apps','react-best-practices','React best practices','Development','React/Next.js project; apply only rules relevant to the actual framework.'),
 ('build-web-apps','shadcn-best-practices','shadcn best practices','Design','shadcn/ui project; some workflows need companion plugin/tool capabilities.'),
 ('build-web-apps','supabase-best-practices','Supabase best practices','Development','Postgres/Supabase project; account/MCP connectivity and migrations require separate approval.'),
 ('build-web-data-visualization','data-visualization','Data visualization','Data','JavaScript visualization stack and authorized data; companion references may be needed.'),
 ('build-web-data-visualization','testing-data-visualizations','Test visualizations','Testing','Project browser/test tools and representative datasets.'),
 ('build-web-data-visualization','accessibility-and-inclusive-visualization','Accessible visualization','Design','Accessible chart runtime and assistive-technology testing.'),
 ('build-web-data-visualization','statistical-and-uncertainty-visualization','Uncertainty visualization','Data','Statistical assumptions and authorized data; chart code still needs verification.'),
 ('expo','building-native-ui','Build native UI','Mobile','Expo/React Native project; device/simulator and platform SDKs are separate.'),
 ('expo','native-data-fetching','Native data fetching','Mobile','Expo/React Native networking stack; account keys and target services are separate.'),
 ('expo','upgrading-expo','Upgrade Expo','Mobile','Existing Expo workspace, version compatibility and backups; install does not upgrade a project.'),
]

def git(folder, *args):
 return subprocess.check_output(['git','-C',str(folder),*args]).decode().strip()

rows=[]
for group,name,title,category,needs in ROWS:
 repo='anthropics/skills' if group=='anthropic' else 'openai/plugins'
 checkout=BASE/('anthropic' if group=='anthropic' else 'plugins')
 prefix=f'skills/{name}' if group=='anthropic' else f'plugins/{group}/skills/{name}'
 pin=git(checkout,'rev-parse','HEAD')
 content=(checkout/prefix/'SKILL.md').read_text()
 fm=yaml.safe_load(content.split('---',2)[1])
 records=git(checkout,'ls-tree','-r',pin,'--',prefix).splitlines()
 files=[]
 for r in records:
  mode,typ,obj,file=r.replace('\t',' ').split(' ',3)
  if typ!='blob' or mode not in ['100644','100755']: raise ValueError('Non-regular vendor file: '+file)
  data=(checkout/file).read_bytes()
  files.append({'path':file[len(prefix)+1:],'sourcePath':file,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
 licensePath=prefix+'/LICENSE.txt'
 if group=='anthropic':
  licenseName='Anthropic source-available' if name=='pdf' else 'Apache-2.0'
  assert (checkout/licensePath).is_file()
 else:
  parent=checkout/f'plugins/{group}'
  plugin=json.loads((parent/'.codex-plugin/plugin.json').read_text())
  licenseName=plugin['license']
  licensePath=f'plugins/{group}/LICENSE'
  if (checkout/licensePath).is_file():
   data=(checkout/licensePath).read_bytes()
   files.append({'path':'LICENSE.txt','sourcePath':licensePath,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
  else:
   # Preserve explicit plugin manifest license/provenance when no separate license text exists.
   licensePath=f'plugins/{group}/.codex-plugin/plugin.json'
   data=(checkout/licensePath).read_bytes()
   files.append({'path':'HUBX-SOURCE-PLUGIN.json','sourcePath':licensePath,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
 hosts=['claude-code','codex-cli','codex-desktop','claude-desktop'] if group=='anthropic' else ['codex-cli','codex-desktop']
 rows.append({'id':('anthropic-' if group=='anthropic' else 'codex-')+name,'name':fm['name'],'title':title,'category':category,
  'description':fm['description'],'repo':repo,'commit':pin,'sourcePath':prefix,'checkedAt':'2026-10-24',
  'sourceUpdatedAt':git(checkout,'log','-1','--format=%cI','--',prefix),'license':licenseName,
  'licenseUrl':f'https://github.com/{repo}/blob/{pin}/{licensePath}','sourceUrl':f'https://github.com/{repo}/tree/{pin}/{prefix}',
  'hosts':hosts,'requirements':needs,'files':files,'bytes':sum(f['bytes'] for f in files),
  'caveat':('Folder format supported; runtime/tool dependencies still require a host smoke test. Claude Desktop uses account ZIP import, not local folders.' if group=='anthropic' else 'Codex plugin-derived instructions: standalone discovery is supported, but companion tools, plugin assets and other skills are not installed. Use the full official plugin for those workflows. Other hosts remain manual/unverified.'),
  'delivery':'files'})
v=json.loads((BASE/'rea-npm.json').read_text())
import base64, tarfile, io
tgz=(BASE/f"rea-{v['version']}.tgz").read_bytes()
algo,want=v['dist']['integrity'].split('-',1)
assert algo=='sha512' and base64.b64encode(hashlib.sha512(tgz).digest()).decode()==want, 'npm tarball integrity mismatch'
npmFiles=[]
with tarfile.open(fileobj=io.BytesIO(tgz),mode='r:gz') as t:
 for m in t.getmembers():
  pre='package/skills/reverse-engineer-anything/'
  if m.name.startswith(pre) or m.name=='package/LICENSE':
   assert m.isfile(), m.name
   data=t.extractfile(m).read()
   npmFiles.append({'path':'LICENSE' if m.name=='package/LICENSE' else m.name[len(pre):],'sourcePath':m.name,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
npmFiles.sort(key=lambda f:f['path'])
assert any(f['path']=='SKILL.md' for f in npmFiles)
rows.append({'id':'rea','name':'reverse-engineer-anything','title':'Reverse Engineer Anything','category':'Analysis',
 'description':'REA workflow instructions plus an MCP server for authorized artifact analysis. Skill-only copying does not connect tools.',
 'repo':'morluto/rea','commit':git(BASE/'rea','rev-parse','HEAD'),'sourcePath':'skills/reverse-engineer-anything',
 'checkedAt':'2026-10-24','sourceUpdatedAt':git(BASE/'rea','log','-1','--format=%cI'),'license':'MIT',
 'licenseUrl':'https://github.com/morluto/rea/blob/'+git(BASE/'rea','rev-parse','HEAD')+'/LICENSE','sourceUrl':'https://github.com/morluto/rea',
 'hosts':['claude-code','codex-cli','codex-desktop','claude-desktop'],
 'requirements':'Node '+v['engines']['node']+'; npm/npx. Native decompilation needs a supported provider. Static JavaScript analysis needs no Ghidra/Hopper. Linux child ownership needs procps-compatible ps.',
 'files':[],'bytes':0,'delivery':'rea-setup','version':v['version'],'integrity':v['dist']['integrity'],'tarball':v['dist']['tarball'],'tarballBytes':len(tgz),'npmFiles':npmFiles,
 'caveat':'Use the matching npm 6.7.0 bundled workflow (version 42), not newer repository-main instructions (version 46). Upstream setup previews selected MCP config and skill destinations, backs up existing config and requires approval. Live host tool discovery is a separate verification. For Claude Desktop, upstream 6.7.0 places the skill in ~/.agents/skills (a Codex location), so HubX registers only the MCP (--skill=false) and exports a verified account-import ZIP.'})
assert len(rows)==30
(ROOT/'hubx-core/skills-snapshot.ts').write_text('// Generated by scripts/review-skills.py from pinned local checkouts. Metadata only; no vendor skill content is bundled.\nimport type { SkillEntry } from \'./skill-types\';\nexport const skillSnapshot: SkillEntry[] = '+json.dumps(rows,indent=1)+';\n')
print(json.dumps({'skills':len(rows),'vendorBytesNotBundled':sum(s['bytes'] for s in rows),'files':sum(len(s['files']) for s in rows)},indent=2))