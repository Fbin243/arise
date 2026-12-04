# Dashboard icon-only action review

Closes #100

Merge gate: require the full CI gates, including desktop checks, to pass on the exact reviewed PR revision before merge. Local smoke tests and this rendered evidence do not replace CI.

## Source audit

Inspected native buttons, shared wrappers, raw SVG and Lucide children, screen-reader-only labels, and conditional child and class branches throughout `packages/dashboard/src`. A `ghostButton` occurrence alone is not a migration candidate. The table lists the framed and implicitly styled icon-only controls standardized by this PR.

| Surface                              | Controls                                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Graph and DAG                        | Zoom out/in, fit, 100% reset, step edit/delete                                                                                                                        |
| Pagination                           | Previous and next page; numbered page buttons retained                                                                                                                |
| Registry and managed pages           | Back, create, edit, raw YAML/form mode, enable/disable, duplicate/delete, edit pipeline YAML, render, run and test connection                                         |
| Cron and watch                       | Enable/disable, start watch, run now, history, edit, back, create job, restart, reset state, runs, pause/stop, show/hide finished and cancel                          |
| Quests, step details and transcripts | Pause, resume/re-arise, restart, reject, stop, send, clear filters, step retry/skip/go-to/interrupt, transcript refresh, expand truncated transcript and event values |
| Webhooks and extensions              | Deliveries, pack/integration config, enable/disable, update, remove and trust cancel                                                                                  |
| Providers                            | Refresh providers/connection, check sign-in status, cancel sign-in, back and copy sign-in link                                                                        |
| Settings                             | Clear accent, export/load settings, reset shortcut/reset all, stepper increment/decrement/reset and style preview                                                     |
| Other actions                        | Copy channel route, retry empty state, edit/close facts, copy runtime information, customize/close shortcut help, create guardrail and delete key                     |

Editor save/validate, registry new/expand, page find and the shared close button already use explicit specialized markup. They retain shared styling. Visible text actions, text-labeled loading states, cards and panel borders remain out of scope. The old descendant-based CSS is gone.

## Rendered evidence

Both engines used the same loopback fixture: a two-step DAG, a three-row job table, a pager, a stepper, a registry list, a toolbar toggle and a truncated value. The fixture uses the dashboard components and built stylesheet. Tauri ran in an isolated macOS shell using WKWebView; mouse movement and Tab were sent through AppKit and reported as trusted by WebKit. The tests did not force CSS pseudo-states.

| Environment   | Widths (CSS px) | Screenshot                                                    | Result |
| ------------- | --------------- | ------------------------------------------------------------- | ------ |
| Chrome, light | 1440, 1024, 390 | [Light browser](dashboard-icon-actions-100/web-light.png)     | Pass   |
| Chrome, dark  | 1440, 1024, 390 | [Dark browser](dashboard-icon-actions-100/web-dark.png)       | Pass   |
| Tauri, light  | 1280, 1024, 640 | [Light desktop](dashboard-icon-actions-100/desktop-light.png) | Pass   |
| Tauri, dark   | 1280, 1024, 640 | [Dark desktop](dashboard-icon-actions-100/desktop-dark.png)   | Pass   |

[Browser measurements](dashboard-icon-actions-100/web.ndjson) · [Tauri measurements](dashboard-icon-actions-100/desktop.ndjson)

- Nine representative actions had a transparent resting background and a 0 px border. The graph panel and numbered page button kept their 1 px borders.
- Pointer hover showed a 10% tint. Tab reached “Edit record” and showed a 2 px solid focus outline. The controls had accessible names and tooltips.
- The toolbar toggle kept `aria-pressed`, changed its glyph and showed a tint without a border. Paging selected page 2; the ellipsis expanded the truncated value.
- Button contents stayed inside their bounds in the tested toolbars and table cells. No width showed horizontal overflow. The DAG controls still scale with graph zoom.

The source audit and behavior regressions failed before their respective fixes. The guard covers direct Lucide glyphs, compact labels, conditional render branches, ellipses, local frames, resolved and opaque spreads, and unknown class values. Component tests cover pagination, DAG editing/deletion, form submission, registry toggling and ellipsis expansion. The screenshots and measurements predate the rebase onto the line-based transcript preview change. The updated plain-text and Markdown preview controls are covered by the rebased component tests.
