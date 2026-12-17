# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Give dense pipeline graphs more space between wires and arrowheads while keeping step rows compact, and fit tall graphs to the available width with minimal outer padding.
- Draw graph arrows with square corners and remove avoidable routing waves without crossing nodes or sharing wire segments.
- Pipeline graphs read left to right on every row with bottom-to-top row returns; other arrows choose shortest available obstacle-aware paths from all four node sides instead of sharing long perimeter loops. Recovery edges no longer move dependency nodes.
- Chat and transcript tool calls for file edits show the change as one diff of removed and added lines instead of separate old and new string blocks.

### Fixed

- Cleaning up a completed quest’s scratch directory now releases its location in the shared OpenCode service, so a direct reload succeeds.

- The penalty zone now holds only quests that are stuck and cannot continue without an infrastructure or configuration fix (step errors, timeouts, budget or loop limits, quota pauses). Quests waiting for an external event such as an approval, an answer, a plan decision or CI stay in Waiting, and the dashboard still prompts you to act on them.
- Quests with a halted step show Halted in Needs You instead of Idle, including quests that halted before this update.
- The dashboard sidebar divider lines up with the toolbar divider.
- Desktop startup clears an inherited parent start identity when assigning the app's PID to its daemon, preventing a silent exit and 30-second startup timeout after relaunch from a managed process.
- Standalone and quest chats and automation agent tasks honor the selected runtime's options, including explicit tool denials and question limits.
- Desktop and local API clients reuse a process-local Keychain credential lookup, including concurrent requests and denied reads, instead of repeatedly prompting during polling.
- Transcript sticky headings and Jump to latest stay below Notifications. Native scrollbar tracks no longer overlap nested panes; a shared thin indicator appears while scrolling without reserving a gutter.
- Timeline log groups no longer automatically collapse or lose mounted rows while scrolling. Scroll indicators stay within their pane's stacking context and visible bounds instead of covering other UI.
- Chat log rows stay inside the chat panel while the agent runs: long tool names and diff summaries truncate with an ellipsis and a full-text tooltip instead of scrolling past the panel background, and status marks stay in one column. Log-label borders no longer pass through a hover brightness filter.
- Sending a chat message no longer reopens the previous run's collapsed logs before the new run's logs appear; only the new run's logs open automatically.
- The Arise chat bubble keeps its solid background and hit area on hover and while open, without scaling or brightness filters.

### Changed

- The desktop dashboard sidebar can be resized with a pointer or keyboard and remembers its width.
- Quest details use an icon-only Back to Kanban button with the same label, tooltip and `u` shortcut.
- Cron, configuration, registry and extension views apply newer data automatically instead of showing an Updated, reload button. Updates wait while an editor is focused, has unsaved changes or is saving, and a save conflict still asks before discarding the draft.
- Chat threads render only the latest 40 messages and load older pages when the reader scrolls near the top, keeping the reading position in place and marking the start of the conversation. `GET /api/chats/:id` accepts a `limit` of 1 to 100 messages alongside `before`.
- The Arise chat sidebar groups conversations into Pinned, In progress, In work and per-project folders, with compact one-line rows, a status icon and per-section paging. Rows can be pinned or marked done from hover or keyboard focus; the daemon stores these marks (`PATCH /api/chats/:id`) and chats report their quest's project.
- Pending runtime questions appear below quest approvals, outside the execution timeline, and mark the quest as waiting for input while live updates continue.
- Loading and running states share the agent's rotating rune across the dashboard and desktop startup, replacing spinners, pulsing markers and skeleton shimmer. Message replies keep their three-dot typing animation; both respect reduced motion.
- The Arise conversation sidebar supports pointer and keyboard resizing, single-line titles, a bottom New chat button and an internal collapse rail. Visible running sessions show a reduced-motion-aware activity indicator, the runtime's current tool or phase and elapsed turn time.
- Process Janitor moves from Preferences into a compact header status button; bounded, read-only ownership details open on demand.
- The open Arise chat docks flush to the bottom-right edge, hides its launcher and closes with minimize or Escape. Its top and left edges resize it within the content area and the size is remembered. The composer drops the Commands button and hint row, spans the chat column and grows its message box from a top drag handle; typing `/` still lists commands.
- The configurable `g h` shortcut opens the global Arise chat bubble and focuses its preserved draft instead of navigating to the legacy Chat page.
- Timeline log headings no longer have a dropdown. Secondary information uses one font size and wraps only when needed; full dates and session IDs remain available in tooltips.
- Clicking a timeline row opens its logs or step input/output directly, without a separate Input/Output dropdown. Only the latest row opens by default; manually selected rows stay open during refreshes, and search can reveal collapsed details.
- The floating quest chat can be resized by dragging its upper-left corner or using arrow keys, maximized and restored. Its window buttons share one aligned header.
- Arise conversation history lives in a collapsible chat sidebar with bounded batches and short opening-request labels. Collapsing it preserves the selected conversation and draft.
- Reasoning renders as one short line without a dropdown or duplicated expanded text; the supplied text remains available in its tooltip and search index.
- One Arise-only chat bubble is available on every dashboard page, replacing the sidebar Chat entry and the quest's direct-agent chat mode. Conversations and drafts survive navigation; new chats created from a quest keep its context, and existing Arise conversations remain accessible in the bubble.

- Quest board cards show the human-input reason once, without a duplicate Doctor error or a Stuck badge. Doctor findings remain available in Quest Details.
- Dashboard notifications use a bell icon with an unread-count badge, hidden at zero and capped at `99+`.
- Agents get an animal avatar: the dashboard picks a random animal (100 hand-drawn silhouettes) and color when an agent is created and stores it as `avatar: { animal, color }` in the agent config; agents without one get a stable avatar derived from their id. Avatars show in the agents list, the chat header and agent chat bubbles, which are now borderless. The agent rank badges and rank filter are removed.
- Quest Timeline and Logs share one chronological view: agent avatars open the existing log reader, system steps use diamond markers, and repeated runs and conversation turns remain separate with session IDs.
- Quest Timeline groups agent logs per session and step run instead of per prompt: background job results, follow-up prompts and resumes of the same step stay in one node, and a new node starts only when the session moves to another step or the step runs again after another step.
- Quest Timeline stays responsive while scrolling during live updates: new logs render at low priority, unchanged nodes are reused instead of rerendered, and scrolling across nodes no longer rerenders every log node. A merged node shows Running again when its session resumes inside the running step.
- All chat composers and quest steering send on Enter, with Shift+Enter for a new line and no Send button or send icon. IME composition, empty drafts and pending submissions do not send; pipeline action buttons remain explicit.
- Quest Details fills the viewport below the page header with no outer frame: the navigation, quest content, file preview and file explorer are separate full-height panes that scroll independently, and the quest title and Back button stay pinned at the top of the quest pane.

### Added

- Arise chats accept attached files and images: pick them with the paperclip button, drop them on the composer or paste an image. Pending files show as removable chips with thumbnails, limited to 8 files, 10 MB each and 20 MB per message. Files are saved under `$ARISE_HOME/chat-files/`, listed with their paths in the agent prompt, sent inline as images and PDFs to OpenCode models, and shown on the message in the thread. `/api/chats` takes a `files` list and `GET /api/chats/:id/files/:file` serves them.
- Quest Timeline shows the input and output of every non-agent step (script, approval, wait, call and others) on its latest run, collapsed under the step: the rendered `with` options, the result detail, recorded outputs and the full output file.
- Agent chats: long-lived conversations with one agent outside any pipeline, stored in the new `chats` and `chat_messages` tables and managed from the dashboard Chat page, `arise chats`, `/api/chats` and the `arise_chat_*` MCP tools. The Chat page shows each turn's full transcript (reasoning, tool, skill and MCP calls), and chat commands `/new`, `/stop`, `/interrupt`, `/delete`, `/agent` and `/help` manage chats; see `docs/chat.md` for an arise admin agent setup.
- Live agent activity keeps the full reasoning text instead of cutting it to 160 characters.

- Selecting a pipeline step in Quest Details scopes logs to its recorded sessions, filters the timeline and events, and keeps script output in the step panel. Show all restores the quest-wide view.

- Pipeline approvals can show inline PNG screenshots in the dashboard before a decision, separately from approval notifications.

- Agents can opt into mid-session questions with a configurable question budget. Dashboard questions render Markdown and code, offer visible answer choices, and accept custom replies without nested form frames.
- Desktop sessions can be renewed from the expired-session screen with Sign in again, without the menu-bar icon or a daemon restart.

- Dashboard Notifications history in the header: each quest alert is recorded once, survives reloads in the browser, and appears as a toast only the first time. Dismissing a toast marks it read and keeps it in a paginated, searchable list; the "more notifications" summary toast opens that list.
- Stopped or rejected quests move to a separate Terminated lane on the board, the quest list filter and the CLI instead of mixing with completed quests, and raise no alerts.
- Quest health detection finds repeated failures, revision cycles, event silence and old human waits using the existing watchdog. Dashboard, CLI and MCP expose the evidence.
- Monitor: with `modules.doctor.monitor.enabled`, stuck quests, long approval waits, failing system checks, agent runtime problems and failed quests open or continue an agent chat (the `arise` agent by default) that investigates and fixes them. Autonomy levels `observe`, `safe` and `full`, per-trigger selection, a per-incident and a daily cost limit, and fingerprint deduplication bound it; see `docs/monitor.md`.
- Discuss with a pipeline step's existing agent through the dashboard, HTTP, CLI or MCP without revising or advancing the quest. Apply refreshes structured outputs while approval remains waiting.
- Quest Details moves step discussion into one floating chat window opened from a bubble launcher, with Agent and Arise modes: Arise chats with the `arise` agent about the quest and lists stuck findings, and the launcher shows a stuck-finding badge. The window fetches only while open in the active mode and keeps drafts when minimized.
- The Arise quest chat composer offers a scoped slash menu for `/help`, `/interrupt` and `/stop`, with keyboard and pointer selection.
- A built-in janitor runs at startup and every fifteen minutes. It stops process groups whose recorded owner is gone and removes registered scratch, staging and native-fixture directories, with a sixty-second grace, a per-run cap and no action on unreadable ledgers. `arise janitor`, `arise janitor --dry-run` and `arise janitor run`, the MCP janitor tools, `/api/janitor`, `/api/status`, an `arise.janitor.completed` event, the daemon log and Preferences report what was found, released and skipped.

### Changed

- macOS stores the local API token in Keychain, preserving and verifying existing tokens before removing the legacy plaintext file. Pre-Keychain binaries require an explicit API token when downgrading.
- arise is now licensed under the MIT License instead of Apache-2.0. `NOTICE` now lists third-party notices only.

### Fixed

- The dashboard Pipelines page labels the no-project view **Shared pipelines** and points to the Project picker for project-specific definitions.
- Isolated Claude Agent accounts can switch after quota exhaustion while preserving the session ID, model and transferable transcript. Claude Code sign-in accepts authenticated Team and Enterprise subscriptions as well as Pro and Max (#412).
- Resuming an agent session no longer resends its system prompt after a daemon restart: the prompt fingerprint is kept in the OpenCode session metadata, legacy sessions are checked against their history once, and compaction clears the fingerprint so the prompt is sent again. Guardrail retries continue the session the first attempt created instead of opening a new one.
- Override vulnerable transitive TOML and Zod versions pulled in by the OpenCode plugin with TOML 5.0.1 and Zod 4.6.7.

- Child processes no longer outlive Arise when the daemon, a script step or a test run is killed. Scripts, shell checks, the OpenCode server, Claude sign-in, MCP discovery and built-in Git and GitHub commands run under a supervisor that binds them to their parent's start identity, records them in an ownership ledger and terminates their whole process group on exit, timeout, cancel or parent death. A lint rule rejects new unsupervised spawns.
- Quest Details keeps the outer window fixed while quest content, file previews and the explorer scroll independently, including stacked layouts. Screen-reader labels no longer escape the quest scroll container.
- Quest logs no longer jitter near the bottom: small manual scrolls are not snapped back to the tail, and the Jump to latest button floats over the log view instead of resizing the page.
- Arise quest chat follows incoming messages and growing replies while at the end. Scrolling up keeps older messages in view; the down-arrow button jumps back to the latest reply and resumes following.
- Saving quest work no longer fails with "paths are ignored by one of your .gitignore files" when the project's own `.gitignore` lists `.arise-evidence`. Evidence files are still never committed.

## [1.5.21] - 2026-12-07

### Summary

Upgrade snapshots keep only essential Arise application state, and update reviews keep the version, progress and installation consent visible without expanding long release notes or technical details.

### Fixed

- The update panel keeps the version, progress and installation consent together. Release notes, verification fields, backup details and operation history expand on demand, remain searchable and no longer fill the initial view.
- Upgrade snapshots now contain only Arise-owned application state, not OpenCode data, browser profiles, discovery source copies, caches, logs or workdirs. Rollback leaves excluded data in place and retains support for older whole-home snapshots.
- Replaying a rejected request preserves its route diagnostics.
- The command palette finds quests by their full ID.

### Upgrade notes

- Database snapshots remain required for migration rollback. New snapshots preserve excluded runtime and browser data in place rather than backing up or restoring it; older snapshots retain their original restore scope.
- Older installed updaters still use their own backup implementation. Publishing or downloading this release does not change an older updater already running on the machine.
- Backup size depends on the application's retained state. The narrower scope does not establish the cause of an earlier backup failure or guarantee compatibility of external runtimes.

### References

- [#364](https://github.com/Fbin243/arise/pull/364): retain route diagnostics when replaying a rejected request.
- [#380](https://github.com/Fbin243/arise/pull/380): find quests by full ID in the command palette.
- [#382](https://github.com/Fbin243/arise/pull/382): narrow upgrade backups and compact update reviews.
- [Full changes](https://github.com/Fbin243/arise/compare/v1.5.20...v1.5.21)

## [1.5.20] - 2026-12-06

### Summary

The dashboard makes it easier to start quests from Sessions, preserves null values when saving facts, and asks before uninstalling packs. Finished quests no longer offer Stop, and the daemon asks for confirmation before switching worktrees during a running step.

### Highlights

- **Fixed:** New quest in the command palette and the quest shortcut now switch from Sessions to Board and focus the prompt, ready for typing.
- **Fixed:** Done quests no longer offer Stop, and Stop requests on other quests show progress and errors. Repeated approval of a completed quest returns HTTP 409 instead of 500.
- **Fixed:** Saving dashboard facts preserves explicit null values. To delete a fact in the editor, remove its key from the JSON.
- **Fixed:** The dashboard names the pack and version and asks for confirmation before uninstalling it, with a warning that unused dependencies installed automatically may also be removed.
- **Fixed:** Switching worktrees during a running quest step requires confirmation even when the checkout is clean and no agent session is active.
- **Fixed:** On macOS, the daemon identifies local APFS by name so its startup and recovery locks do not depend on a numeric filesystem identifier.
- **Maintenance:** Regression tests protect command-specific CLI help for quest paging, ID resolution, activity, and transcript paging.
- **Maintenance:** Temporary GitHub Actions release artifacts expire after one day and are cleaned up after successful publication to reduce storage use; desktop CI skips the Rust cache download.

### Upgrade notes

- API clients should handle HTTP 409 for decisions on completed quests and omit a fact key to delete it in a replacement; explicit null is now stored in replacements and still deletes a key in a merge.
- Worktree-switch callers must confirm switches during a running step; broader upgrade compatibility is not established.
- If GitHub Actions artifact storage is still over quota, a repository owner must free space or raise the allowance before retrying the release workflow.

### References

[Full changes](https://github.com/Fbin243/arise/compare/v1.5.12...f4e42aa8eb7fa403332d99afde5d263f35757ac1)

#### Commits

- [1673c5f](https://github.com/Fbin243/arise/commit/1673c5f73c5b581f8b08ce0069b4b93feae17252) fix(server): reject decisions on completed quests (#371)
- [98667f8](https://github.com/Fbin243/arise/commit/98667f8b5239bdaf13725615ab2d9ca6d1e9fa1d) fix(ci): repair main (11e2e05) (#375)
- [155be6a](https://github.com/Fbin243/arise/commit/155be6a5a7931883e51c239bb527c89c8692a747) test(cli): cover named quest read help (#248) (#365)
- [5cfb0d2](https://github.com/Fbin243/arise/commit/5cfb0d24c95c576f0d63839d8c4dd7d5f0024b5e) #249 \[Dashboard\] Completed quests still offer Stop with no effect (#369)
- [75699cc](https://github.com/Fbin243/arise/commit/75699cc5c0b48818f7c04482611b98232e46163f) #347 \[Dashboard\] Saving facts deletes untouched null values (#363)
- [8ac2a57](https://github.com/Fbin243/arise/commit/8ac2a574c908bbf3d430b67aea55f0c82056d7d6) #340 \[Dashboard\] Remove uninstalls a pack without confirmation (#359)
- [4e69822](https://github.com/Fbin243/arise/commit/4e698222abb62029074a3253f83afefe807bfe26) #319 \[Daemon\] Worktree switch skips confirmation during scripts (#353)
- [f4e42aa](https://github.com/Fbin243/arise/commit/f4e42aa8eb7fa403332d99afde5d263f35757ac1) #250 \[Dashboard\] New quest does nothing from the Sessions tab (#376)

#### Issues

- [#248](https://github.com/Fbin243/arise/issues/248) \[CLI\] Quest read commands show the wrong help
- [#249](https://github.com/Fbin243/arise/issues/249) \[Dashboard\] Completed quests still offer Stop with no effect
- [#250](https://github.com/Fbin243/arise/issues/250) \[Dashboard\] New quest does nothing from the Sessions tab
- [#255](https://github.com/Fbin243/arise/issues/255) \[Daemon\] Repeating a completed approval returns HTTP 500
- [#319](https://github.com/Fbin243/arise/issues/319) \[Daemon\] Worktree switch skips confirmation during scripts
- [#340](https://github.com/Fbin243/arise/issues/340) \[Dashboard\] Remove uninstalls a pack without confirmation
- [#347](https://github.com/Fbin243/arise/issues/347) \[Dashboard\] Saving facts deletes untouched null values

#### Pull requests

- [#353](https://github.com/Fbin243/arise/pull/353) #319 \[Daemon\] Worktree switch skips confirmation during scripts
- [#359](https://github.com/Fbin243/arise/pull/359) #340 \[Dashboard\] Remove uninstalls a pack without confirmation
- [#363](https://github.com/Fbin243/arise/pull/363) #347 \[Dashboard\] Saving facts deletes untouched null values
- [#365](https://github.com/Fbin243/arise/pull/365) #248 \[CLI\] Quest read commands show the wrong help
- [#369](https://github.com/Fbin243/arise/pull/369) #249 \[Dashboard\] Completed quests still offer Stop with no effect
- [#371](https://github.com/Fbin243/arise/pull/371) #255 \[Daemon\] Repeating a completed approval returns HTTP 500
- [#375](https://github.com/Fbin243/arise/pull/375) fix(ci): repair main (11e2e05)
- [#376](https://github.com/Fbin243/arise/pull/376) #250 \[Dashboard\] New quest does nothing from the Sessions tab

## [1.5.12] - 2026-12-06

### Summary

The support-triage sample gives its personal-data masking script more time to finish. Guardrail errors now identify timeouts and report the configured limit without exposing script output.

### Highlights

- **Fixed:** Raised the support-triage sample’s masking timeout from 10 to 30 seconds so slower runs have more time to mask email addresses and phone numbers before prompts reach the model.
- **Improved:** Guardrail timeouts now name the guardrail and show its time limit instead of reporting a missing decision, while keeping script output private.

### Upgrade notes

- If you use a local copy of the sample masking guardrail, set its timeout to 30 seconds to adopt the new limit.
- Compatibility beyond the documented timeout changes has not been established.

### References

[Full changes](https://github.com/Fbin243/arise/compare/v1.5.11...ad9a0145594cf6b058ac0d257d3aa594c43acf6b)

#### Commits

- [ad9a014](https://github.com/Fbin243/arise/commit/ad9a0145594cf6b058ac0d257d3aa594c43acf6b) chore(quest): fix main CI (#368)

#### Issues

- No linked issues.

#### Pull requests

- [#368](https://github.com/Fbin243/arise/pull/368) fix(ci): repair main (7e9f179)

## [1.5.11] - 2026-12-06

### Summary

Arise protects newer Config and quest fact edits and prevents Undo from restoring files into the wrong checkout. A bad timezone no longer breaks the cron list, and registered projects keep the user packs they depend on.

### Highlights

- **Fixed:** Config rejects stale user and project YAML saves, keeping both your draft and the newer file. You can reload from disk or confirm a replacement.
- **Fixed:** The dashboard saves only the top-level quest facts you edit, preserving concurrent changes to other keys. Rejected fact edits leave all facts unchanged; reserved keys return HTTP 400 and name the key.
- **Fixed:** Undo checks the original worktree and branch or detached commit before restoring files. If the checkout differs, you can switch back and retry.
- **Fixed:** Cron rejects invalid timezones before saving and skips affected jobs already on disk, so valid jobs and their upcoming runs stay visible.
- **Fixed:** Pack removal and automatic cleanup protect user packs that registered projects still need. A blocked removal names the dependents; force still bypasses the check.
- **Documentation:** A reproducible dashboard build diagnostic measures the JavaScript loaded initially for Quests and identifies the Config page as a candidate for deferred loading.
- **Maintenance:** Installer, compiled onboarding, and registry tests handle slow subprocesses with bounded timeouts, clearer failure output, and smaller test cases.

### Upgrade notes

- Older restore points without checkout identity require manual recovery from the Git ref shown by Undo.
- Correct invalid timezones in existing cron jobs to bring them back into the list; concurrent edits to the same top-level quest fact can still overwrite one another.
- Raw Config API writes need to include the expected revision to get stale-save protection; broader upgrade compatibility has not been established.

### References

[Full changes](https://github.com/Fbin243/arise/compare/v1.5.1...94d6d0cb21b70c14e76666ecb54bd80283b2e1ae)

#### Commits

- [698d374](https://github.com/Fbin243/arise/commit/698d3749cd7d47028c539b89262491b1f359bf84) #331 \[Dashboard\] Measure JavaScript needed to open Quests (#354)
- [6dbf67c](https://github.com/Fbin243/arise/commit/6dbf67c0855882fe51fcfae4a3c7c9af8d727bdf) chore(quest): fix main CI (#356)
- [6509acb](https://github.com/Fbin243/arise/commit/6509acba693e0833040360a9bd2f3533c05a6e9d) fix(cron): reject invalid timezones before saving (#357)
- [d39cdea](https://github.com/Fbin243/arise/commit/d39cdeac66aeecb415d363ed33d50c068ad310fd) #318 \[Daemon\] Undo overwrites files in a different worktree (#355)
- [8058090](https://github.com/Fbin243/arise/commit/8058090491fe74224a430f160b48290921e5ebdd) #339 \[Daemon\] Removing a user pack can break project dependencies (#358)
- [51b94df](https://github.com/Fbin243/arise/commit/51b94df3a4835cdde4339add6092b2df4da8fdfd) #332 \[Dashboard\] Saving a stale Config draft overwrites newer YAML (#360)
- [500be60](https://github.com/Fbin243/arise/commit/500be60c860edd21fb29072fbf7c134de67da008) fix(quests): make fact edits atomic (#361)
- [6274b72](https://github.com/Fbin243/arise/commit/6274b7267bdd931dca61d8ae6944b5c0f5589ed7) fix(dashboard): preserve concurrent quest facts on save (#362)
- [b06c237](https://github.com/Fbin243/arise/commit/b06c237f0f494b4b1fab89b9842d6451af5dc93b) chore(quest): fix main CI (#366)
- [94d6d0c](https://github.com/Fbin243/arise/commit/94d6d0cb21b70c14e76666ecb54bd80283b2e1ae) chore(quest): fix main CI (#367)

#### Issues

- [#318](https://github.com/Fbin243/arise/issues/318) \[Daemon\] Undo overwrites files in a different worktree
- [#325](https://github.com/Fbin243/arise/issues/325) \[Daemon\] An invalid timezone breaks the entire cron list
- [#331](https://github.com/Fbin243/arise/issues/331) \[Dashboard\] Measure JavaScript needed to open Quests
- [#332](https://github.com/Fbin243/arise/issues/332) \[Dashboard\] Saving a stale Config draft overwrites newer YAML
- [#339](https://github.com/Fbin243/arise/issues/339) \[Daemon\] Removing a user pack can break project dependencies
- [#345](https://github.com/Fbin243/arise/issues/345) \[Daemon\] Rejected quest fact edits still write earlier keys
- [#346](https://github.com/Fbin243/arise/issues/346) \[Dashboard\] Saving quest facts deletes newer changes

#### Pull requests

- [#354](https://github.com/Fbin243/arise/pull/354) #331 \[Dashboard\] Measure JavaScript needed to open Quests
- [#355](https://github.com/Fbin243/arise/pull/355) #318 \[Daemon\] Undo overwrites files in a different worktree
- [#356](https://github.com/Fbin243/arise/pull/356) fix(ci): repair main (d3a0a7e)
- [#357](https://github.com/Fbin243/arise/pull/357) #325 \[Daemon\] An invalid timezone breaks the entire cron list
- [#358](https://github.com/Fbin243/arise/pull/358) #339 \[Daemon\] Removing a user pack can break project dependencies
- [#360](https://github.com/Fbin243/arise/pull/360) #332 \[Dashboard\] Saving a stale Config draft overwrites newer YAML
- [#361](https://github.com/Fbin243/arise/pull/361) #345 \[Daemon\] Rejected quest fact edits still write earlier keys
- [#362](https://github.com/Fbin243/arise/pull/362) #346 \[Dashboard\] Saving quest facts deletes newer changes
- [#366](https://github.com/Fbin243/arise/pull/366) fix(ci): repair main (500be60)
- [#367](https://github.com/Fbin243/arise/pull/367) fix(ci): repair main (b06c237)

## [1.5.1] - 2026-12-06

### Summary

The dashboard can open quests directly from Cron watch instances, and pack tests can verify what happens before and after approval. The daemon now returns clearer errors for unknown API routes and missing repository paths.

### Highlights

- **Fixed:** Unknown GET routes under /api/ return a JSON 404 instead of a successful dashboard response, so clients can detect invalid endpoints.
- **Added:** Pack tests can check quest state and service requests between actions, so authors can verify that work waits for approval and resumes after it.
- **Fixed:** Open a quest by clicking its title on a Cron watch instance. If the title is unavailable, the watch still shows the quest ID as plain text.
- **Fixed:** Repository registration now rejects paths that do not exist, giving API and CLI users an immediate error instead of accepting an unusable path.

### Upgrade notes

- Clients that relied on HTTP 200 for unknown GET routes under /api/ must handle JSON 404 responses; repository registration now requires an existing path and returns HTTP 400 if it is missing.
- Pack checkpoint request counts are cumulative from the start of the scenario, and prompt and load-problem checks still belong in the final expectations.
- Broader compatibility and migration impact are not established.

### References

[Full changes](https://github.com/Fbin243/arise/compare/v1.4.48...06fa82c84da17c3d674fe4d2ca6a7094d4658894)

#### Commits

- [5a7a6a6](https://github.com/Fbin243/arise/commit/5a7a6a63aea4b0ab3d7d173c938905ee57b0db94) #231 \[Daemon\] Unknown API GET paths return the dashboard as HTTP 200 (#306)
- [520cb7d](https://github.com/Fbin243/arise/commit/520cb7de329cfe7ce86497e62ab2ac01ce82fdbe) feat(packs): add scenario checkpoints (#337)
- [3ef69d7](https://github.com/Fbin243/arise/commit/3ef69d72c20216f7d66a20f6c69a0ceae7b43b0d) fix(dashboard): link Cron watches to their quests (#344)
- [06fa82c](https://github.com/Fbin243/arise/commit/06fa82c84da17c3d674fe4d2ca6a7094d4658894) fix(server): reject missing repository paths at registration (#310)

#### Issues

- [#231](https://github.com/Fbin243/arise/issues/231) \[Daemon\] Unknown API GET paths return the dashboard as HTTP 200
- [#235](https://github.com/Fbin243/arise/issues/235) \[Daemon\] Repository registration accepts nonexistent paths
- [#329](https://github.com/Fbin243/arise/issues/329) \[CLI\] Verify approval boundaries in pack tests
- [#330](https://github.com/Fbin243/arise/issues/330) \[Dashboard\] Open a quest from its watch instance

#### Pull requests

- [#306](https://github.com/Fbin243/arise/pull/306) #231 \[Daemon\] Unknown API GET paths return the dashboard as HTTP 200
- [#310](https://github.com/Fbin243/arise/pull/310) #235 \[Daemon\] Repository registration accepts nonexistent paths
- [#337](https://github.com/Fbin243/arise/pull/337) #329 \[CLI\] Verify approval boundaries in pack tests
- [#344](https://github.com/Fbin243/arise/pull/344) #330 \[Dashboard\] Open a quest from its watch instance

## [1.4.48] - 2026-12-05

### Changed

- fix(ci): repair main (f2c509f) (#323)

## [1.4.47] - 2026-12-05

### Changed

- fix(ci): harden subprocess tests for release verification (#317)
- fix(server): return 404 for missing quest activity (#314)

## [1.4.45] - 2026-12-05

### Changed

- #230 [Dashboard] Tab moves focus behind the open Doctor dialog (#307)
- docs(integrations): document explicit CLI scopes (#308)
- #213 [CLI] Help prints nothing when JSON mode is enabled (#293)
- #229 [CLI] Facts silently drops all but the last --set (#302)
- fix(server): reject unknown integration IDs before PATCH writes (#300)

## [1.4.40] - 2026-12-05

### Changed

- fix(server): reject mixed config update forms (#295)
- fix(server): return 404 for unknown request repositories (#294)
- fix(server): return 400 for malformed JSON (#289)

## [1.4.37] - 2026-12-05

### Changed

- #210 [CLI] Quest request options silently drop planning flags (#278)
- fix(server): recover verified stale startup guards (#288)
- fix(cli): validate registry get scope (#287)
- #211 [CLI] Quest treats prompts after -- as subcommands (#279)

## [1.4.33] - 2026-12-05

### Changed

- Release artifact transfers retry once with a ten-minute limit per attempt and avoid recompressing already-compressed archives; persistent failures still block publication.
- Release verification fetches only the tag commit and `main` history instead of every branch, removing about three minutes of checkout from each release.
- Pristine databases initialize in a single atomic transaction instead of separately committing every historical migration; existing databases retain per-migration commits and backups.

## [1.4.26] - 2026-12-05

### Changed

- #246 [CLI] Stop without a quest ID halts every project (#260)
- fix(release): run macOS builds on hosted runners (#259)
- #199 [Dashboard] Health checks are unavailable at mobile width (#241)

## [1.4.23] - 2026-12-05

### Changed

- chore(quest): fix main CI (#251)
- #226 [CLI] Facts --replace deletes facts without a file (#245)

## [1.4.21] - 2026-12-05

### Changed

- chore(quest): fix main CI (#244)

## [1.4.20] - 2026-12-05

### Changed

- fix(dashboard): stop retrying missing quest details (#242)
- fix(server): return 404 for missing quest controls (#240)
- #197 [Daemon] Stopping a running quest marks it blocked (#239)
- fix(dashboard): submit quests with the selected repository ID (#238)
- #227 [Dashboard] Leaving Config silently discards unsaved YAML (#237)
- fix(dashboard): confirm stopping a quest from its detail (#233)
- #216 [Dashboard] Quest submission clears the next draft (#228)

## [1.4.13] - 2026-12-05

### Changed

- fix(release): serialize self-hosted macOS build jobs (#222)
- #182 [Dashboard] Quest Events overflow the mobile viewport (#194)

## [1.4.11] - 2026-12-05

### Changed

- fix(release): size macOS disk images from staged payload (#215)
- #185 [CLI] Quest submit help advertises an invalid invocation (#195)
- #181 [Dashboard] Stop all takes effect on a single click (#193)

## [1.4.8] - 2026-12-05

### Fixed

- Claude Code account preparation waits for the runtime's Claude integration and external login method before registering the account, preventing cold-start HTTP 404 failures. Readiness has a deadline; unrelated errors and external registration mutations are not retried.
- Time a quest spends blocked waiting for a human no longer counts toward its `maxMinutes` limit, so retrying a quest that waited a long time for an answer runs its step instead of being blocked again with "quest time limit reached". Running time still counts.

## [1.4.1] - 2026-12-04

### Fixed

- The release checksums job allows 30 minutes instead of 15 for artifact download, inventory validation, signing and checksum generation. All validation and signing gates remain required. This retries publication after the unpublished v1.4.0 run exhausted its artifact-download time budget; the v1.4.0 tag is unchanged.

## [1.4.0] - 2026-12-04

### Added

- Quest workdir viewer with a compact right-hand explorer and resizable inline file pane alongside the quest, unified and split diffs, file and hunk restore with snapshot undo, saved-step comparisons, retained-branch inspection, line comments sent to the agent, patch download and editor links.

- Quest pull requests include a test evidence section: a verification table with the duration and a collapsible output tail of every command, the implementer's notes from `.arise-evidence/evidence.md`, and screenshots pushed to the `arise-evidence` branch. The `.arise-evidence` folder is never committed, and the pull request step parks the quest for a human when the notes are missing.
- Dashboard shows a 30 second toast with a link to the quest when a quest waits for approval or action, or makes no progress for 10 minutes.
- Live log tool input and output render as formatted blocks: JSON is pretty-printed, code and shell commands get syntax highlighting by language, diffs are colored and plain text stays plain. Code fences in agent messages are highlighted too.
- The same formatting applies across the dashboard: step output, event details, trigger actions and route inputs (YAML), extension trust diffs, provider commands, test panel output and guardrail decisions.
- Dashboard YAML, JSON and Markdown editors (config, registry, step YAML, guardrails, facts, integrations, packs, JSON fields, webhook payloads and data import) use CodeMirror with line numbers and syntax highlighting, loaded only on pages that show an editor.
- Dashboard keymap: an action can have several keys. Ctrl+O and Ctrl+I go back and forward alongside Shift+H and Shift+L, and Preferences > Keymap adds, removes and resets keys per action. Holding a movement key (j, k, h, l, Shift+H, Shift+L, Ctrl+O, Ctrl+I, Ctrl+D, Ctrl+U, Shift+Left, Shift+Right) repeats it; other keys fire once.

### Changed

- Quest logs are reorganized: each turn has a sticky header showing what started it (step, prompt, resume or a finished background job), background shell results show as job rows with their exit code instead of prompts, commands sent to the background get a live job chip, prompts and reasoning collapse to a one-line preview, running tools no longer open and close by themselves, new entries append without shifting the view, and the prompt label is violet.
- Dashboard code blocks and workdir diffs use lazy Shiki highlighting with light and dark themes, bounded tokenization and searchable plain-text fallbacks.

- The quest board has no pagination: each column shows its 10 newest quests and a Show more button under the column adds 10 at a time. Page find still reveals a hidden quest.
- Quest lanes are `needs_you`, `working`, `waiting` and `done`. The `ready` lane is removed: an approved pull request with green CI shows as `mergeable` in Waiting. The `cleared` lane and status are renamed to `done`, and "Quest cleared" reads "Quest done" in the CLI, dashboard and channels. Status hints with lane `ready` or `cleared` are ignored.
- Paginated lists use `react-paginate` with Arise's theme, focus indicators and keyboard shortcuts. They show the first two and last two pages around the highlighted current page, with `…` between, and a Go to page field when there are more than five pages.
- Dashboard keyboard shortcuts are now called the keymap. Saved shortcut overrides move to the keymap automatically; Cmd+K and Cmd+F are extra keys of the palette and page find actions instead of separate actions.

### Fixed

- Quest log controls stay inside their pane and below notifications. Native scrollbars remain hidden while custom indicators keep normal scrolling. Transcript prose matches its header typography, and timeline rows distinguish missing costs from recorded zero and retain sub-cent costs.
- A new GitHub CI completion on the same pull request head wakes a waiting quest. Older completions of the currently required checks do not wake it, even after a daemon restart. Outcomes without a check-run identity still use the per-head fallback.
- Steering a quest aborts the running agent turn and re-prompts the same session with the new instructions instead of being lost.
- Go to step works while a step is running: it stops the current work, resets to the target step and continues with the given guidance.
- Live log rows and turns the user opened stay open when new logs arrive.
- Dashboard prompt inputs (steer, resume, skip, go to step) are multiline text areas; Ctrl/Cmd+Enter sends.
- The quest events "Show more events" button sits above the older events, like "Show more logs".

## [1.3.1] - 2026-12-03

### Fixed

- OpenCode quota failures that carry the HTTP status only in the response body now switch to another provider account and continue the step instead of pausing the quest.
- The compiled fixture daemon in the release verify job gets 25 seconds to become ready, so a loaded runner no longer fails the release.
- The OpenCode version check at server launch waits up to 15 seconds instead of 5, so a slow cold start no longer fails the launch.

### Changed

- Dashboard refreshes registry, config and cron live without refetching (#98).
- Dashboard renders the plan shown for approval as Markdown (#114).

## [1.3.0] - 2026-12-03

### Added

- OpenCode agents can use skills and tools they were not explicitly granted (#150).
- DCP context limits are configurable per model (#109).
- The daemon reloads `~/.arise` registry files when they are edited on disk (#138).
- Long step output is written to quest files instead of being dropped (#113).
- Live log shows agent reasoning, colors failed tools and shows a typing indicator for running tools (#94, #105).

### Changed

- Dashboard forms use one Save and one check button (#102); version and upgrade merge into one header button (#96); the skills list is compact (#101).
- The Quests page caches longer and relies on SSE (#99).
- The CLI no longer asks for interactive approval on every command.

### Fixed

- Step watch `quest.advance` runs, so quests no longer wait forever (#137).
- claude-agent connect/external no longer returns 404 (#83).
- Quest detail live log auto-scrolls to the latest entry (#84) and reveals grouped logs in anchored batches.
- The CLI approval prompt no longer prints "Cannot call write after a stream was destroyed" (#90).

## [1.2.0] - 2026-12-01

### Added

- Agent steps accept `with.session`: `new` starts a fresh conversation, any other name shares a named conversation between steps.

### Changed

- Agents reuse one conversation per quest by default, including read-only agents, so later steps, loops, retries and resumes keep their context.

### Fixed

- Resuming a paused or interrupted agent step continues the same session instead of opening a new one; the session id is saved as soon as the runtime reports it.

## [1.1.0] - 2026-12-01

First signed bootstrap release, **prepared, not released**, for private distribution. The operator approved a tag-only `release-signing` Environment with no required reviewers. Eligible tags can sign automatically without human Environment approval after other workflow gates pass; this risk is explicitly accepted. Environment-scoped signing metadata and secret upload are operator-confirmed, but no signing, dry run, tag or publication has occurred. Signed-manifest verification and compiled public-pin validation remain unchanged; branch deployments and manual-signing bypasses are not approved.

After publication, install v1.1.0 directly through an independently authenticated channel as an explicit operator action. Older binaries with empty trust sets cannot authenticate this release automatically; downloading a target that contains a public pin does not establish trust in that target.

### Added

- `requires.integrations` in pack manifests. An unknown integration blocks installation, an inactive one warns, and `pack verify` reports it.
- `GET /api/integrations` returns the bundled `pack`, `enabledBy`, `conflicts` and `dependents`; pack views carry `warnings`.
- Dashboard Extensions tab replacing Integrations and Packs, with `g x`; old `#/integrations` and `#/packs` links redirect.
- Reviewed daemon upgrade operations through the authenticated API, CLI, MCP and dashboard, with signed manifest inspection, exact-input consent, backup, maintenance and rollback boundaries.

### Security

- Compile the dedicated production Ed25519 public pin `arise-release-20261201T033543212Z`. Release signing requires matching protected environment metadata and the separately retained private key; fixture keys remain untrusted.
- Signed releases include `upgrade-manifest.json` and its detached signature alongside checksums. Manifest signatures authenticate CLI archive and binary digests only when verified against an independently trusted pin; they do not replace initial bootstrap authentication or macOS publisher signing.

### Changed

- Repository policy now uses `bun run forbidden-paths` and `bun run forbidden-paths:history` instead of the custom private-pattern denylist commands. Private pattern files, environment configuration and content-scan release status are no longer required. Built-in forbidden-path checks and historical-path protection remain; they are not content or secret scans. Existing security review, checksum, audit, signing and public-release requirements are unchanged. Earlier release evidence and limitations below describe the policy at that time.
- **BREAKING:** script protocol 1 is removed. `uses: script` steps and file-declared actions always use the unified envelope, outcomes (including `halt`) and result fields, gated by `requires`; `with.protocol` and the manifest `protocol` key are now validation errors, and `arise script test --protocol`, `SCRIPT_PROTOCOLS`, `ScriptProtocol` and `ScriptCall.protocol` are gone. `SCRIPT_OUTCOMES_V2` is renamed `SCRIPT_OUTCOMES`. Every script kind (cron, webhook, notify, watch, guardrail, route too) now receives `protocol: 2` on stdin and `ARISE_PROTOCOL=2`. Scripts that relied on the old step envelope, on text output failing a named action or on `halt` being rejected must be updated.
- The integration owns the enabled state of its bundled pack. `PUT /api/packs/:owner/:name/settings` returns `409` for `enabled` on a bundled pack, and `PATCH /api/integrations/:id` removes a stale `packs.<id>.enabled`. A deprecated pack-level override is still honoured and reported as a conflict.
- `arise pack verify` prints `FAILED` instead of `MODIFIED` for failing packs, because integration problems are reported too.

### Fixed

- A `packs.<id>` entry that only sets `config` no longer re-enables a disabled integration.

### Known limitations

- v1.1.0 is the initial trust bootstrap, not evidence of a production old-to-new automatic upgrade. Source installs cannot apply upgrades. A subsequent signed target and isolated acceptance matrix require separate authorization.
- Full exact-revision CI, desktop checks and mandatory release artifact gates must pass before merge/tag/publication. The public pin alone does not establish protected GitHub environment provisioning or successful artifact signing.
- Default assets remain Darwin arm64 and x64 CLI archives and the Apple silicon DMG, plus signed upgrade metadata and `SHA256SUMS`. Linux artifacts remain opt-in; native Intel CLI, clean-machine GUI installation, old-database migration, live-agent recovery and real-work soak remain unverified.
- macOS artifacts remain ad-hoc signed, not publisher-signed or notarized. Private builds have no provenance attestations, cosign signatures or SBOMs. Forbidden-path checks are not content or secret scans; public-release requirements remain unchanged.

## [1.0.0] - 2026-11-27

First non-prerelease version, distributed through the private repository. Default assets are Darwin arm64 and x64 CLI archives, the Apple silicon macOS DMG and `SHA256SUMS`. Linux artifacts remain opt-in; no Intel DMG is produced.

### Added

- Saved provider account profiles, account labels, usage displays and an opt-in automatic account switch within the same provider. Automatic switching is disabled by default; Claude account selection applies only to new sessions.
- Global account and diagnostic panels, list search and keyboard navigation, reusable motion and icon tooltips, and refreshed desktop and tray icons.

### Changed

- Dashboard configuration editing preserves unrelated YAML content.
- Package, CLI and desktop versions are synchronized at `1.0.0`. Configuration format and SDK API remain at version 1.

### Known limitations

- macOS artifacts are ad-hoc signed, not publisher-signed or notarized. Private releases have no provenance attestations, cosign signatures or SBOMs.
- Clean-machine GUI installation, native Intel CLI validation, old-database migration, live-agent recovery and a 3–7-day real-work soak remain unverified. This version does not establish public-release readiness or bug-free autonomous operation.
- Real denylist patterns are not configured locally or in CI. Forbidden-path checks still run; no content or full-history scan is claimed. Public distribution remains blocked on the existing security and release gates.

## [1.0.0-rc.3] - 2026-11-26

Private release candidate. The default release is Mac-only: two Darwin CLI tarballs, the Apple silicon DMG and `SHA256SUMS`. GUI/clean-machine testing, real-work soak and public/security acceptance remain unverified.

### Changed

- Future desktop releases omit the Intel macOS DMG to reduce hosted-runner usage. Apple silicon macOS remains enabled and Linux desktop bundles remain available by opt-in; Intel CLI archives are still cross-compiled on Apple silicon. Published assets are unchanged.
- CI and Mac release jobs default to the private Apple silicon self-hosted runner. Linux builds and validation, including Linux x64 artifacts, are temporarily opt-in rather than removed; default releases contain both Darwin CLI archives, the Apple silicon DMG and checksums. Repository variables can restore Linux work and hosted Mac runners.
- Local Linux Docker builds are build tooling, not application distribution. Emulated builds and checksums do not establish native Linux runtime acceptance; Intel CLI cross-compilation does not establish native Intel validation.

## [1.0.0-rc.2] - 2026-11-26

### Fixed

- Debian release-candidate packages now use control versions such as `1.0.0~rc.2`, which sort before stable releases. App versions, tags and filenames retain SemVer (`1.0.0-rc.2`). Existing RC1 Debian installs need a [one-time transition](https://github.com/Fbin243/arise/blob/v1.0.0-rc.2/docs/desktop.md#debian-release-candidate-upgrades); published RC1 assets remain unchanged.

## [1.0.0-rc.1] - 2026-11-26

First private release candidate, published on 2026-11-26. Product numbering starts at 1 for the configuration format, the SDK API and packs; this is not a public or stable release.

The private release includes four CLI archives, two macOS DMGs, Linux x64 AppImage/deb bundles and `SHA256SUMS`. All eight artifact checksums were verified; checksums provide integrity, not publisher authentication.

Content denylist patterns were unavailable: forbidden-path checks remain required, but no content-scan pass is claimed. Real-pattern content and full-history scans remain mandatory before making the repository public. Private builds omit provenance attestations; no cosign signatures or SBOMs are provided. Clean-machine desktop interaction, GUI latency, a numeric dashboard-size budget and RC soak remain unverified. The release workflow requires builds, checksums and extracted-sidecar smoke before publication; headless smoke does not verify GUI installation.

The published RC1 Debian control version `1.0.0-rc.1` sorts above stable `1.0.0`. Future packaging is corrected, but existing RC1 installs need the [one-time transition](https://github.com/Fbin243/arise/blob/b3b5ffb2543aa034502791f7a2ba4f1cc9d3af4f/docs/desktop.md#debian-release-candidate-upgrades); the published RC1 tag and assets are unchanged. See [Release validation](https://github.com/Fbin243/arise/blob/main/docs/release-checklist.md) for current status and remaining checks.

### Breaking changes

- Every new request goes through `POST /api/requests` and `routes:`. `POST /api/quests` is removed (`prompt` is now `text`, `source` is required), `config.pipeline` is removed (the key is rejected; add `routes:` with a final `else: reject`), and `pipeline.start` without `pipeline` is routed. With no routes, a request is rejected with the list of available pipelines. `arise init` writes starter routes.
- Quests still running on a pipeline that no longer exists (for example the removed `intake`) are terminated at startup or when a wait resolves, with reason `pipeline "intake" no longer exists`.
- The `router.mode` fact is gone; pass `mode: "{{ event.mode }}"` in the route's `with`. Project routes are evaluated before user routes.
- The built-in `intake` pipeline is now `router`, and the `general` pipeline moved to `examples/`.
- Reset public numbering to 1: `configVersion` is optional (omitted means 1), other values are rejected, SDK `API_VERSION` is 1, and packs must support API 1 (`arise: ">=1.0 <2"`). Change existing configuration markers to 1 or remove them. Database migration numbering is unchanged.
- Configuration is strict in every layer, with or without the existing `configVersion: 1` marker. Unsupported keys fail validation with replacement hints instead of being normalized or ignored.
- Removed the compatibility layer: automatic configuration migration (`migrate-config`), configuration deprecation warnings and the `deprecations` field of registry validation responses.
- Bots are now agents and notifiers are now channels, in configuration, the registry, the API, the SDK (`defineChannel`) and the dashboard.
- Removed the quest HTTP routes `approve`, `reject`, `answer`, `feedback`, `steer`, `resume` and `retry`. Use `POST /api/quests/:id/signal` (`decide`, `message`, `resume`, `stop`) or restart; the CLI and MCP convenience commands remain.
- Webhook ingress moved to its own listener (`ARISE_WEBHOOK_PORT`, default `ARISE_PORT + 1`) that exposes only `GET /health` and `POST /hooks/:id`.
- Every `/api/*` route and event stream requires a bearer token or a dashboard session; only `GET /api/health` is public. API clients must send the token from `ARISE_API_TOKEN` or `$ARISE_HOME/state/api-token`.
- The tunnel is off by default. Set `ARISE_TUNNEL=quick` to start cloudflared; it exposes only the webhook listener.
- Event expressions and webhook payloads share one context: `body`, `headers`, `query` and `repo`.
- OpenCode agents run on a private, isolated OpenCode server with enforced per-agent permissions. Your personal OpenCode configuration, skills, plugins and logins are no longer read; run `arise login` or export provider variables for the daemon.
- Script outcomes, API step statuses, loop counters and graph edges use `revise`, not `changes`. Stored step projections remain compatible at the API boundary.
- Git templates expose only `quest.branch`; core `quest.ref` remains available. Channel payloads expose `ref` without a duplicate `branch`.
- Channel event filters match exact event names; use `quest.completed` and `quest.blocked` instead of completion/blocking aliases. `cleared` remains display vocabulary.
- Session operations require a recorded runtime owner; the default-runtime fallback for older sessions is removed.
- The built-in `code` agents have neutral display names (`planner`, `implementer`, `researcher`, `reviewer`, `ci-fixer`) and no `aliases`. The former names no longer resolve in config overrides, `then` actions or scripts; use the agent ids.
- The SDK public types use zod 4; plugins must depend on `zod` ^4.

### Added

- Routes: ordered `routes:` rules that choose a pipeline for a request, a built-in `router` pipeline, `arise route test` and `POST /api/routes/test` for dry runs, and a Routes page in the dashboard.
- Quest controls in the CLI, MCP server and API: `decide`, `message` and `restart`.
- Packs with namespaced layers, a lockfile and an install-time trust review.
- Configurable bind host (`ARISE_HOST`), a `Host` allowlist (`ARISE_ALLOWED_HOSTS`) and dashboard sessions that expire after 12 hours and on logout.
- A consistent SQLite backup beside the database before pending migrations; a database newer than the application is refused.
- Repository OpenCode guidance (`AGENTS.md`, `.claude/`, `.opencode/`, `opencode.json`) is loaded inside quest worktrees, with a warning for such files above the repository root.
- Pricing for the `llm` runtime.
- The `quest.completed` event payload carries `pipeline` and `labels` (additive), so a trigger can `match` on them.
- `arise script test --kind route`.
- A desktop app for macOS and Linux (Tauri, unsigned) that starts or attaches to the daemon, signs in without a link and keeps a tray icon with Open Dashboard, Open in Browser, Restart daemon, Open logs and Quit. It is additional: the daemon still serves the dashboard at `http://127.0.0.1:7777` for any browser. See [Desktop app](https://github.com/Fbin243/arise/blob/v1.0.0-rc.1/docs/desktop.md).
- A release workflow: a version tag builds CLI tarballs for macOS and Linux (arm64 and x64), desktop bundles (`.dmg`, AppImage, `.deb`) and `SHA256SUMS`, and publishes a GitHub release. Public-repository builds generate provenance attestations; private builds explicitly skip them. `bun scripts/release.ts bump <version>` synchronizes package, Bun lockfile and desktop versions; `verify-tag <tag>` checks package and desktop versions against the tag.
- `scripts/install.sh` installs the CLI from a release after verifying its checksum.
- Apache-2.0 license, `NOTICE`, `SECURITY.md` with a threat model, `CONTRIBUTING.md` and issue and pull request templates.
- `bun run denylist:history` to scan the whole Git history before a repository is made public.

### Changed

- Dependencies: zod 4, replacing `zod-to-json-schema` with `z.toJSONSchema`.
- The dependency audit is a blocking CI step.
- Coverage floors are fixed per package: core 80, sdk 90, every other package 60. Lint, type and architecture rules are enforced as errors.

### Fixed

- The built-in `github.merge` is idempotent: re-running it for an already merged pull request succeeds without merging again.
- Quest timers claimed before a pause ends are rescheduled, and in-flight work drains before the store closes on shutdown.
- The `llm` runtime aborts the upstream request when a step is cancelled.
- The compiled daemon restarts correctly.
- Token verification honours the configured header.

### Security

- Constant-time bearer token comparison, CSRF protection for cookie sessions, DNS rebinding protection through the `Host` allowlist, and refusal to bind beyond loopback without an explicit `ARISE_API_TOKEN`. See [SECURITY.md](https://github.com/Fbin243/arise/blob/v1.0.0-rc.1/SECURITY.md).
