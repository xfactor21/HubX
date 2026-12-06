"""Browser verification and Linux Electron IPC against a disposable test profile.

Set PHASE4_TEST_ROOT to the Electron instance's fixture root with data/,
home/.codex/, project/. Start that instance with CDP 9242, inspector 9243,
HUBX_TEST_DATA=<root>/data and HUBX_TEST_HOME=<root>/home.
"""
import asyncio
import json
import os
import runpy
import stat
import subprocess
from pathlib import Path

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get('HUBX_VERIFY_OUT', str(ROOT / 'verification')))
OUT.mkdir(parents=True, exist_ok=True)
P3 = runpy.run_path(str(ROOT / 'scripts/verify-phase3-ui.py'))
CAT = json.loads(subprocess.check_output(['bun', '-e',
    "import {mcpCatalog} from './hubx-core/mcp'; console.log(JSON.stringify(mcpCatalog))"], cwd=ROOT))
FIXTURE = 'HUBX_SYNTHETIC_PRIVATE_SETTING'


async def open_mcp(page):
    await P3['ready'](page)
    await page.get_by_role('tab', name='MCP').click()
    await expect(page.locator('.mcp-row')).to_have_count(30)


async def details(page, server):
    await page.locator(f'[data-server="{server}"] button').click()
    dlg = page.get_by_role('dialog')
    await expect(dlg).to_be_visible()
    return dlg


async def browser_check(pw):
    browser = await pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    try:
        page = await browser.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        await page.goto('http://localhost:4200')
        await P3['ready'](page)
        await expect(page.locator('.tool-card')).to_have_count(53)
        assert 'planet.x' in (await page.locator('body').inner_text()).lower()
        await page.get_by_role('tab', name='Skills').click()
        await expect(page.locator('.skill-card')).to_have_count(30)
        await open_mcp(page)
        await expect(page.locator('.hero-stats').get_by_text('Build 1', exact=True)).to_be_visible()
        await page.locator('.mcp-head').evaluate("el => el.scrollIntoView({block: 'start', behavior: 'instant'})")
        await page.screenshot(path=str(OUT / 'phase4-browser-mcp.png'))
        counts = {}
        transport = page.get_by_label('Transport', exact=True)
        for key, count in [('hosted', 18), ('local', 2), ('stdio', 10)]:
            await transport.select_option(key)
            await expect(page.locator('.mcp-row')).to_have_count(count)
            counts[key] = count
        await transport.select_option('')
        hosts = {}
        host = page.get_by_label('Host', exact=True)
        for key in ['codex-cli', 'codex-desktop', 'claude-code', 'claude-desktop']:
            await host.select_option(key)
            hosts[key] = sum(key in entry['hosts'] for entry in CAT)
            await expect(page.locator('.mcp-row')).to_have_count(hosts[key])
        await host.select_option('')
        search = page.get_by_role('searchbox', name='Search servers')
        await search.fill('Microsoft Learn')
        await expect(page.locator('.mcp-row')).to_have_count(1)
        await search.fill('missing-name-for-verification')
        await expect(page.get_by_text('No servers match these filters.')).to_be_visible()
        await search.fill('')
        for entry in CAT:
            dlg = await details(page, entry['id'])
            for label in ['Distribution', 'Runtime', 'Account & credentials', 'License', 'Permissions']:
                await expect(dlg.locator('dt', has_text=label)).to_have_count(1)
            await expect(dlg.get_by_role('button', name='Official server guide')).to_be_visible()
            await expect(dlg.get_by_role('button', name='Official host guide')).to_be_visible()
            await expect(dlg.get_by_text('Not verified · check tools and permissions in the host')).to_be_visible()
            await expect(dlg.get_by_text('Browser preview: guides only.', exact=False)).to_be_visible()
            await expect(dlg.get_by_role('button', name='Review configuration')).to_have_count(0)
            await expect(dlg.get_by_role('button', name='Choose project & review')).to_have_count(0)
            await page.keyboard.press('Escape')
        dlg = await details(page, 'rea')
        await dlg.get_by_role('button', name='Open existing REA setup').click()
        await expect(page.get_by_role('dialog').get_by_text('rea-agents@6.7.0', exact=False).first).to_be_visible()
        await page.keyboard.press('Escape')
        dlg = await details(page, 'voicebox')
        await dlg.get_by_role('button', name='Open existing Voicebox guide').click()
        await expect(page.get_by_role('dialog').get_by_text('fork has no published installers', exact=False).first).to_be_visible()
        await page.keyboard.press('Escape')
        await page.set_viewport_size({'width':390,'height':844})
        await page.locator('.mcp-head').scroll_into_view_if_needed()
        assert await P3['no_overflow'](page)
        await page.screenshot(path=str(OUT / 'phase4-browser-mobile.png'))
        await details(page, 'microsoft-learn')
        assert await P3['no_overflow'](page)
        assert not errors, errors
        return dict(toolCards=53, skillCards=30, mcpDetailsChecked=30, transportCounts=counts,
                    hostFilterCounts=hosts, browserGuideOnly=True, reusedRoutes=['rea','voicebox'],
                    mobile390NoOverflow=True, rendererErrors=errors)
    finally:
        await browser.close()


async def native_check(pw, root):
    codex = root / 'home/.codex/config.toml'
    claude = root / 'project/.mcp.json'
    candidates = [(codex, f'# unrelated comment\nprofile = "{FIXTURE}"\n[mcp_servers.keep]\nurl = "https://example.invalid/mcp"\n'.encode()),
                  (claude, json.dumps({'unrelated': FIXTURE, 'mcpServers': {'keep': {'command': 'test-fixture'}}}, indent=2).encode()+b'\n')]
    for file, before in candidates:
        file.write_bytes(before)
        file.chmod(0o600)
    eval_main = P3['main_eval']
    assert eval_main('''(() => { const {dialog} = require('electron');
      globalThis.__p4 = {response: 0, confirmations: 0, folders: 0};
      dialog.showOpenDialog = async () => { __p4.folders++; return {canceled:false,filePaths:[%s]}; };
      dialog.showMessageBox = async (_window, opts) => { if (opts.defaultId !== 0 || opts.cancelId !== 0) throw Error('confirmation must default to Cancel'); __p4.confirmations++; return {response:__p4.response}; };
      return true; })()''' % json.dumps(str(root / 'project')))
    electron = await pw.chromium.connect_over_cdp('http://localhost:9242')
    page = electron.contexts[0].pages[0]
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.reload()
    await open_mcp(page)
    assert await page.evaluate('window.electronAPI.platform') == 'linux'
    for args in [['not-real', 'codex-cli'], ['microsoft-learn', 'claude-desktop'], ['filesystem','codex-cli']]:
        assert not (await page.evaluate('args => window.hubx.mcpReview(...args)', args))['ok']
    private = root / 'data/mcp-private-backups'
    for host, server, (file, before), endpoint in zip(
        ['codex-cli','claude-code'], ['microsoft-learn','cloudflare-docs'], candidates,
        ['https://learn.microsoft.com/api/mcp','https://docs.mcp.cloudflare.com/mcp']):
        # Read-path checks use actual IPC, and must never return existing settings.
        result = await page.evaluate('args => window.hubx.mcpReview(...args)', [server,host])
        assert result['ok'] and FIXTURE not in json.dumps(result)
        assert not (await page.evaluate('t => window.hubx.mcpApply(t,false)', result['review']['token']))['ok']
        dlg = await details(page, server)
        await dlg.get_by_label('Setup host').select_option(host)
        review = dlg.get_by_role('button', name='Choose project & review' if host == 'claude-code' else 'Review configuration')
        apply = dlg.get_by_role('button', name='Apply reviewed configuration')
        consent = dlg.get_by_role('checkbox', name='I reviewed this target and change')
        await review.click()
        await expect(apply).to_be_disabled()
        await expect(dlg.locator('.mcp-review pre')).to_contain_text(endpoint)
        assert FIXTURE not in await dlg.inner_text()
        assert file.read_bytes() == before
        if host == 'codex-cli':
            await dlg.locator('.mcp-review').scroll_into_view_if_needed()
            await page.screenshot(path=str(OUT / 'phase4-native-codex-review.png'))
            await consent.check()
            await apply.click()
            await expect(dlg.locator('output')).to_contain_text('No changes made')
            assert file.read_bytes() == before and not list(private.glob("*.json"))
            await review.click()
        assert eval_main('__p4.response = 1') == 1
        await consent.check()
        await apply.click()
        await expect(dlg.locator('output')).to_contain_text('HubX did not connect')
        written = file.read_bytes()
        assert endpoint.encode() in written and FIXTURE.encode() in written
        if host == 'codex-cli':
            assert written.startswith(before)
        else:
            assert json.loads(written)['mcpServers']['keep'] == {'command': 'test-fixture'}
        assert stat.S_IMODE(private.stat().st_mode) == 0o700
        receipt, = private.glob('*.json')
        assert stat.S_IMODE(receipt.stat().st_mode) == 0o600
        assert json.loads(receipt.read_bytes())['previous'].encode() == before
        await review.click()
        undo = dlg.get_by_role('button', name='Undo reviewed change')
        await expect(undo).to_be_disabled()
        if host == 'claude-code':
            await dlg.locator('.mcp-review').scroll_into_view_if_needed()
            await page.screenshot(path=str(OUT / 'phase4-native-claude-undo.png'))
        await consent.check()
        await undo.click()
        await expect(dlg.locator('output')).to_contain_text('Undid the unchanged HubX configuration')
        assert file.read_bytes() == before
        await page.keyboard.press('Escape')
    dlg = await details(page, 'microsoft-learn')
    await dlg.get_by_label('Setup host').select_option('codex-desktop')
    review = dlg.get_by_role('button', name='Review configuration')
    await review.click()
    await dlg.get_by_role('checkbox').check()
    await dlg.get_by_role('button', name='Apply reviewed configuration').click()
    await expect(dlg.locator('output')).to_contain_text('Configuration written')
    codex.write_bytes(codex.read_bytes()+b'\n# Later external edit\n')
    edited = codex.read_bytes()
    await review.click()
    await expect(dlg.get_by_text('Undo is blocked', exact=False)).to_be_visible()
    await expect(dlg.get_by_role('button', name='Undo reviewed change')).to_have_count(0)
    assert codex.read_bytes() == edited
    assert not errors, errors
    return dict(configWriteAndUndo=['codex-cli','claude-code'], codexDesktopSharedProfile=True,
                confirmationDefaultCancelAndCancelNoWrite=True, missingConsentRejected=True,
                nonReviewedIpcRejected=True, exactByteRestore=True, laterEditsBlockUndo=True,
                reviewExcludesPriorSettings=True, backupModes=['0700','0600'],
                nativeFixtureDialogs=eval_main('__p4'), hostRuntimeVerified=False, rendererErrors=errors)


async def main():
    async with async_playwright() as pw:
        results = {'browser':await browser_check(pw)}
        if root := os.environ.get('PHASE4_TEST_ROOT'):
            results['native'] = await native_check(pw, Path(root))
        (OUT/'phase4-ui.json').write_text(json.dumps(results, indent=2)+'\n')
        print(json.dumps(results, indent=2))


if __name__ == '__main__':
    asyncio.run(main())
