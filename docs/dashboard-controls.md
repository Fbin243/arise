# Dashboard controls

Graphs keep step rows compact while allocating more space between routed wires and incident arrowheads. Routing penalizes parallel runs closer than 16 layout pixels and unnecessary bends, preferring clean detours over weaving between nearby wires; constrained endpoint areas can remain closer. Fit prioritizes the available width with a small outer padding rather than shrinking tall graphs to fit their height. Pan vertically to inspect the remaining rows.

Arrows have square corners, without rounded curves. A final straightening pass removes avoidable waves while preserving endpoints, node clearance and separation from parallel wires. It accepts 14px parallel clearance instead of inserting a 2px jog solely to reach the preferred 16px. It may replace a detour around another wire with a point crossing, but never a shared line segment.

Pipeline graphs read left to right on every row. Main-flow row returns leave the bottom of the last step and enter the top of the next row's first step through the intervening gutter. Other arrows choose among all four sides of a step and use shortest available orthogonal paths through an obstacle grid, preferring fewer bends for equal lengths. Routes avoid nodes and shared line segments, with separate ports for incident edges. Crossing-free paths are preferred; if earlier routes make one unavailable, crossings are penalized rather than dropping an edge. Dependency edges determine placement. Failure, revision and timeout edges remain visible without changing that placement. Click a step to emphasize its connected edges; Fit, zoom, pan and keyboard focus retain their existing behavior.

On desktop, drag the main sidebar's right edge to change its width. With the resize handle focused, use Left and Right to resize or Home and End to jump to the minimum and maximum widths. The dashboard remembers the width when you collapse the sidebar or reload the page.

Scroll areas hide native scrollbars. The `ScrollIndicator` mounted by `App` installs one document-level listener and shares two 3px indicators across horizontal and vertical scrolling. Indicators appear during scrolling and fade after 900ms, including inside dialogs and popovers. Scrolling still uses the browser's normal wheel, touch and keyboard behavior.

Quest transcript controls stay inside their scroll pane and below the application notifications. Transcript headers show the start time with session and turn context; entry timestamps remain available in the log. Prose and plain output use the header's font, while code keeps monospace formatting.

Timeline rows show recorded cost across all runs of each started step. Recorded zero appears as `$0.000`, missing data reads `Cost not recorded`, and positive amounts below `$0.001` appear as `<$0.001`. Recorded totals remain visible even when no timeline transitions are available. Steps that have not started do not add a pending-step summary.

Use `Dropdown` for single-choice and multiple-choice fields. It supports grouped options, disabled options and controls, placeholders and keyboard navigation, with search for larger option lists. Multiple-choice callers pass `chosen` and toggle the value reported by `onChange`.

Use `SuggestedInput` when users can enter free text or pick a suggestion. It keeps the input's constraints and uses a compact `Dropdown` for suggestions rather than a native datalist.
