# #188 — PR #225 rebase

- [Post-rebase checks](issue-188-rebase-checks.txt): 62 targeted tests and 263 smoke tests passed; lint, formatting, typecheck, and forbidden paths passed.
- Config at 1440×900: [before](before-1440x900-config-notice.png) / [after](after-1440x900-config-notice.png); at 390×844: [before](before-390x844-config-notice.png) / [after](after-390x844-config-notice.png). Normal gap and no layout shift.
- Cron Run now, Disable, and Enable updated without a reload notice. The detail draft held until confirmed discard: [wide](after-1440x900-cron-detail-notice.png) / [narrow](after-390x844-cron-detail-notice.png).
- [Preview commands and results](issue-188-browser.txt): isolated `origin/main` (`78317b79`) and pre-rebase `f049ed50`, whose file contents match the rebased branch; login tokens redacted.
