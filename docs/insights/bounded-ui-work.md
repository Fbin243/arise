# Keep interactive work bounded

Use this guide when changing dashboard forms, clocks, search, large lists, live
streams, graph gestures or transcript loading. A correct small-fixture test does
not prove that typing and scrolling remain responsive with real history.

## Failure pattern

A text field or one-second clock owned by a page can rerender every descendant.
Closed native `details` hide content visually but still mount their React
children. Polling then adds repeated parsing, sorting, normalization and layout
work. These costs compound even when React changes few actual DOM nodes.

Removing `useEffect` indiscriminately does not fix this. Identify which state
update triggers work, which components consume it, and how much data each update
processes.

## Bound each kind of work

### State and clocks

Keep input drafts, pending mutations and clocks near their consumers. Memoize
expensive children only when their props and callbacks can remain stable.
Unmount an inactive route instead of keeping its list queries behind a detail
view. A clock for a card's age must not regroup the entire board.

Examples: [QuestDetail](../../packages/dashboard/src/pages/QuestDetail.tsx),
[QuestBoard](../../packages/dashboard/src/pages/QuestBoard.tsx) and
[QuestsPage](../../packages/dashboard/src/pages/QuestsPage.tsx).

### Hidden content and page search

Mount collapsed history only when needed. Window large histories and option
lists; preserve access to every loaded result through navigation or load-more
controls. Do not implement Cmd+F by mounting every row.

Register explicit safe text projections with
[usePaging](../../packages/dashboard/src/components/Pager.tsx) or
[useFindDocuments](../../packages/dashboard/src/page-find-index.ts). Index loaded
data independently of mounted DOM, reveal only the selected result's page or
window, and recover its actual DOM range for highlighting. Nested indexes must
own their ranges. Keep already loaded nested native content searchable.

Do not serialize arbitrary records into search text: hidden credentials,
password inputs and intentionally omitted reasoning must remain excluded.
Projections are pure functions of immutable item objects; replace an object when
its displayed fields change so cached projections are invalidated.

### Derived data and identity

Normalize and sort immutable source data once, not on every keystroke or
highlight change. Cache expensive formatting and unchanged search documents.
Bound caches or use weak keys so discarded source data can be collected.

Stable row identity is separate from position. A rolling log's index changes
when old entries leave the retention window. Repeated non-adjacent dropdown
groups also need distinct keys and label IDs.

Examples: [model price search](../../packages/dashboard/src/model-prices.ts),
[paging projections](../../packages/dashboard/src/paging-find.ts),
[Dropdown](../../packages/dashboard/src/components/Dropdown.tsx) and
[CommandPalette](../../packages/dashboard/src/components/CommandPalette.tsx).

### Streams and gestures

Batch bursts before updating React state. Preserve ordered retained log entries,
flush pending entries when pausing, and follow the tail only while the reader is
pinned to it. Keep retention limits separate from the number of mounted rows.

Transcript anchoring descends vertically ordered DOM children with binary search,
stopping at a `data-transcript-entry` row. Keep these layout containers in vertical
document order. A fixed left-margin hit test can select the enclosing turn instead
of an indented entry and miss growth earlier in that same turn.

The transcript regressions use a 10,000-entry loaded history with at most 30 mounted
anchors, plus 100- and 10,000-mounted-entry geometry fixtures with an 800 × 200
viewport. Anchor selection measures fewer than 20 entry rectangles and a growth
update fewer than 25, without selector scans or point hit tests. These Bun/Happy DOM
tests use deterministic nested geometry; they are functional and work-bound
evidence, not browser latency or native WebView responsiveness measurements.

Coalesce pointer and wheel transforms into animation frames. Functional updates
must accumulate against the latest pending transform. Keep static graph content
outside transform-only rerenders.

Examples: [frameBatch](../../packages/dashboard/src/frame-batch.ts),
[LogsPage](../../packages/dashboard/src/pages/LogsPage.tsx) and
[GraphView](../../packages/dashboard/src/components/GraphView.tsx).

### Editors and asynchronous search

Do not remount editors using a serialized configuration as their key. Preserve
dirty text across refetches; accept a new server value automatically only when
the draft is pristine or the server acknowledges that draft. Keep raw edits
from rebuilding unrelated graphs and field option catalogs.

Update search input immediately. Debounce backend requests, not the controlled
input, respect IME composition, and abort obsolete reads. Query keys must
separate old and new searches so late responses cannot replace current results.

Examples: [useJsonDraft](../../packages/dashboard/src/json-draft.ts),
[RegistryEditor](../../packages/dashboard/src/components/RegistryEditor.tsx) and
[SessionsPage](../../packages/dashboard/src/pages/SessionsPage.tsx).

### Freshness and upstream work

Use change-event ownership to invalidate affected query keys and coalesce
bursts. Reconcile after reconnects or malformed events. If a deleted child
record no longer identifies its owner, reconcile the relevant query family
rather than silently leaving stale UI.

Retain health, pending-question and fallback refresh behavior unless a reliable
replacement exists. React Query already pauses interval refetches in background
tabs by default; do not add redundant visibility listeners.

An HTTP ETag can save response transfer and client parsing while still doing all
upstream work before hashing. The
[transcript adapter](../../packages/adapters/src/runtime-opencode/transcript.ts)
therefore shares identical in-flight requests and limits message-history reads
to four concurrent sessions per adapter instance. It releases completed and
failed requests and fully resynchronizes on subsequent reads. It does not
assume session timestamps make tool history immutable.

## Regression and measurement protocol

Use fixtures and mocked HTTP, never live agent executions, to check:

- 10,000 loaded rows: bounded mounted rows, complete Cmd+F counts, selected-result
  reveal, highlights and restoration of the previous page after closing find.
- 10,000 options: bounded DOM, Home/End and held j/k, logical ARIA positions,
  repeated group names and correct selection.
- 2,000 streamed logs: one frame batch, existing 1,000-entry retention, stable
  identity, readable unpinned history and pause without losing pending entries.
- 1,000 graph nodes: transform bursts do not rebuild static node content;
  selection, focus reveal, pan, fit and zoom still work.
- Dirty editor refetches, failed saves, latest-payload saves, IME, cancellation,
  scoped event bursts, reconnects and transcript failures followed by recovery.

Start with
[performance boundary tests](../../packages/dashboard/src/performance-boundaries.test.tsx),
[page-find tests](../../packages/dashboard/src/components/PageFind.test.tsx),
[search navigation tests](../../packages/dashboard/src/components/search-navigation.test.tsx)
and
[transcript concurrency tests](../../packages/adapters/src/runtime-opencode/transcript-concurrency.test.ts).
Run the relevant regressions as well as `bun run check:fast` and the dashboard
build. Full CI and desktop gates remain required under the repository rules.

For performance evidence, record dataset size, viewport, runtime, intentional
typing delay, mounted nodes, React render durations, long tasks and request
counts. Measure initial load separately from typing, search, scroll and live
updates. A functional pass is not a latency measurement. Headless Chrome
measurements do not establish native Tauri/WebView performance; validate that
runtime separately before making a native responsiveness claim.
