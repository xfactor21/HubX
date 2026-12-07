"""Packaged Linux pilot. Run inside xvfb-run, with the browser preview on :4200.
Pass an absolute path to the packaged hubx executable. Creates disposable profiles only.
"""
import asyncio
import json
import os
import sys
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ['HUBX_VERIFY_OUT']).resolve()
EXE = Path(sys.argv[1]).resolve(strict=True)


@asynccontextmanager
async def launch(root, port, name, inspect=False):
    for p in ['data', 'home/.codex', 'project']:
        (root / p).mkdir(parents=True, exist_ok=True)
    opts = [f'--remote-debugging-port={port}', '--no-sandbox', '--disable-gpu']
    if inspect:
        opts.append('--inspect=127.0.0.1:9243')
    env = {**os.environ, 'HOME': str(root/'home'), 'HUBX_TEST_HOME': str(root/'home'),
           'HUBX_TEST_DATA': str(root/'data'), 'XDG_CONFIG_HOME': str(root/'home/.config'),
           'APPLICATION_ID': 'hubx-phase5-pilot'}
    proc = await asyncio.create_subprocess_exec(str(EXE), *opts, env=env, stdout=asyncio.subprocess.DEVNULL,
                                                stderr=asyncio.subprocess.PIPE)

    async def record():
        with (OUT/f'{name}-electron.log').open('wb') as log:
            while line := await proc.stderr.readline():
                log.write(line)
                log.flush()
                if b'DevTools listening on' in line:
                    ready.set()
        ready.set()

    ready = asyncio.Event()
    recording = asyncio.create_task(record())
    try:
        await asyncio.wait_for(ready.wait(), timeout=20)
        if proc.returncode is not None:
            raise RuntimeError(f'{name} exited before CDP was ready: {proc.returncode}')
        yield
    finally:
        if proc.returncode is None:
            proc.terminate()
        await asyncio.wait_for(proc.wait(), timeout=15)
        await recording


async def run_phase(n, **extra):
    env = {**os.environ, **extra}
    if n == 3:
        env.pop('PHASE3_HOME', None)  # Always browser-only, even if the caller set it.
        env.pop('PHASE3_PROJECT', None)
    with (OUT/f'phase{n}.log').open('wb') as log:
        proc = await asyncio.create_subprocess_exec(sys.executable, f'scripts/verify-phase{n}-ui.py',
            cwd=ROOT, env=env, stdout=log, stderr=asyncio.subprocess.STDOUT)
        if await proc.wait():
            raise RuntimeError(f'Phase {n} regression failed; see {log.name}')


async def smoke(pw, profile):
    state = {'settings': {'automaticChecks': False}, 'welcomed': True,
             'registrations': {'jan': {'kind': 'url', 'target': 'http://127.0.0.1:1337'}},
             'downloads': {'jan': {'id':'jan','label':'Jan','version':'v0.7.9','bytes':1024,'downloaded':True}}}
    data = profile/'data'
    data.mkdir(parents=True)
    state_file = data/'hubx-state.json'
    state_file.write_text(json.dumps(state))
    for step in ['first-launch', 'restart']:
        async with launch(profile, 9244, step):
            browser = await pw.chromium.connect_over_cdp('http://127.0.0.1:9244')
            context = browser.contexts[0]
            page = context.pages[0] if context.pages else await context.wait_for_event('page')
            errors = []
            page.on('pageerror', lambda err: errors.append(str(err)))
            await expect(page.locator('.tool-card')).to_have_count(53)
            assert page.url.startswith('file:') and 'app.asar' in page.url
            await expect(page.locator('.hero-stats')).to_contain_text('v3.2.0-rc.1')
            await expect(page.locator('.hero-stats')).to_contain_text('Build 1')
            await expect(page.get_by_text('Release candidate', exact=True)).to_be_visible()
            assert await page.get_by_role('dialog').count() == 0
            jan = page.locator('.tool-card').filter(has=page.get_by_role('heading', name='Jan', exact=True))
            await expect(jan.get_by_role('button', name='Run now', exact=True)).to_be_visible()
            for tab, selector in [('Skills','.skill-card'), ('MCP','.mcp-row')]:
                await page.get_by_role('tab', name=tab).click()
                await expect(page.locator(selector)).to_have_count(30)
            await page.get_by_role('button',name='Settings',exact=True).click()
            await expect(page.locator('.settings-version')).to_contain_text('v3.2.0-rc.1 · Build 1')
            await expect(page.get_by_role('checkbox',name='Check package releases on startup')).not_to_be_checked()
            if step == 'first-launch':
                await page.screenshot(path=str(OUT/'packaged-linux-settings.png'))
                await page.get_by_role('button',name='Save settings',exact=True).click()
                await expect(page.get_by_role('dialog')).to_have_count(0)
            native = await page.evaluate('window.hubx.getState()')
            assert native == {**state, 'skillInstalls':{}, 'reaSetups':{}}
            assert not errors, errors
    assert json.loads(state_file.read_text()) == {**state, 'skillInstalls':{}, 'reaSetups':{}}
    return {'packagedFileRenderer':True, 'version':'3.2.0-rc.1', 'build':1, 'catalogCounts':[53,30,30],
            'legacyProfileRestart':True, 'rendererErrors':[]}


async def main():
    OUT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='hubx-phase5-') as tmp:
        root = Path(tmp)
        async with async_playwright() as pw:
            results = await smoke(pw, root/'smoke')
        (OUT/'packaged-linux.json').write_text(json.dumps(results,indent=2)+'\n')
        async with launch(root/'p1',9241,'phase1'):
            await run_phase(1)
        async with launch(root/'p2',9242,'phase2'):
            await run_phase(2)
        await run_phase(3)  # Browser only; no REA command execution.
        async with launch(root/'p4',9242,'phase4',inspect=True):
            await run_phase(4, PHASE4_TEST_ROOT=str(root/'p4'))
        print(json.dumps(results,indent=2))


if __name__ == '__main__':
    asyncio.run(main())
