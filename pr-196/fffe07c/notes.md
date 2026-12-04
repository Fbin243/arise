# Issue #180 test evidence

I ran isolated previews from `origin/main` (`f52012fc`, in a temporary detached worktree) and the fix (`fffe07ca`). In each preview I submitted a quest with one script step through `arise-branch-preview.py api`. The script slept long enough to check the board, detail and steps HTTP endpoints while it ran. On main, both quest endpoints said Idle while the step said Running. On the branch, both quest endpoints and the step said Running, with no agent session. The branch quest reached Done when the script finished. I stopped both previews and removed the temporary baseline worktree.

The targeted suite passed 28 tests. The server regression checks that killing the first daemon and recovering the file-backed database starts a new script attempt before it checks Running again, and that releasing the runner reaches Done. The dashboard regression checks that a `quest_steps` notification refreshes both queries, applies the active styling to both Running badges, and marks the graph node Running.

I captured the board and quest detail at 1440×900 and 390×844 on both revisions. The `chrome-iso` MCP was unavailable, so I used installed headless Google Chrome with a fresh temporary profile per preview and captured the rendered pages through the Chrome DevTools Protocol. Each capture checked the expected quest badge in the browser, and both detail captures on each revision checked that the graph node was Running.

- `before-http.txt`: isolated main preview reports Idle while the script step reports Running.
- `after-http.txt`: isolated branch preview reports Running across the quest and step, then Done after the step succeeds.
- `after-regressions.txt`: exact targeted test command and passing output for core derivation, HTTP crash recovery, and dashboard rendering and refresh.
- `before-1440x900-board.png`: desktop board card says Idle on main.
- `before-1440x900-detail.png`: desktop detail badge says Idle while the graph node says Running on main.
- `before-390x844-board.png`: mobile-sized board card says Idle on main.
- `before-390x844-detail.png`: mobile-sized detail badge says Idle while the graph node says Running on main.
- `after-1440x900-board.png`: desktop board card says Running in the existing Hunting lane.
- `after-1440x900-detail.png`: desktop detail badge and graph node say Running.
- `after-390x844-board.png`: mobile-sized board card says Running in the existing Hunting lane.
- `after-390x844-detail.png`: mobile-sized detail badge and graph node say Running.
