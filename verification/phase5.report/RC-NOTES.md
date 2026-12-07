# HubX 3.2.0-rc.1 · Build 1

**Release candidate for review, not a public release.** The existing public release is v3.1.1. See the [QA report](content.md) before installing this candidate.

## What changed since 3.1.1

- The tool catalog now includes 53 entries with setup guides, dated provenance, and 29 release selectors, including nine hardware options. Voicebox points to the fork but explicitly labels upstream installers.
- The opt-in desktop hardware scan is local and does not save the report. ComfyUI’s compatibility rules have expired: HubX uses manual selection rather than guessing.
- The Skills tab has 30 entries with host-specific instructions. The MCP tab has 30 entries; only five fixed hosted entries support reviewed configuration writes in supported Linux hosts. A configuration write does not establish a connection or grant access. Windows and macOS MCP paths are guide-only.
- Existing registrations, settings, and downloads stay in the user profile; the new Skills tables default to empty. No vendor software is bundled.

## Windows evaluator checklist

Use a disposable Windows 10/11 x64 machine and verify candidate files against `SHA256SUMS.txt`. Both Setup and portable EXEs are unsigned. SmartScreen reputation is not established.

1. Clean-install Setup, choose a nondefault path, and verify first launch and the Start Menu and Desktop `HubX Apps` shortcuts.
2. In a second snapshot, populate v3.1.1 with synthetic settings, a registration, and a download record. Install the RC over it; verify data, executable location, shortcuts, and that the app reports `v3.2.0-rc.1 · Build 1`.
3. Uninstall through Windows. Verify HubX-owned shortcuts disappear, unrelated shortcuts remain, and `%APPDATA%\Open Source Hub\` is preserved.
4. Launch the portable build on a clean snapshot without installing. Verify it opens the packaged UI, creates no installer shortcuts, and uses the normal profile directory rather than the EXE’s directory.
5. Record publisher/SmartScreen prompts and any policy blocks instead of treating a bypass as a pass.
