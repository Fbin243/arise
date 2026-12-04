# Library-backed Arise pagination

Branch: `fix/pagination-library`

The pagination renderer uses `react-paginate@8.3.0` with Arise's existing semantic theme tokens, font, borders, hover states, focus outline, page size selector, and Go to form. Application data paging, page search, quest board Show more, log behavior, and scrolling policy are unchanged.

## Automated verification

- Dashboard suite: 791 tests passed, zero failed.
- `bun run check:fast`: passed.
- `bun run forbidden-paths`: passed; tracked path gate only, not a secret scan.
- `bun run check`: passed, including lint, format, typecheck, knip, SDK API, config schema, coverage, diff coverage, and build.
- Production-built component fixture: 30 Playwright assertions passed in Chrome.
- The same 30 browser assertions passed against Vite development serving.

The browser fixture imports the real `RegistryList` and `Pager` with sample data. It is not a live-daemon end-to-end test. The fixture and generated browser assets were not added to the source tree.

## Browser checks

See `results.json` for individual checks and computed styles. Checks include first/last disabled controls, Enter and Space activation, existing Shift+Arrow page shortcuts, Go to clamping, current-page ARIA state, first two / current / last two compact layout, small lists, 10,000 rows with only 10 mounted rows and 9 mounted pagination items, no automatic scrolling, a visible focus outline, and a 390px mobile layout without horizontal overflow.

## Theme evidence

Each theme uses its existing `--color-accent` and `--color-accent-ink` values for the active page. Computed active-text contrast:

- System: 9.98:1
- Shadow: 5.66:1
- Ember: 9.25:1
- Jade: 9.78:1
- Light: 6.32:1

All active-text contrasts exceed 4.5:1. This is not a full application accessibility audit.

`controls-*.png` contain the pagination controls in each theme; `theme-*.png` show their list context. `first-dark.png`, `last-light.png`, `few-light.png`, and `mobile-dark.png` cover boundary and responsive states.
