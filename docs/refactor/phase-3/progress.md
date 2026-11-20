# Phase 3: SDK v2 — handoff giữa chừng

## Trạng thái

- **Chưa hoàn thành, chưa review, chưa commit implementation.**
- Base: `a60feec` trên `refactor/core-kernel` (P2 hoàn thành).
- Subagent Sonnet 5.5 bị huỷ hai lần, không có báo cáo hoàn thành.
- Khi còn WIP: typecheck báo 698 lỗi TS. Chưa có kết quả lint/test/coverage/knip/ratchet/sdk:api đạt cho P3.
- `wip.patch` lưu tracked và untracked, rename và xoá file: 99 file, 2576 dòng thêm, 1863 dòng xoá. `files.txt` là thống kê đầy đủ.
- SHA-256: `b2ae07d47c5baf999e0932bbe82cb8b87e209fc65d7b9e0f2e5a7f00142dd4f3`.
- Patch đã qua `git apply --check` trên P2 trước commit handoff. Không cần stash local hay lịch sử chat để khôi phục.

## Khôi phục ở session mới

Đọc `AGENTS.md`, `docs/refactor/README.md`, mô hình khái niệm v2 và Phase 3 trong `docs/refactor/plan.md` trước.

Chỉ thực hiện trên checkout sạch, chưa có P3. Không ghi đè công việc khác. Kiểm tra checksum và dry-run trước:

```bash
git status --short
shasum -a 256 docs/refactor/phase-3/wip.patch
git apply --check docs/refactor/phase-3/wip.patch
git apply docs/refactor/phase-3/wip.patch
```

Nếu dry-run lỗi, dừng để kiểm tra patch đã apply hay base đã thay đổi; không force hay dùng `--reject`. Sau apply mọi thay đổi P3 là unstaged. Chạy typecheck để lập danh sách lỗi mới nhất. Không `stash pop` thêm lần nữa.

## Những gì có trong WIP

Inventory từ diff dưới đây **không phải xác nhận các thành phần hoạt động đúng**:

- SDK: `action.ts`, `caps.ts`, `plugin.ts`, `protocol.ts`, `ports.ts`; đổi host thành client, accounts thành provider-auth, notify-format thành channel-format; port definitions sang port-types; sửa exports/package.json.
- Core: thêm `actions/`; tách context cũ thành engine/deps, agent-run, caps-impl, human, kernel-cap, limits, model-fallback, quest-vars, repo-cap, run-action, step-context, step-runs, step-scope.
- Xoá/tái cấu trúc engine/context, kind-registry, kinds, script-step, sdk-context, wait-step.
- Registry: action-options, agents, normalize; sửa schemas/load/validate.
- Sửa executor, lifecycle, fsm, recovery, store outputs/events/steps và caller.
- Builtins: đổi tên code plan/verify, github steps, intake route thành action; sửa imports và registration.
- Telegram: sửa imports, chuyển worktree formatting vào builtins.
- `scripts/test-exempt.json` có thay đổi: phải review kỹ, không dùng để che thiếu test mới.

## Checklist phải hoàn thiện

Đối chiếu từng bước trong Phase 3 của plan. Chưa bước nào được đánh dấu Done chỉ dựa trên inventory.

1. Sửa imports/API callers và lỗi TS; xác minh runtime behaviour, không chỉ compile.
2. Hoàn thiện defineAction, ActionDefinition, ActionRegistry duy nhất; core và builtins dùng cùng contract.
3. StepContext nhỏ + capabilities; bỏ QuestOps, không chuyển god object sang tên khác.
4. uses/with, schema theo action; normalizer v1, deprecation, migrate-config; then theo plan.
5. Bot → Agent cùng aliases; assets/defaults/examples và docs.
6. Output có schema, `{{steps.<id>.outputs.<key>}}`, tương thích template cũ.
7. File-declared actions, policy/Guardrail, Channel và bỏ Integration theo Phase 3; nếu cần hoãn phải ghi lý do, xin chốt, không tự đánh dấu xong.
8. SDK subpaths /plugin, /ports, /protocol; bỏ core SDK re-export; adapters import từ SDK; loại type Telegram-specific/type erasure.
9. Approval action, needs_human, decide reject: xử lý nợ P2 giao sang P3.
10. Test mọi file core/sdk mới; regression tests; snapshots chỉ đổi khi có chủ ý; review test-exempt.json.
11. Cập nhật sdk:api snapshot, review API diff và docs.
12. Metric P3 về 0; baseline chỉ giảm; không bỏ checks để đạt.
13. `bun run check` và `bun run denylist`; session chính review code trước commit.
14. Cập nhật file này và `../progress.md` với kết quả, commit, phần hoãn. Chỉ làm P4 khi được phép.

## Giới hạn

WIP không đảm bảo compile hay giữ hành vi; đây là checkpoint để không mất công việc. Code production-ready mới nhất là P2. Không đặt scripts/phase.json thành P3 trước khi gate đạt.
