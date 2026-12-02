# HubX Phase 3 — Skills and featured REA

**Ready for preview approval.** HubX now has a separate catalog of 30 pinned skills and a featured REA setup flow. Browser and Linux Electron checks passed. These checks verified files and configuration, not skill loading or live tool discovery inside a running agent host.

![Skills catalog in the original planet.X interface](/home/user/hubx-repaired/verification/phase3-browser-skills.png)

## What you can try

| Host | How skills are installed | Scope |
| --- | --- | --- |
| Claude Code | Review and install to `.claude/skills` | Personal or project |
| Codex CLI and Codex desktop | Review and install to `.agents/skills` | Personal or project |
| Claude Desktop | Export a ZIP with a top-level skill folder, then import it yourself in Customize › Skills | Account import; no project install |

HubX downloads pinned files only after approval, verifies SHA-256 hashes, refuses existing unrelated folders, and never runs scripts supplied by skill text. “Personal” is the current OS user's folder for the chosen host, not a system-wide install. Browser preview supports browsing and review, not native setup. Plugin-derived entries are marked Codex-only in this catalog.

The main-screen **REA** panel uses the pinned [`rea-agents@6.7.0`](https://www.npmjs.com/package/rea-agents/v/6.7.0) package, not the repository's moving main branch. It separates prerequisite checks, a reviewed dry run, applying setup, and checking configuration. Configuration alignment is not the same as a live connection in a host app.

## What passed

| Check | Result | Evidence in `verification/` |
| --- | --- | --- |
| Unit tests | 104 passed, 0 failed; 946 assertions | `phase3-tests.log` |
| Typecheck, lint and production build | Passed; lint reported 0 warnings and 0 errors | `phase3-{typecheck,lint,build}.log` |
| Browser | 53 Tools, 30 Skills, four host filters, native writes disabled, no horizontal overflow at 390 px, no renderer exceptions | `phase3-browser-ui.json` |
| Linux Electron skills | Four host/scope combinations, Codex-only filtering and install, hash checks, conflict refusal, ZIP export and removal of an unchanged managed folder | `phase3-native-ui.json` |
| Linux Electron REA | Codex dry run left configuration unchanged; apply preserved unrelated entries and made an owner-only backup; configuration check aligned | `phase3-native-ui.json`, `phase3-rea/` |
| Phase 1 and 2 regressions | Browser and Linux Electron passed, including catalog guides, launch registration, manual package selection, scan consent and forget/reload; synthetic Windows UI fixtures passed | `phase3-regression-phase{1,2}.log` |

Native testing found two bugs that were fixed: REA's configuration check now selects the requested host instead of the first registration, and loading project context no longer resets a Personal installation plan. The final browser and regression runs also verified that the renderer accepts pre-Phase-3 state without the new skill maps. The earlier full native skill/REA run predates that last state-normalization change. Tests used isolated data and home folders; the native file-picker responses alone were stubbed.

## Limits before release

- No real Windows run. Claude Code and Claude Desktop REA setup reached dry-run only; the complete apply-and-check path was tested only for Codex on Linux. A direct MCP probe listed 207 tools, but no live tool discovery was verified inside a real host app. Claude Desktop ZIP upload and host skill discovery were not tested.
- The Phase 2 ComfyUI rules have aged out of their 30-day review window. Current dates correctly produce manual verification; synthetic candidate tests use a fixed date inside the original window.
- The build still reports a Node deprecation and a 714 kB main JavaScript chunk warning.
- No merge, Windows build or release was made. GitHub `main` and the `v3.1.1` tag still point to `847b0a4`; the release remains published. The Phase 3 checkpoint is local until GitHub write access is restored.

**Next gate:** approve this preview before beginning the separate 30-entry MCP catalog in Phase 4.
