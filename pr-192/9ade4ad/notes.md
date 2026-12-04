# #183: Quest search on browser Back and Forward

I used isolated branch previews of `origin/main` (`f52012fc`) and the fix (`1350fad0`). In each preview, I used `arise-branch-preview.py api` to create a wait-only pipeline and submit the same two quests: **Refresh board** and **Refresh pipelines**. I opened each preview in Chrome through the one-time login URL and stopped both previews after capture.

At 1440×900 and 390×844, I entered `ReFrEsH board`, confirmed that only **Refresh board** matched, opened **Pipelines**, and went Back. On `origin/main` the search was empty, both cards returned, and the count read `2 total`. On the fix, Back restored `ReFrEsH board` exactly, showed only **Refresh board**, and read `1 of 2`.

On the fixed desktop preview I also checked that clearing removed the saved query, editing did not change the URL or history length, a fresh Quests visit showed both cards, and Forward restored that second visit’s separate `refresh pipelines` query and matching card.

The Happy DOM regression failed before the fix and passed afterward. The related dashboard run passed 50 tests across seven files, including the 10,000-quest fixture that mounted 10 cards after restoration and 20 after **Show more**. `bun run check:fast`, `bun run build`, and `bun run forbidden-paths` also passed.

## Evidence files

- `before-1440x900-quest-search-back.png` — desktop on `origin/main`: after Back, the search is empty and both cards are visible (`2 total`).
- `before-390x844-quest-search-back.png` — mobile on `origin/main`: the empty search, both cards, and `2 total` after Back.
- `after-1440x900-quest-search-back.png` — desktop on the fix: after Back, exact search text, only **Refresh board**, and `1 of 2`.
- `after-390x844-quest-search-back.png` — mobile on the fix: the same restored search, single matching card, and `1 of 2`.
- `verify.txt` — pipeline-generated check output.
