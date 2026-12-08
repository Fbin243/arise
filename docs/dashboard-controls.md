# Dashboard controls

Scroll areas hide native scrollbars. The `ScrollIndicator` mounted by `App` installs one document-level listener and shares two 3px indicators across horizontal and vertical scrolling. Indicators appear during scrolling and fade after 900ms, including inside dialogs and popovers. Scrolling still uses the browser's normal wheel, touch and keyboard behavior.

Use `Dropdown` for single-choice and multiple-choice fields. It supports grouped options, disabled options and controls, placeholders and keyboard navigation, with search for larger option lists. Multiple-choice callers pass `chosen` and toggle the value reported by `onChange`.

Use `SuggestedInput` when users can enter free text or pick a suggestion. It keeps the input's constraints and uses a compact `Dropdown` for suggestions rather than a native datalist.
