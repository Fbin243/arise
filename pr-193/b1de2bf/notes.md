# #181 — Confirm global STOP

Used `python3 /Users/lap15223/.arise/scripts/arise-branch-preview.py start` to run isolated previews of `origin/main` (`f52012fc`) and the fix (`0387fcf9`). Registered the checked-in `packs` and `arise` example directories as test projects through `POST /api/repos`. Opened the preview login URL in Chrome ISO, selected `packs`, and captured the shared dashboard header flow at 1440×900 and 390×844. Both previews were stopped after testing.

- **Before:** One click on the header's **Stop all** immediately set global STOP. The header offered **Resume** without ever showing a confirmation.
- **After:** One click opened a dialog explaining the all-projects scope and how to resume; the daemon still reported `stop: false`. **Cancel** and **Escape** closed it without changing status. Confirming **Stop all** set `stop: true` and showed **Resume**. Clicking **Resume** once cleared STOP and returned the header to **Stop all**.
- **Automated verification:** `bun run test:browser` reproduced the missing dialog on the original code and passed on the fix. The 44 related dashboard tests passed; targeted Bun LCOV covered all 37 measured changed lines in `Shell.tsx`. `bun run check:fast` and `bun run forbidden-paths` passed.

## Evidence files

- `before-1440x900-immediate-stop.png` — desktop: after one header click, the daemon is halted and the header already offers Resume.
- `before-390x844-immediate-stop.png` — mobile-width: the same immediate STOP, with no confirmation dialog.
- `after-1440x900-confirm-stop.png` — desktop: the confirmation explains global scope and shows Cancel and Stop all while the daemon is still running.
- `after-390x844-confirm-stop.png` — mobile-width: the same confirmation and both actions fit in the viewport.
- `stop-status.txt` — exact preview API commands, exit codes and responses for the original and fixed behavior; login URLs are redacted.
- `verify.txt` — pipeline-generated verification output.
