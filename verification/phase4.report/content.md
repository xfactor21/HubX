# HubX Phase 4 — MCP checkpoint

**Ready for preview review.** HubX adds a separate 30-server MCP catalog without changing the 53 tool IDs, 30-skill catalog, hardware flow, or Voicebox fork provenance. Linux Electron can review, apply, and undo local configuration changes for five fixed hosted endpoints. Browser, Windows, and macOS MCP setup are guide-only in this preview.

## What HubX configures

| Setup path | Phase 4 behavior |
| --- | --- |
| Codex CLI and Codex desktop on Linux | Review a single entry in `~/.codex/config.toml` (or `CODEX_HOME/config.toml`). The profile folder must already exist. |
| Claude Code on Linux | Choose a trusted project in the native folder picker, then review one entry in `.mcp.json`. The preview does not write Personal scope for Claude Code. |
| Claude Desktop | Guides for account Custom connectors (hosted) and local stdio. HubX does not write its settings. |
| Other catalog paths | Setup guides only. REA and Voicebox lead to their existing workflows, not a second installation route. |

The catalog distinguishes **18 hosted HTTP**, **2 local HTTP**, and **10 local stdio** entries. Each entry lists distribution, runtime, credentials, permissions, license or service terms, and host setup paths. Host filters indicate available guidance, not live compatibility certification.

The reviewed endpoint allowlist is [Microsoft Learn](https://learn.microsoft.com/en-us/training/support/mcp-developer-reference), [Cloudflare Docs](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/), [Notion](https://developers.notion.com/guides/mcp/get-started-with-mcp), [Linear read-only](https://linear.app/docs/mcp), and [Figma remote](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/). HubX writes the catalog URL, not credentials or a user-supplied command. Authorization and tool permissions remain in the host.

## Safety and limits

- Review shows only the target and proposed entry. Writing requires a separate checkbox and native confirmation that defaults to Cancel. Review tokens expire after five minutes and are single-use.
- HubX preserves unrelated entries and formatting, refuses ambiguous files or name collisions, and records the original before writing. Linux backup folders and receipt files are owner-only (`0700` and `0600`). Backups can contain pre-existing sensitive settings; keep app data private.
- Undo restores the exact original bytes or removes an unchanged file created by HubX. It refuses later edits and requires multiple HubX changes to be undone newest-first. Close the host before writing: checks and atomic publication do not lock out arbitrary external editors. Undo does not revoke OAuth or account grants.
- **Written does not mean connected.** HubX does not start a server, authenticate, or verify tools in a host. Live host discovery, authenticated workspace access, and Windows/macOS native writes were not verified.

## Verification — 5 December 2026

| Check | Result |
| --- | --- |
| Automated tests | **131 passed, 0 failed; 1,339 assertions.** [Test log](../phase4-tests.log). |
| Static and build | [Lint](../phase4-lint.log), [typecheck](../phase4-typecheck.log), and [production build](../phase4-build.log) passed. Build reported a nonblocking Node deprecation and bundle-size warning. |
| Browser | All 30 detail views, transport and host filters, no local-write actions, reused REA/Voicebox routes, 390px layout, no renderer exceptions. |
| Linux Electron | Real renderer → IPC → disposable filesystem for Codex CLI TOML and Claude Code JSON, including exact undo, owner-only backup, cancel without write, invalid-request rejection, and no prior settings exposed. Codex desktop mode targeted the same profile; later edits blocked undo. Only native folder and confirmation dialogs were stubbed. [UI evidence](../phase4-ui.json). |
| Regression | [Phase 1 browser/Linux](../phase4-regression-phase1.log), [Phase 2 browser/Linux and synthetic Windows](../phase4-regression-phase2.log), [Phase 3 browser](../phase4-regression-phase3.log). |
| Publisher references | [34 unique server and host guide URLs](../phase4-source-audit.json) returned HTTP 200 including redirects. Link reachability is not an MCP runtime test. |

![MCP catalog in browser](/home/user/hubx-repaired/verification/phase4-browser-mcp.png)

![Linux Electron: reviewed Codex configuration](/home/user/hubx-repaired/verification/phase4-native-codex-review.png)

## GitHub and release status

The local checkpoint is on `upgrade/catalog-skills-mcp`. GitHub rejected the saved credential with **HTTP 401**; the [draft PR](https://github.com/xfactor21/HubX/pull/1) remains on Phase 2 (`122a69f`). The incremental Git bundle includes both unpublished phases and uses the Phase 2 commit as its base. `main`, tag `v3.1.1`, and the existing published assets were unchanged. No EXEs were built and nothing was merged or published. Phase 5 has not started.
