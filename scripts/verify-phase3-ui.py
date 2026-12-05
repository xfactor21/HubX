"""Phase 3 verification: browser skills/REA UI + real native installs in an isolated Electron profile.

Native part expects an Electron test instance started with
  HUBX_TEST_DATA=<tmp>/data HUBX_TEST_HOME=<tmp>/home ... electron --remote-debugging-port=9242 --inspect=9243 dist-electron/main.js
and PHASE3_HOME / PHASE3_PROJECT pointing at the same disposable folders. The main-process inspector (9243) is used
only to answer the native folder/save dialogs; every install, ZIP export and REA step goes through the real IPC path
and the real network.
"""
import asyncio
import hashlib
import json
import os
import stat
import subprocess
import zipfile
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get('HUBX_VERIFY_OUT', str(ROOT / 'verification')))
OUT.mkdir(parents=True, exist_ok=True)
WEB = 'http://localhost:4200'
SNAPSHOT = json.loads(subprocess.check_output(['bun', '-e', "import {skills} from './hubx-core/skills'; console.log(JSON.stringify(skills))"], cwd=ROOT))
BY_NAME = {s['name']: s for s in SNAPSHOT}

MAIN_EVAL = r'''
const [port, expr] = process.argv.slice(-2);
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(list[0].webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id === 1) { console.log(JSON.stringify(m.result?.result?.value ?? null)); ws.close(); } });
ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }));
'''


def main_eval(expr):
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', MAIN_EVAL, '9243', expr], timeout=30))


async def ready(page):
    await page.locator('.tool-card, .skill-card').first.wait_for()
    if await page.get_by_role('button', name='Open dashboard', exact=True).count():
        await page.get_by_role('button', name='Open dashboard', exact=True).click()


async def no_overflow(page):
    return await page.evaluate('document.documentElement.scrollWidth <= innerWidth')


async def open_skill(page, name):
    await page.get_by_role('searchbox', name='Search skills').fill(name)
    card = page.locator('.skill-card').filter(has=page.locator('h3', has_text=BY_NAME[name]['title'])).first
    await card.get_by_role('button', name='Review & install', exact=True).click()
    await page.get_by_role('dialog').wait_for()
    return page.get_by_role('dialog')


async def verify_browser(browser):
    page = await browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.goto(WEB)
    await ready(page)
    assert await page.locator('.tool-card').count() == 53
    assert await page.locator('.rea-panel').is_visible()
    assert 'rea-agents@6.7.0' in await page.locator('.rea-panel').inner_text()
    await page.screenshot(path=str(OUT / 'phase3-browser-home.png'))
    await page.get_by_role('tab', name='Skills').click()
    assert await page.get_by_role('tab', name='Skills').get_attribute('aria-selected') == 'true'
    assert await page.locator('.skill-card').count() == 30
    assert await page.locator('.host-matrix li').count() == 4
    await page.get_by_role('button', name='Codex CLI', exact=True).first.click()
    codex_cards = await page.locator('.skill-card').count()
    await page.get_by_role('button', name='Claude Desktop', exact=True).first.click()
    desktop_cards = await page.locator('.skill-card').count()
    await page.get_by_role('button', name='All hosts', exact=True).click()
    await page.screenshot(path=str(OUT / 'phase3-browser-skills.png'), full_page=False)
    dlg = await open_skill(page, 'frontend-design')
    assert 'Desktop app required' in await dlg.inner_text()
    assert not await dlg.get_by_role('button', name='Preview destination', exact=True).is_enabled()
    assert await dlg.locator('.host-table tbody tr').count() == 4
    await page.keyboard.press('Escape')
    dlg = await open_skill(page, 'writing-plans')
    host_buttons = await dlg.locator('fieldset[aria-label="Host"] button').all_text_contents()
    assert host_buttons == ['Codex CLI + Codex desktop'], host_buttons
    assert await dlg.get_by_role('button', name='Export verified ZIP…').count() == 0
    await page.keyboard.press('Escape')
    await page.get_by_role('searchbox', name='Search skills').fill('')
    await page.locator('.skill-card.featured').get_by_role('button', name='Setup walkthrough').click()
    rea = page.get_by_role('dialog')
    await rea.wait_for()
    assert 'Desktop app required' in await rea.inner_text()
    assert not await rea.get_by_role('button', name='Check prerequisites').is_enabled()
    await rea.get_by_role('button', name='Claude Desktop', exact=True).click()
    assert '--skill=false' in await rea.locator('.caveat-line').inner_text()
    await page.screenshot(path=str(OUT / 'phase3-browser-rea-dialog.png'))
    await page.keyboard.press('Escape')
    await page.set_viewport_size({'width': 390, 'height': 844})
    assert await no_overflow(page)
    await page.screenshot(path=str(OUT / 'phase3-browser-mobile-skills.png'))
    await page.get_by_role('tab', name='Tools').click()
    assert await page.locator('.tool-card').count() == 53
    assert await no_overflow(page)
    await page.locator('.rea-panel').screenshot(path=str(OUT / 'phase3-browser-mobile-rea.png'))
    assert not errors, errors
    await page.close()
    return {'toolCards': 53, 'skillCards': 30, 'hosts': 4, 'codexCliFilter': codex_cards, 'claudeDesktopFilter': desktop_cards,
            'browserWritesDisabled': True, 'codexOnlySkillTargets': host_buttons, 'mobile390NoOverflow': True, 'rendererErrors': errors}


def tree_ok(folder: Path, entry):
    files = {p.relative_to(folder).as_posix(): p for p in folder.rglob('*') if p.is_file()}
    want = {f['path']: f for f in entry['files']}
    assert set(files) == set(want), (folder, set(files) ^ set(want))
    for rel, p in files.items():
        data = p.read_bytes()
        assert hashlib.sha256(data).hexdigest() == want[rel]['sha256'] and len(data) == want[rel]['bytes'], rel
        assert not (p.stat().st_mode & (stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)), f'{rel} is executable'
    return len(files)


async def install_via_ui(page, name, target_label, scope_label):
    dlg = await open_skill(page, name)
    await dlg.get_by_role('button', name=target_label, exact=True).click()
    await dlg.get_by_role('button', name=scope_label, exact=True).click()
    if scope_label == 'Project folder':
        if await dlg.locator('.project-row code', has_text='No project selected').count():
            await dlg.get_by_role('button', name='Choose folder…').click()
            await dlg.locator('.project-row code', has_text=os.environ['PHASE3_PROJECT']).wait_for()
    await dlg.get_by_role('button', name='Preview destination', exact=True).click()
    card = dlg.locator('.plan-card')
    await card.wait_for()
    text = await card.inner_text()
    assert 'Ready: one new folder' in text, text
    btn = dlg.get_by_role('button', name='Download verified files & install')
    assert not await btn.is_enabled()
    await dlg.get_by_role('checkbox', name='I reviewed the source and license').check()
    await btn.click()
    try:
        await dlg.locator('.plan-card', has_text='Already present (identical)').wait_for(timeout=120000)
    except Exception:
        raise AssertionError(f'install did not complete for {name}: toasts={await page.evaluate("window.__toasts")}')
    dest = await dlg.locator('.plan-card code').first.inner_text()
    await page.keyboard.press('Escape')
    return dest


async def verify_native(playwright):
    home = Path(os.environ['PHASE3_HOME']); project = Path(os.environ['PHASE3_PROJECT']); saves = home / 'Downloads'
    saves.mkdir(exist_ok=True)
    seeded = {p: hashlib.sha256((home / p).read_bytes()).hexdigest() for p in ['.claude/settings.json']}
    codex_before = (home / '.codex/config.toml').read_text()
    hook = main_eval("""(() => { const { dialog } = require('electron'); const path = require('path');
      globalThis.__p3 = { open: 0, save: 0 };
      dialog.showOpenDialog = async () => { globalThis.__p3.open++; return { canceled: false, filePaths: [%s] }; };
      dialog.showSaveDialog = async (_w, o) => { globalThis.__p3.save++; return { canceled: false, filePath: path.join(%s, path.basename(o.defaultPath)) }; };
      return 'hooked'; })()""" % (json.dumps(str(project)), json.dumps(str(saves))))
    assert hook == 'hooked'
    electron = await playwright.chromium.connect_over_cdp('http://localhost:9242')
    page = electron.contexts[0].pages[0]
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.set_viewport_size({'width': 1440, 'height': 920})
    await page.reload()
    await ready(page)
    await page.evaluate("window.__toasts=[]; new MutationObserver(()=>{const t=document.querySelector('.toast'); if(t && window.__toasts.at(-1)!==t.textContent) window.__toasts.push(t.textContent)}).observe(document.body,{subtree:true,childList:true,characterData:true})")
    ctx = await page.evaluate('window.hubx.skillContext()')
    assert ctx['home'] == str(home), ctx
    # IPC guards: invalid request and an unconsented REA preview are rejected.
    bad = await page.evaluate("window.hubx.planSkill({id:'nope',target:'codex',scope:'user'}).then(r=>r,e=>({ok:false,message:String(e)}))")
    assert bad['ok'] is False
    unconsented = await page.evaluate("window.hubx.reaPreview('codex', false).then(r=>r,e=>({ok:false,message:String(e)}))")
    assert unconsented['ok'] is False
    await page.get_by_role('tab', name='Skills').click()

    results = {'installs': []}
    fd = BY_NAME['frontend-design']
    for target, scope, expected in [
        ('Claude Code', 'Personal (this OS user)', home / '.claude/skills/frontend-design'),
        ('Codex CLI + Codex desktop', 'Personal (this OS user)', home / '.agents/skills/frontend-design'),
        ('Claude Code', 'Project folder', project / '.claude/skills/frontend-design'),
        ('Codex CLI + Codex desktop', 'Project folder', project / '.agents/skills/frontend-design'),
    ]:
        dest = await install_via_ui(page, 'frontend-design', target, scope)
        assert Path(dest) == expected, (dest, expected)
        results['installs'].append({'target': target, 'scope': scope, 'destination': dest.replace(str(home), '~').replace(str(project), '<project>'), 'verifiedFiles': tree_ok(expected, fd)})
    codex_only = await install_via_ui(page, 'writing-plans', 'Codex CLI + Codex desktop', 'Personal (this OS user)')
    results['codexOnlySkill'] = {'destination': codex_only.replace(str(home), '~'), 'verifiedFiles': tree_ok(Path(codex_only), BY_NAME['writing-plans'])}
    await page.screenshot(path=str(OUT / 'phase3-native-skills.png'))

    # Conflict: an unrelated folder with the same name is never overwritten.
    other = home / '.claude/skills/brand-guidelines'
    other.mkdir(parents=True); (other / 'SKILL.md').write_text('user-owned, different\n')
    dlg = await open_skill(page, 'brand-guidelines')
    await dlg.get_by_role('button', name='Preview destination', exact=True).click()
    await dlg.locator('.plan-card', has_text='Conflict: different folder exists').wait_for()
    assert await dlg.get_by_role('button', name='Download verified files & install').count() == 0
    await dlg.screenshot(path=str(OUT / 'phase3-native-conflict.png'))
    await page.keyboard.press('Escape')
    assert (other / 'SKILL.md').read_text() == 'user-owned, different\n'

    # ZIP export for Claude Desktop.
    dlg = await open_skill(page, 'frontend-design')
    await dlg.get_by_role('button', name='Export verified ZIP…').click()
    await page.locator('.toast').filter(has_text='frontend-design.zip').first.wait_for(timeout=60000)
    with zipfile.ZipFile(saves / 'frontend-design.zip') as z:
        names = sorted(z.namelist())
        assert all(n.startswith('frontend-design/') for n in names) and 'frontend-design/SKILL.md' in names, names
        for f in fd['files']:
            assert hashlib.sha256(z.read('frontend-design/' + f['path'])).hexdigest() == f['sha256']
    results['zip'] = {'file': 'frontend-design.zip', 'entries': names}

    # Remove the HubX-managed Claude Code personal install (renderer confirm accepted).
    page.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
    await dlg.locator('.managed-item', has_text=str(home / '.claude/skills/frontend-design')).get_by_role('button', name='Remove').click()
    for _ in range(50):
        if not (home / '.claude/skills/frontend-design').exists():
            break
        await asyncio.sleep(0.1)
    assert not (home / '.claude/skills/frontend-design').exists()
    assert (project / '.claude/skills/frontend-design/SKILL.md').exists()
    results['removedManagedFolder'] = True
    await page.keyboard.press('Escape')

    # REA: prerequisites → Codex preview (real npm integrity + dry run) → apply → doctor.
    await page.get_by_role('searchbox', name='Search skills').fill('')
    await page.locator('.skill-card.featured').get_by_role('button', name='Setup walkthrough').click()
    rea = page.get_by_role('dialog')
    await rea.get_by_role('button', name='Check prerequisites').click()
    await rea.locator('.rea-checks').wait_for(timeout=60000)
    prereqs = await rea.locator('.rea-checks').inner_text()
    assert 'compatible' in prereqs, prereqs
    await rea.get_by_role('checkbox', name='Allow npm registry check and REA dry run').check()
    await rea.locator('li', has_text='3 · Consent and preview').locator('button').click()
    await rea.locator('.rea-plan').wait_for(timeout=300000)
    plan_text = await rea.locator('.rea-plan').inner_text()
    assert 'Registry integrity matched' in plan_text and 'Register MCP' in plan_text, plan_text
    await rea.screenshot(path=str(OUT / 'phase3-native-rea-preview.png'))
    assert (home / '.codex/config.toml').read_text() == codex_before, 'dry run changed config'
    await rea.get_by_role('checkbox', name='I reviewed these changes').check()
    await rea.get_by_role('button', name='Apply reviewed setup').click()
    await rea.locator('.rea-verify').wait_for(timeout=300000)
    verify = await rea.locator('.rea-verify').inner_text()
    assert 'Configuration aligned' in verify and 'not verified' in verify and 'binary_session' in verify, verify
    await rea.screenshot(path=str(OUT / 'phase3-native-rea-verify.png'))
    config = (home / '.codex/config.toml').read_text()
    assert 'model = "gpt-5-codex"' in config and '[mcp_servers.unrelated]' in config and 'keep-me' in config, config
    assert 'rea-agents@6.7.0' in config and '[mcp_servers.rea]' in config, config
    state = await page.evaluate('window.hubx.getState()')
    record = state['reaSetups']['codex']
    backups = [Path(b) for b in record['backups']]
    assert backups and all(b.exists() for b in backups)
    assert any(b.read_text() == codex_before for b in backups if b.is_file()), 'pre-apply config backup missing'
    assert all((b.stat().st_mode & 0o077) == 0 for b in backups if b.is_file())
    skill_dir = home / '.agents/skills/reverse-engineer-anything'
    assert (skill_dir / 'SKILL.md').exists()
    # Doctor rerun from the UI (consent already given).
    await rea.get_by_role('button', name='Run REA doctor').click()
    await rea.locator('.verify-tier.ok').wait_for(timeout=300000)
    # REA ZIP from the integrity-checked npm tarball.
    await rea.get_by_role('button', name='Export verified ZIP…').click()
    for _ in range(600):
        if (saves / 'reverse-engineer-anything.zip').exists():
            break
        await asyncio.sleep(0.2)
    with zipfile.ZipFile(saves / 'reverse-engineer-anything.zip') as z:
        rea_names = z.namelist()
    rea_entry = BY_NAME['reverse-engineer-anything']
    assert 'reverse-engineer-anything/SKILL.md' in rea_names and len(rea_names) == len(rea_entry['npmFiles'])
    await page.keyboard.press('Escape')
    assert hashlib.sha256((home / '.claude/settings.json').read_bytes()).hexdigest() == seeded['.claude/settings.json']
    dialogs = main_eval('globalThis.__p3')
    await page.set_viewport_size({'width': 1440, 'height': 920})
    await page.get_by_role('tab', name='Tools').click()
    await page.screenshot(path=str(OUT / 'phase3-native-home.png'))
    assert not errors, errors
    results.update({'native': True, 'platform': 'linux', 'isolatedHome': True, 'invalidRequestRejected': True,
                    'unconsentedReaPreviewRejected': True, 'conflictNotOverwritten': True,
                    'rea': {'client': 'codex', 'dryRunLeftConfigUnchanged': True, 'unrelatedCodexConfigPreserved': True,
                            'reaRegistered': True, 'hubxBackups': len(backups), 'backupsOwnerOnly': True,
                            'skillFolder': '~/.agents/skills/reverse-engineer-anything', 'doctorConfigurationAligned': True,
                            'liveToolsInHost': 'not verified (requires host restart + binary_session)', 'zipEntries': len(rea_names)},
                    'unrelatedClaudeSettingsPreserved': True, 'nativeDialogsAnswered': dialogs, 'toasts': [t.replace(str(home), '~').replace(str(project), '<project>') for t in await page.evaluate('window.__toasts')], 'rendererErrors': errors})
    await electron.close()
    return results


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        out = {'browser': await verify_browser(browser)}
        await browser.close()
        print(json.dumps(out['browser'], indent=2))
        (OUT / 'phase3-browser-ui.json').write_text(json.dumps(out['browser'], indent=2) + '\n')
        if os.environ.get('PHASE3_HOME'):
            native = await verify_native(playwright)
            (OUT / 'phase3-native-ui.json').write_text(json.dumps(native, indent=2) + '\n')
            print(json.dumps(native, indent=2))


if __name__ == '__main__':
    asyncio.run(main())
