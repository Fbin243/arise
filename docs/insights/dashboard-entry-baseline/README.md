# Dashboard entry baseline: Quests and Config

**Decision:** Recommend a separately reviewed experiment that defers `ConfigPage`. The two clean builds identify the same one-module candidate: `ConfigPage.tsx`, rendered length **4,073** in `assets/index-hQfEYtqX.js`. Its static subtree has no other positive-length initial module exclusive to Config. The rendered length is attribution evidence from Rolldown, not a prediction of how many emitted or compressed bytes the split would save.

**First Config visit tradeoff:** Deferring the page could move a chunk request and JavaScript loading, parsing and evaluation work to the first Config visit. A cold chunk could delay the first Config render. An experiment would need to measure both initial-load benefit and first-visit cost; neither is established by this build graph.

## Reproduce

With Bun `1.4.4`, Node on `PATH`, the pinned commit available locally and a complete local Bun cache, run from the worktree root. The output directory must not exist.

```sh
bun scripts/dashboard-baseline/run.ts build ./dashboard-baseline-rerun
bun scripts/dashboard-baseline/run.ts check ./dashboard-baseline-rerun docs/insights/dashboard-entry-baseline/decision.json
```

To typecheck the diagnostic and its tests using the repository's base TypeScript settings, run `./node_modules/.bin/tsc -p scripts/dashboard-baseline/tsconfig.json`.

The runner exports `bf658136dc49ae8045a6131fb2aab790af84b64b` via `git archive` into two fresh temporary trees on the same machine. Each install uses `bun install --frozen-lockfile --offline`; a cache miss fails without a network fallback. Each copy runs the dashboard's existing `tsc -p tsconfig.json && vite build` command with a fresh home, a controlled `PATH`, `NODE_ENV=production`, `TZ=UTC` and the C locale. The only build instrumentation enables Vite's manifest and writes the chunk and source-module inventory outside `dist`. Temporary trees are removed after measurement.

Both recorded builds used Darwin arm64 `25.6.0`, Bun `1.4.4`, Node `v24.18.0` and Vite `8.4.0`. The lockfile SHA-256 was `645552691c0842e0361b09a8748ab28f9af0b1e345700b80e1fc4ec74d4c08ea`. Resolved settings were production mode, base `/`, Vite's browser target set (`chrome111`, `edge111`, `firefox114`, `safari16.4`, `ios16.4`), Oxc minification, CSS minification and code splitting enabled, modulepreload polyfill enabled, and source maps disabled.

## Reconciled counts

| Set                                                      | A files | A raw bytes | A gzip bytes | B files | B raw bytes | B gzip bytes |
| -------------------------------------------------------- | ------: | ----------: | -----------: | ------: | ----------: | -----------: |
| Initial JavaScript                                       |       1 |   1,165,049 |      343,100 |       1 |   1,165,049 |      343,100 |
| All regular `dist` files excluding `.vite/manifest.json` |     267 |  11,568,331 |    2,523,368 |     267 |  11,568,331 |    2,523,368 |

In both builds `index.html` has one external executable script root (`assets/index-hQfEYtqX.js`) and no `modulepreload` roots. The manifest entry has no static chunk imports. The initial count deduplicates files by emitted filename and follows only static chunk imports from those HTML roots. Linked CSS and assets are counted in the whole-distribution row, alongside the 256 deferred JavaScript files and `index.html` (1,119 raw bytes, including the inline theme bootstrap). Each file is gzipped independently at level 9 and the sizes are summed; these are whole-file measurements, not HTTP transfer measurements. Both runs agree on roots, file sets, raw and gzip sizes, raw-file digests, manifest entries and edges, and the 257 chunks and 3,268 source graph records.

## Attribution

- **Quests and startup:** At the pin `router.ts` selects Quests for an empty route. The HTML entry reaches `main.tsx`, then `App.tsx`, whose static imports put both `QuestsPage.tsx` (rendered length 6,387) and `ConfigPage.tsx` in the initial chunk. For source attribution, the traversal treats App's direct page imports as separate roots. It traces startup and shell without following those direct page edges, then traces Quests, Config and the other route roots independently. Alternate paths through startup, Quests or any other route, including dynamic paths, disqualify a module from Config-only attribution.
- **Shared initial code:** The Config route uses the query runtime, scope, UI and editor helpers. The initial `CodeEditor.tsx` wrapper (rendered length 1,844), `EditorLayout.tsx` (5,370) and `editor-validation.ts` (1,617) are reachable from startup/shell, Quests and other routes. For example, the shell imports `RegistryEditor`, and route consumers of these editor modules include Registry, Cron, Channels and Triggers. Config reaches the YAML browser parser through a dynamic source edge in `editor-validation.ts`, but `log-format.ts` and `yaml-steps.ts` also import it statically. Both inventories place `yaml/browser/index.js` (rendered length 213) in the initial `assets/index-hQfEYtqX.js` chunk. The comparison records the full grouped attribution.
- **Already behind dynamic chunk edges:** `CodeEditor.tsx` dynamically imports `CodeMirrorEditor.tsx`. The whole `assets/CodeMirrorEditor-DUHDP_ek.js` chunk is 305,064 raw / 97,996 gzip bytes and is outside the initial graph. Quests has dynamic paths as well: the `elkjs` bundle is reached only through dynamic chunk edges (1,465,629 raw / 445,978 gzip bytes for the whole file). These paths do not establish whether, or when, a default Quests session or a Config visit actually requests any specific chunk. Static source reach also does not prove which code executes after session gating or conditional rendering.

## Evidence

| Artifact                                              | Build A                           | Build B                           |
| ----------------------------------------------------- | --------------------------------- | --------------------------------- |
| Machine, versions, commands and counting rules        | [metadata](a/metadata.json)       | [metadata](b/metadata.json)       |
| Vite manifest                                         | [manifest](a/manifest.json)       | [manifest](b/manifest.json)       |
| Chunk edges, rendered modules and source edges        | [inventory](a/inventory.json.gz)  | [inventory](b/inventory.json.gz)  |
| Roots, initial file set and all per-file measurements | [measurement](a/measurement.json) | [measurement](b/measurement.json) |

`gzip -dc` opens either inventory as JSON. The [comparison](comparison.json) lists differences and groups module occurrences by emitted chunk placement and source-graph reach from startup and each route group. Its lengths are Rolldown's reported module lengths, which need not add up to minified file sizes. The [decision record](decision.json) names the candidate and first-visit hypothesis. The scripted check recomputes the static entry set and totals from the artifacts, compares the inventories and checks that the decision's candidate matches both builds.
