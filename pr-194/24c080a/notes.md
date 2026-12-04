# Quest Events overflow (#182)

Compared `origin/main` (`f52012fc`) with the fix (`24c080ab`) in Chrome. For each revision, used `arise-branch-preview.py start` from its own worktree, logged in with `url`, and used the preview's `api` command to create the same approval-only pipeline and submit a test quest named **Review the backup**. Its approval prompt includes a long archive identifier, and the quest has no branch or worktree. Captured it while awaiting approval, then approved it via the preview API and repeated the flow after it completed. Both previews were stopped.

At 390×844, closed and reopened Events with its summary, expanded Earlier events, and tried scrolling horizontally to reach Detail. Chrome reserved 15px for the vertical scrollbar, so the document client width was 375px. On main, the document scroll width grew from 375px to 492px when Events opened in both states. Scrolling right moved the document 117.5px; neither table had a local horizontal scroll range. With the fix, the document scroll width stayed 375px and its horizontal position stayed 0 in both states. Each table scrolled independently to reveal Detail, with about 127px of local horizontal travel. At 1440×900, both tables fit with no horizontal document or table overflow.

The committed Playwright tests additionally cover Tab focus, ArrowRight, the **Show more events** control with 40-event fixtures, and vertical scrolling in the quest workspace. The production dashboard build, all 3 Chromium tests, 70 targeted dashboard tests, `bun run check:fast` (262 tests), and `bun run forbidden-paths` passed for the fix. The two narrow Playwright cases had previously reproduced the overflow against unpatched production CSS.

- `before-390x844-approval-events.png` — Awaiting approval on main; panning right to see Detail shifts and clips the quest page.
- `before-390x844-completed-events.png` — Completed quest on main; reaching Detail still requires panning the page.
- `after-390x844-approval-events.png` — Awaiting approval with the fix; the earlier and recent tables are locally scrolled to Detail while the page remains in place.
- `after-390x844-completed-events.png` — Completed quest with the fix; both tables are locally scrolled to Detail with no page shift.
- `after-1440x900-completed-events.png` — Completed quest with the fix at desktop width; all four columns fit in both tables.
