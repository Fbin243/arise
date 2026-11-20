# Phase 4: Microkernel, repo không bắt buộc, git ra khỏi core

## Trạng thái

- **Subagent đã làm xong, chờ parent review.** Chưa commit, chưa push. Không động `docs/refactor/phase-3/wip.patch`.
- `scripts/phase.json` = **P4**; mọi metric P4 đo được 0 (`git-symbols-core`, `git-symbols-sdk`, `file-lines` core, `missing-test` core và sdk). Baseline không tăng ở metric nào.
- `bun run check` PASS (lint, format, typecheck, ratchet, knip, sdk:api, test:coverage, coverage, coverage:diff, build). `bun run denylist` PASS. `git diff --check` PASS.
- Tests: **1170 pass**, 0 fail, 15 snapshots. Diff coverage core+sdk 98.7%, package khác 91.9%. Coverage: core 98.5, sdk 99.1, builtins 72.9, server 79.5, adapters 67.x (không thấp hơn baseline).

## Đã làm theo từng bước của plan

1. **`core/workdir.ts`**: hàm thuần `planWorkdir` (repo → `repo`, không repo có step `agent` → `~/.arise/workspaces/<quest-id>/`, còn lại → không thư mục). I/O ở `engine/workspace-setup.ts` + adapter `adapters/scratch-dirs.ts`; thư mục bị xóa khi quest xong hoặc bị stop, trừ `workspace.keep: true`.
2. **Bỏ giả định luôn có repo**: `QuestExecutor.run` đi qua `startWorkdir`; `repo` capability là Null Object khi quest không repo (`noRepoCap`: `save` no-op trả false, `diff` rỗng, còn lại lỗi `this quest has no repository`); commit của agent và `wait.react` đi qua `agent.checkpoint` → mắt xích `repo.autoCommit`; `{{diff}}` → `{{repo.diff}}` (rỗng khi không repo; alias cũ vẫn dùng được và normalizer ghi deprecation); dispatcher có `Engine.base` (runtime cho quest không repo); CLI hiện `[no repo]`, dashboard `repoId` nullable, `branch` rỗng hiển thị "no repository", `labels` trong quest view.
3. **`packages/builtins/src/git/`**: `worktree.ts`, `base.ts`, `naming.ts` (ref `arise/<slug>-<id8>`, slug đổi tên từ lifecycle; `Lifecycle.rename` chỉ ghi `slug`, ref sinh lúc mở worktree), `switch.ts` (worktree switch chuyển từ core), `repo.ts` (`createGitRepo`: open/save/diff/update/publish/ahead/headSha/release/workdirs/dirty, cờ `published`), `links.ts` (`repo.autoCommit` sau agent khi `permissions.workspace: write`, `repo.readGuard` thay lệnh `git status` của runtime), `actions.ts` (`repo.commit`, `repo.push`, `repo.rebase`, `requires: [repo]`, lỗi rõ khi không repo), `module.ts` (builtin `repo`, nhóm nội bộ, không phải điểm mở rộng thứ bảy).
4. **SDK**: bỏ `WorkspacePort`, `WorktreeEntry`, `ChangedFile`, `NotifierPort`, `Ports.workspace`, `Ports.notifier`, `Module.setup`, `ModuleHandle`. Core dùng `RepoPort`/`WorkdirPort` nội bộ (`core/repo-port.ts`, `EnginePorts`), server nối vào `createGitRepo` và `createScratchDirs`; pack không thấy.
5. **Builtins code/github**: `requires: [repo]`, dùng `repo.publish/ahead/base`; `adapters/github-token.ts` → `builtins/github/token.ts`. Service nền (intake dispatcher, github webhook registration, telegram bot) thành `Builtin.service` (builtins, ngoài SDK).
6. **Runtime adapter**: không còn `git status`; việc kiểm tra read-only thuộc `repo.readGuard`.
7. **Labels**: migration append-only (cột `ref/workdir/published`, backfill label `repo`), `Lifecycle.createQuest` gắn `repo: <name>`, `limits.byLabel.<k>.<v>.maxConcurrent|maxCostPerDayUsd`, `RunningLedger` dùng chung giữa mọi dispatcher; `labels` ở HTTP, CLI (`--label k=v`), `pipeline.start`, script start.
8. **Event trung tính**: `quest.blocked`, `quest.restarted`, `quest.completed` (timeline; migration đổi dữ liệu cũ); notifier `events:` vẫn nhận `cleared` như alias; tên game chỉ ở dashboard/CLI/Telegram.
9. **rules**: `scripts/fitness.ts` đếm `git, commit, rebase, worktree, branch, push`; metric P4 về 0 và `phase.json` = P4 làm ratchet fail khi core/sdk nhắc git. Miễn trừ hẹp: `migrations.ts`, `store/migrations/*`, `registry/normalize.ts` (SQL/normalizer lịch sử của v1, có test cho exemption).

## Leftover P3 đã xóa

`IntegrationSet`→`ModuleSet`, `LoadedIntegration`→`LoadedModule`, `IntegrationHost`→`ModuleHost` (`module-host.ts`), `validateIntegration`→`validateModule`, `integrationSettings`→`moduleSettings`; config `integrations`/`extensions` → `modules` (đọc tên cũ kèm deprecation, `arise migrate-config` ghi lại); `Ports.notifier` và fallback notifier của `ChannelRegistry` (log channel, script notifier, channel của module đều là channel; broadcast opt-in); `Module.setup`.

## Migrate/deprecation

`normalizeConfig` (`integrations`/`extensions` → `modules`, `workspace.baseBranch` → `base`), normalizer pipeline (`commit`→`checkpoint`, `push`→`publish`, `{{diff}}`→`{{repo.diff}}`), `migrate-config` xử lý cả `config.yaml`, daemon log cảnh báo `deprecated configuration`.

## Thay đổi hành vi

- Quest không chỉ định repo mà pipeline không dùng action `requires: [repo]` (vd `general`, `simple`) chạy **không repo** trong scratch dir (trước đây rơi về workspace repo). Pipeline cần git (`code-quest`) vẫn rơi về repo mặc định.
- Snapshot characterization chỉ đổi đúng 13 dòng timeline: `cleared`→`quest.completed` (10), `penalty_zone`→`quest.blocked` (3), theo bước 8. Không đổi gì khác.
- Cột DB: `quests.branch/worktree/pushed` → `ref/workdir/published`; API vẫn trả `branch`, `worktree`.
- SDK API snapshot đổi (đã `--update`): `QuestView.ref/workdir` và `repoId/repoPath` nullable, `RepoCap` mới, `StepInput.checkpoint`, `AgentRunRequest.checkpoint`, `PipelineStart.labels`, `ClientControl.workdirs/switchWorkdir`, bỏ các port git/notifier và `Module.setup`.

## Mâu thuẫn plan / câu hỏi cho parent

1. **"Core ≤ 30 file"** (bảng fitness mục 12): người dùng quyết định bỏ giới hạn số file; chỉ giữ giới hạn 250 dòng/file (metric `file-lines`). Plan đã cập nhật.
2. **Pipeline `general` của intake**: người dùng quyết định giữ đúng plan; scratch dir bị xóa khi quest xong, muốn giữ file thì đặt `workspace.keep: true`.
3. Plan nói `{{diff}}` bị bỏ ở PC; P4 chỉ thêm `{{repo.diff}}` và giữ `{{diff}}` làm alias qua normalizer (đúng bước 2).

## Hoãn (kèm lý do, theo plan)

- `defineProbe`, probe github, `.catch(() => undefined)`, `useAwait`: P5/P6.
- `noProcessEnv`, `noPropertyAccessFromIndexSignature` ngoài core/sdk, file server > 250 dòng (`engine.ts` 396 dòng, `registry-store.ts` 259 dòng; baseline server giữ 2): P8.
- Tên `integration` còn ở route/CLI/dashboard (`/api/integrations`, `arise integration`): đổi ở P8 cùng application layer; chỉ type nội bộ đã đổi.

## Bước tiếp theo

Parent review và commit P4; sau đó giao P5 (runtime trung lập) cho subagent mới.
