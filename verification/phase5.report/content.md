# HubX Phase 5 — Windows x64 release-candidate checkpoint

**3.2.0-rc.1 · Build 1** · 6 December 2026 · [Draft PR #1](https://github.com/xfactor21/HubX/pull/1)

The release candidate is for review, not publication. The packaged Linux app loaded its offline renderer, showed the RC version, and preserved a synthetic v3.1.1 profile across save and restart. A genuine Windows x64 lifecycle pilot and final release approval are still required.

## Integration results

| Check | Result |
| --- | --- |
| Automated | **132 passed, 0 failed; 1,342 assertions.** Lint and typecheck passed. The preferences, welcome state, original tool IDs, executable/URL registrations, and download records in a v3.1.1-format fixture survived a load and save/restart. New Skills records defaulted to empty. |
| Production renderer | The first packaged pilot exposed a mislabeled development build. Vite’s build mode now controls the label; the rebuilt packaged app showed `v3.2.0-rc.1` and `Build 1` in the dashboard and Settings. Verified [53 Tools, 30 Skills and 30 MCP entries](data/packaged-linux.json), without renderer exceptions. |
| Public references | **268/269 distinct URLs resolved; 29/29 package asset selectors matched** official release metadata. All 53 provenance and 34 MCP guide URLs resolved. The [link audit](data/live-links.json) recorded HTTP 403 for the npm package HTML in this runner; its [official version metadata](https://registry.npmjs.org/rea-agents/6.7.0) returned HTTP 200. The audit still flags the HTML exception. The obsolete ACE-Step site link was replaced with its official repository README. |
| ComfyUI | The Windows compatibility rule for v0.42.1 is expired. Public asset availability does not renew a driver or hardware compatibility review; selection stays manual. |

## Desktop and browser regression

- **Phase 1:** [browser](data/phase1-browser-ui.json) and [packaged Linux](data/phase1-native-ui.json) checks covered all 53 guides, filtering, package choices, local registration and settings persistence, and mobile layout in the browser.
- **Phase 2:** [browser, synthetic Windows fixtures and packaged Linux](data/phase2-ui.json). The browser offered manual choices, not a native scan. The Linux scan required consent, made no release check or hardware upload, and did not persist the report. The expired Windows policy fixture fell back to manual selection without checking or downloading automatically.
- **Phase 3:** [browser only](data/phase3-browser-ui.json): Skills filters, REA setup UI, 390px layout, and no browser writes. No native REA or host runtime was exercised.
- **Phase 4:** [browser and packaged Linux](data/phase4-ui.json): the 30 MCP entries, host/transport filters, no browser writes, and reviewed Codex TOML and Claude Code JSON changes against disposable folders. Cancel caused no write; backups were private and undo restored the original bytes. File-picker and confirmation dialogs used fixtures; IPC and filesystem operations ran normally.

## Candidate files and integrity

| File | Size |
| --- | ---: |
| `HubX-3.2.0-rc.1-Windows-x64-Setup.exe` | 111,306,509 bytes |
| `HubX-3.2.0-rc.1-Windows-x64-portable.exe` | 110,914,568 bytes |
| `HubX-3.2.0-rc.1-source.zip` | 11,606,789 bytes |

All three files passed local SHA-256 verification against [SHA256SUMS.txt](data/SHA256SUMS.txt). The two unsigned NSIS wrappers and their embedded archives passed archive checks. The wrappers are x86 bootstrap programs; the embedded `HubX.exe` is x64. Both wrappers and the app have Windows file and product version `3.2.0.1`. Both payloads matched the unpacked Windows build byte-for-byte, and the Windows and Linux `app.asar` hashes matched. These were static package checks, not Windows runtime tests. See [package evidence](data/package-check.json).

## Release boundary

- Buildable source: [`9efa21875bf70055942b3fce51efb1ee0fe9bd47`](https://github.com/xfactor21/HubX/commit/9efa21875bf70055942b3fce51efb1ee0fe9bd47). The source ZIP is an exact `git archive` of that commit, excluding checkout-only files, dependencies, and generated artifacts.
- The build is launcher-only. No vendor payloads, REA execution, live MCP connection, or host OAuth validation were part of Phase 5. Linux MCP checks concern local configuration only; Windows and macOS remain guide-only there.
- Real Windows installation, upgrade in place, shortcut ownership, uninstall/data preservation, standalone portable launch, and SmartScreen remain **unverified**. See the [Windows evaluator checklist](RC-NOTES.md#windows-evaluator-checklist).
- `main` and public `v3.1.1` are unchanged. No merge, release upload, tag, or deployment was performed. Uploaded digests cannot be verified until a future publication is authorized.

## Reproduction

Run `bun install --frozen-lockfile --ignore-scripts`, `bun run lint`, `bun run typecheck`, and `bun test ./tests`. Use `bun run package:linux` for the packaged pilot, then run `HUBX_VERIFY_OUT=/absolute/disposable/results xvfb-run -a python scripts/verify-phase5-native.py /absolute/path/to/linux-unpacked/hubx` with the browser preview running on port 4200. The orchestrator creates disposable profiles and runs Phase 3 browser-only. The checks above were verified in separate runs. Use `bun run package:win` on Windows, or cross-build with 32-bit Wine and Xvfb as documented in the README. The packaging command disables release publication.

To repeat the public references audit, run `bun scripts/verify-phase5-links.ts /absolute/path/to/new-audit.json`. The audit checks docs and release metadata, not server authentication, binary execution, or endpoint availability.
