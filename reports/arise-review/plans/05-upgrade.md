# Kế hoạch 05: nâng phiên bản Arise từ CLI và dashboard

## Trạng thái bàn giao — 2026-11-30

Đây là kế hoạch gốc và quyết định đã chốt, không phải chứng nhận tính năng hoàn thành. Nhánh `plan/05-upgrade-progress` lưu năm commit triển khai đến `233f380`, bản nháp chưa hoàn thành trong `05-upgrade-wip.patch`, và hướng dẫn tiếp tục tại [05-upgrade-handoff.md](05-upgrade-handoff.md). Phần khảo sát dưới đây mô tả baseline trước triển khai; kiểm tra source hiện tại trước khi dùng các nhận định “chưa có”.

Phạm vi: `arise upgrade` và mục Arise trong Settings của dashboard; cùng một giao dịch do daemon quản lý. Đây là kế hoạch, chưa sửa product code. Đã đọc `AGENTS.md` trước khi khảo sát; checkout đang ở `main`, sạch theo `git status --short --branch`. Bằng chứng dưới đây được kiểm chứng bằng đọc source, không phải chạy thử. Không chạy daemon, tải release, cài package hay sửa `~/.arise`. Các đường dẫn mới trong phần thiết kế là đề xuất, không phải file đã tồn tại.

## 1. Mục tiêu và giới hạn

- Kiểm tra phiên bản mới, xem trước tác động, nâng CLI binary cùng daemon/dashboard nhúng, sao lưu trước khi đổi và khôi phục tự động nếu ứng viên không qua kiểm tra sức khỏe.
- CLI và UI dùng chung inspection/confirmation/operation API; không có hai thuật toán cài đặt. Lệnh tác động tới **installation đang chạy daemon**, không mặc nhiên là executable CLI trên máy gọi API.
- Ưu tiên bản compiled CLI cài trong thư mục người dùng, macOS/Linux với đúng asset được release cung cấp. Source checkout, desktop sidecar, package-manager install và service không nhận diện được chỉ hỗ trợ check/dry-run cùng hướng dẫn thủ công ở đợt đầu.
- Không tự cập nhật nền; không chạy `git pull`, `bun install`, shell installer hay script do release cung cấp trong đường upgrade. Không nâng OpenCode, pack, interpreter hay config của người dùng một cách ngầm định.
- Không cam kết rollback được tác động bên ngoài của script/agent. Muốn rollback tự động an toàn phải giữ ứng viên trong maintenance cho tới khi commit thành công.

## 2. Hiện trạng đã kiểm chứng

### 2.1 Cài đặt, phân phối và định danh phiên bản

- `docs/setup.md:7-15,27-65`: binary không cần Bun; hướng dẫn tải bằng `gh` vì repo private, kiểm `SHA256SUMS`, cài vào `~/.local/bin`. Installer không có GitHub authentication; `ARISE_VERSION`, `ARISE_RELEASE_BASE`, `ARISE_INSTALL_DIR` chọn version/mirror/destination. Mặc định latest stable loại RC.
- `scripts/install.sh:4-6,44-54,61-78`: repository cố định; version chỉ nhận stable hoặc `-rc.N`; tải archive/checksum qua `curl`, lấy đúng entry checksum, extract một member binary, ghi `arise.new` rồi `mv` đè. Chưa sao lưu home/binary cũ, drain daemon, kiểm health hay rollback. Mirror URL hiện là cấu hình installer, không nên sao chép thành trường URL tự do trong API.
- `docs/setup.md:67-84`: source cài bằng `bun link`, sau `git pull` cần install/build/restart. `package.json:13,33-38` và `scripts/build-binary.ts:14-33`: build dashboard, gom assets, `bun build --compile` binary nhiều target. `scripts/embed-assets.ts:10-15,50-68`: defaults, builtins và dashboard được nhúng cùng CLI entry.
- `package.json:4`, `packages/cli/package.json:3`, `packages/server/package.json:3`, `packages/desktop/src-tauri/tauri.conf.json:4`, `packages/desktop/src-tauri/Cargo.toml:3`: product version đang là `1.0.0`. `scripts/release.ts:23-45,48-56` đồng bộ/kiểm tất cả package versions và desktop; `scripts/desktop-version.ts:12-18,50-56` còn kiểm Cargo lock. Không lấy version mới nhất từ `package.json` trên nhánh `main`.
- `packages/cli/src/version.ts:1-9`, `main.ts:295-299`: `arise version` là local, đọc CLI package, in product version và API/config 1; không cần daemon. `packages/server/src/http/routes-system.ts:14-24` hiện chỉ có health/status/stop/restart, chưa có product-version endpoint. Tìm trong `packages/dashboard/src` không thấy luồng lấy product version; `settings.ts` có version của browser preferences, không phải Arise.
- `.github/workflows/release.yml:2-14,50-72`: release từ tag `v*` hoặc dispatch; kiểm tag/ancestry/check/audit trước publication. `:104-128` đóng gói archive binary + LICENSE/NOTICE/README và smoke installer. `:173-193` đóng gói desktop; `:244-256` inventory + SHA256SUMS; `:263-279` provenance chỉ khi public; `:306-313` GitHub Release với `--prerelease` nếu tag có dấu `-`.
- `CHANGELOG.md:7-25` ghi stable `1.0.0` và inventory mặc định Darwin arm64/x64 CLI, Apple silicon DMG; Linux opt-in, không Intel DMG; artifacts macOS ad-hoc signed, private release không provenance/cosign/SBOM. `docs/setup.md:19,34,52` vẫn dùng RC1 làm ví dụ, nên không suy ra latest từ tài liệu. Chưa truy cập GitHub để xác nhận publication thực tế hoặc asset inventory hiện hành.
- `packages/desktop/src-tauri/tauri.conf.json:18-28`: sidecar `binaries/arise`, `createUpdaterArtifacts:false`, ad-hoc signing; `Cargo.toml:15-24` chưa có updater plugin. Không có Tauri auto-update đang hoạt động để tái sử dụng.

### 2.2 Daemon, ownership, restart và dashboard

- CLI `daemon` chỉ import server entry (`packages/cli/src/main.ts:279-283`), không có nhóm `daemon start|stop|restart` làm service manager. `docs/setup.md:88-100,165` mô tả chạy foreground/Ctrl-C; `stop --all` là global STOP của công việc, không dừng process. Khảo sát tên file/source/docs không tìm thấy launchd plist hay systemd unit được repo cung cấp; service do người dùng tự dựng chưa rõ.
- `packages/server/src/boot/main.ts:14-33`: SIGINT/SIGTERM gọi stop, SIGUSR2 stop rồi spawn lại executable/argv. Timeout ngoài là **5 giây**; `app/quest-service.ts:33,201-208` mặc định quiesce **10 giây**. Không thể giả định restart hiện tại đã drain xong.
- `boot/daemon.ts:222-224` triển khai `/api/restart` bằng signal sau 200 ms; `boot/assets.ts:28-31` compiled restart dùng `[execPath,"daemon"]`, source giữ argv. Chưa có coordinator sống độc lập qua restart, chưa xác nhận executable mới hay hỗ trợ rollback.
- `boot/pidfile.ts:5-10,21-24`: file PID mode 0600, có parent PID tùy chọn, chỉ xóa nếu chủ trùng PID. Đây là thông tin ownership, **không phải exclusive lock**; không có atomic acquisition ở đây. `boot/daemon.ts:264-265,280-286` mở listener trước recover/timers và ghi pidfile ở cuối startup. `GET /api/health` chỉ `{ok:true}` (`http/auth.ts:7`), không chứng minh recovery/automation readiness.
- `boot/daemon.ts:292-305`: xóa pidfile, stop cron/watchdog/CDC/modules/listeners, quiesce rồi đóng runtime; nếu không drain thì để DB mở đến exit. `app/automation-service.ts:96-118` đóng channel intake/timers/hooks, chờ ticks, hooks, worker, cron, watches và dispatchers ba vòng. Chưa có maintenance gate có thể hủy rồi resume; `closing`/abort controller hiện một chiều.
- `boot/daemon.ts:280-285` gọi reconcile/recover và bật cron/watch/timers/watchdog ngay khi startup. `app/recovery-service.ts:34-37` recover dispatcher và arm automation. Upgrade cần nhánh boot maintenance **trước** các điểm gây side-effect này, không chỉ thêm một `/health` check.
- `boot/assets.ts:65-85`: compiled extract vào `$ARISE_HOME/runtime/assets/<hash>` và prune hash cũ; source dùng dashboard dist trong checkout. `boot/daemon.ts:202,221` phục vụ dashboard từ override hoặc assets. Rollback cần binary cũ còn nguyên để extract lại assets; không trông chờ thư mục assets cũ còn tồn tại.
- `desktop/src-tauri/src/daemon.rs:43-54,67-99,102-123`: shell set home/port/parent PID, spawn sidecar hoặc attach daemon khỏe sẵn. `process.rs:21-23,58-65` quit chỉ stop owned daemon theo parent; `:46-55` có fallback kill sau grace. `docs/setup.md:188-192`: daemon theo dõi parent, restart giữ parent environment. Không được tự đổi sidecar trong app bundle, bỏ parent PID hay đổi ownership để né vòng đời desktop.
- Auth thực tế khác một câu trong docs: `http/auth.ts:46-57,68-76` ký session bằng API token; `http/auth.test.ts:105-118` khẳng định session sống qua daemon restart khi token không đổi. `docs/setup.md:204` đang nói session hết khi restart. Thiết kế theo source, có fallback re-login khi hết TTL/đổi token; PR docs phải sửa mâu thuẫn, không thêm token vào browser storage.

### 2.3 DB, backup, config và rollback

- `packages/core/src/migrations.ts:16-103` là danh sách migrations; hard rule `AGENTS.md:8` yêu cầu append-only, SQL mới chỉ ở `core/src/store/`. Không chỉnh migration lịch sử để “undo”.
- `core/src/store/db.ts:57-67` mở DB, migrate rồi bật WAL; lỗi đóng connection. `store/migrate.ts:51-75` dùng `_migrations`, schema index mới hơn binary bị từ chối trước backup/mutation; migration từng bước transaction (`:23-34`), không phải một transaction cho toàn bộ chuỗi. Upgrade lỗi giữa chuỗi có thể để schema đã nâng một phần.
- `store/migrate.ts:37-48,67-69` dùng `VACUUM INTO` trước pending migration, giữ năm automatic DB backups dạng `arise.db.bak-<idx>-<time>-<uuid>` **bên cạnh DB**. Fresh/in-memory/current schema không được tạo backup này. Backup không thành công thì migration không chạy.
- Không có thư mục `backups/` tại repo khi khảo sát, không tìm thấy backup service dùng đường này. `docs/setup.md:239-251,281-289` và `docs/recovery.md:111-119` hướng dẫn stop/copy whole home; automatic backup chỉ bảo vệ DB, không config/registries/.env/pack locks/workspaces. `backups/` cho upgrade ở phần sau là thư mục runtime **mới dưới `$ARISE_HOME`**, không phải tính năng sẵn có hoặc thư mục nguồn.
- `core/src/registry/schemas/config.ts:67-73` chỉ chấp nhận `CONFIG_VERSION`, omitted dùng default; test `schemas/config.test.ts:4-11` chốt chỉ version 1. `CHANGELOG.md:59-61` nêu đã bỏ automatic config migration. Product version, DB schema index, `configVersion`, API version phải là bốn khái niệm riêng.
- Rollback hiện thủ công: stop owner/process, giữ DB hiện tại và WAL/SHM, restore backup tương thích, không để stale sidecars cạnh DB (`docs/recovery.md:113-119`). Không có down migration hoặc rollback command. Restore sau khi cho bản mới nhận việc sẽ mất dữ liệu; không được hứa “rollback không mất dữ liệu” trong trường hợp đó.

### 2.4 Luồng tương tự: packs

- `packages/cli/src/pack-command.ts:156-160,178-185`: update qua inspect/confirm, outdated đọc HTTP. `server/src/http/routes-packs.ts:48-51,75-90` tách check, inspect-update, install-confirm. `packs/manager.ts:124-141,172-185,194-214` stage trước, giữ inspection, xác nhận token đúng nội dung rồi activate.
- `dashboard/src/pages/PacksPage.tsx:242-251,259-268` query outdated và TrustPanel/card update. Trang hiện **chưa có nút “Check updates” riêng**; đó là UI đề xuất trong plan 03, không phải source hiện hành. Plan 05 đặt “Check updates” cho Arise ở Settings, không nhầm với cập nhật pack.
- `packs/manifest.ts:32,48-52` validate `arise` là semver range. Nhưng runtime `packs/discover.ts:62-74`, `packs/trust.ts:194-196` so với `${apiVersion}.0.0`, không phải product version; `app/quest-service.ts:60-63` truyền `API_VERSION` (`sdk/src/integration.ts:8` hiện là 1). Ví dụ target product `1.4.2`, API 1 vẫn so pack với **1.0.0**. Không âm thầm đổi ngữ nghĩa trường `arise` trong feature này.
- `dashboard/src/components/RestartButton.tsx:19-26,34-42` poll health rồi reload; không kiểm version/boot identity/operation. `dashboard/src/sse.ts:3-8` dùng EventSource; `http/routes-system.ts:30-46` SSE live CDC/activity không phải durable upgrade journal.

## 3. Thiết kế đề xuất

### 3.1 Version identity, release catalog và channels

- Thêm server-owned `ReleaseService` trong `packages/server/src/upgrade/`, lấy current từ server package/build metadata; CLI local version vẫn giữ hành vi cũ. Response identity: `productVersion`, `apiVersion`, `configVersion`, `schemaIndex`, `buildId`, `assetsHash`, `bootId`, `installation.kind`, `upgradeProtocolVersion`. Dashboard build cũng có `buildId` để phát hiện HTML/JS cũ; không dùng `settings.version`.
- Source of truth: GitHub Releases của repository hiện tại, chọn release đã publish, không draft; **không** latest commit/tag rời. Stable dùng release không prerelease; prerelease dùng danh sách release + semver để chọn cao nhất trong stable/RC, không chọn theo timestamp hoặc so chuỗi. Stable ra sau RC phải được nhận là upgrade.
- Đợt đầu hỗ trợ stable và `-rc.N` đúng release tooling hiện nay. Nếu muốn beta/canary phải mở rộng parser trong `scripts/release.ts`/installer cùng test, không quảng cáo hỗ trợ trước.
- `--to <version>` chỉ nhận exact version, normalize một tiền tố `v`, resolve tag chính xác trong cùng repository và inventory ký; không nhận URL/path/range. Stable channel không tự chọn RC; target RC tường minh cần `--channel prerelease`.
- Private GitHub: fetch phía server dùng credential read-only được operator cung cấp qua env/secrets hiện có; không dùng API bearer làm GitHub token, không gửi token xuống UI. Không tự cài `gh`, không giả định login của desktop trùng shell. Credential nào sẽ được sử dụng phải được chốt ở mục 8.
- Cache ETag/TTL (đề xuất 6 giờ) và single-flight phía daemon; UI không tự gọi GitHub. Check không restart/ghi config/backup; có thể cập nhật cache runtime đã công bố. Timeout, rate-limit, auth missing, offline, không có asset cho target trả `availability:"unknown"|"unavailable"` + lý do và `checkedAt/stale`, không giả “up to date”.
- Khuyến nghị không upgrade từ metadata stale. Dry-run có thể trình bày cache với cảnh báo; apply phải revalidate release digest, inventory, khả năng cài và compatibility. Nếu yêu cầu offline apply sau này, cần gói đã ký/cache đầy đủ và confirmation riêng.

### 3.2 Release security là điều kiện tiên quyết của apply

- SHA256SUMS hiện chỉ chống hỏng dữ liệu. Đề xuất publish thêm `upgrade-manifest.json` + detached signature bằng khóa phát hành, public key pin trong binary. Manifest chứa exact version/channel, build/release identity, protocol, API/config/schema support, platform asset names/size/SHA256 và minimum updater version.
- Workflow tạo metadata bằng script từ source/build, không nhét giá trị tính toán vào YAML. Ký sau checksum/inventory; test tag/package/candidate metadata phải khớp. Quy trình key rotation/revocation phải được mô tả; không coi ad-hoc codesign hay checksum cùng nguồn là publisher authentication.
- Chỉ tải HTTPS qua adapter cố định; giới hạn redirect hosts cho GitHub asset CDN và không forward Authorization sang host khác; giới hạn timeout/size/decompression/disk. Test injected fake fetch/fixture URL chỉ ở dependency injection, không là production API option. Không chạy nội dung release notes.
- Parse archive có giới hạn, chỉ chấp nhận regular member đúng path expected, từ chối traversal, absolute path, symlink/hardlink và duplicate binary. Kiểm signature metadata, asset digest, target OS/arch và candidate metadata trước khi execute candidate.
- Releases cũ chưa có signed manifest chỉ hiện check/manual instructions, **không fallback âm thầm sang checksum-only apply**. Điều này đồng nghĩa phải ship một release bootstrap có updater/key/protocol rồi phát hành release signed đầu tiên để dùng tính năng.
- Khóa/secret ký release không nằm trong repo; token trong log/API/journal bị loại bỏ. Backup có credential phải mode 0700/0600, không download qua HTTP.

### 3.3 Installation capability và CLI contract

- Daemon tự nhận diện `standalone-binary | source | desktop-sidecar | externally-managed | unknown`, trả `canApply` và lý do. Chỉ compiled executable ở vị trí người dùng sở hữu, known destination, writable, không có external supervisor/desktop ownership mới apply. Lưu provenance install marker cho installer mới; bản cũ thiếu marker không được đoán chỉ bằng `runtimeKind`.
- Resolve canonical executable/destination, owner/mode, symlink chain, device và digest; bind vào inspection và recheck lúc swap. Đợt đầu từ chối symlink không nhận diện, read-only path, root/system destination; không tự sudo. Lock theo home **và installation** để hai home dùng chung executable không cùng đổi nó.
- `arise upgrade check [--channel stable|prerelease] [--json]`: current/latest/capability, không apply.
- `arise upgrade --dry-run [--to <version>] [--channel ...] [--json]`: xem destination, target, migrations/config support, pack blockers, hoạt động cần drain, backup estimate, downtime/rollback scope; không tạo staging/helper/lock/backup hoặc thay binary/config. Có thể đọc metadata/cache như check.
- `arise upgrade [--to <version>] [--channel ...] [--yes] [--json]`: inspect → hiển thị review → xác nhận → apply; tty hỏi, non-tty phải `--yes`. `--json` chỉ một JSON object cuối cùng trên stdout, progress người đọc trên stderr; không trộn log. Kết quả có operation id, current/target, outcome/recovery guidance và lỗi có machine code.
- Đề xuất exit codes: 0 check/dry-run hoàn tất hoặc apply thành công/no-op; 1 lỗi/check unknown/rolled-back; 2 target/policy/compatibility bị chặn; 3 operation còn chưa xác định sau reconnect timeout. JSON check có `updateAvailable`, không dùng exit 1 chỉ vì có bản mới.
- CLI chỉ gọi HTTP qua `AriseApi`/`@arise/client`; không tải release, đọc DB, copy executable, signal hay spawn updater trong CLI. Nếu daemon chưa chạy, hoặc bản cũ chưa có endpoint: trả hướng dẫn manual/bootstrap; không tạo daemon ngầm để né layering. CLI local binary khác installation được upgrade phải được cảnh báo, không tuyên bố local CLI đã đổi.

### 3.4 Coordinator sống qua restart

- Không dùng `POST /api/restart` như apply. Thêm updater worker thuộc **server boot/runtime**, tách khỏi daemon và mọi request client; worker chạy từ bản sao binary cũ đã xác thực, không chạy trong tiến trình CLI. Compiled boot dispatcher phải nhận internal maintenance/worker mode trước khi đi vào CLI parser; internal invocation không là public CLI command.
- Daemon chuẩn bị operation, spawn worker bằng argv tuyệt đối và handoff IPC/file descriptor hạn chế quyền, chờ ACK worker sẵn sàng trước khi shutdown. Không pass API/GitHub token trên command line. Worker không mang `ARISE_PARENT_PID` của desktop; đợt đầu desktop-owned bị chặn nên không có orphan sidecar.
- Worker giữ transaction lock, binary cũ, durable journal ngoài DB đang migrate tại `$ARISE_HOME/state/upgrades/<id>/`; journal là event log append-only có sequence/checkpoint/digest. API/UI suy ra display status từ events/identity khi đọc, không persist display status như “update available”. Có primitive atomic-write/fsync cho checkpoint và rename; state machine phải có recovery sau process/machine crash.
- Trạng thái logic: `inspected → staged → draining → stopped → backed-up → swapped → migrating → validating → committed`, hoặc `aborted/rolling-back/rolled-back/recovery-required`; đây là diễn giải từ sự kiện, không cột status mới trong quest DB.
- Daemon startup mới phải tôn trọng home lock + maintenance handoff; bình thường không tự recover automation khi operation chưa commit. Worker kiểm process identity/start identity và lock/handshake để không kill PID tái sử dụng hoặc swap khi một daemon khác vẫn còn DB mở.
- Không dựng HTTP listener updater riêng, không mở cổng unauthenticated để UI theo dõi. Trong khoảng daemon xuống UI hiển thị reconnect; worker ghi journal, daemon trở lại sẽ expose tiến độ/kết quả. CLI chờ/poll HTTP có deadline; disconnect không hủy giao dịch đã commit handoff.
- Worker chết giữa chừng: boot nhận diện unfinished journal và fail closed/maintenance; chỉ worker có lock hợp lệ được resume/rollback idempotently. Không tự xóa stale lock theo tuổi file hoặc tự resume workloads trên schema chưa xác định. Khi không còn process có thể phục hồi, hướng dẫn operator dùng server-owned offline recovery entry với operation id cố định; không cho browser truyền path/command.

### 3.5 Drain, backup, swap, migrate, health, commit

1. **Inspect/stage**: pin release identity/digest; tải, xác thực, stage cùng filesystem destination; kiểm dung lượng cho candidate + old binary + snapshot. Apply recheck inspection có TTL và fingerprint (binary/config/pack lock/schema). Lỗi trước drain không tác động workloads.
2. **Maintenance barrier có thể hủy**: chặn request tạo/mutate quest, signal, registry/config/pack writes, restart/resume cạnh tranh; webhook/channel ingress không được ACK thành công rồi mất dữ liệu. Tạm dừng cron/watchdog/watch/job claim/timers/integration producers/outbox dispatch; HTTP trả retryable 503 + Retry-After ở ingress không được lưu bền. Read/status/upgrade vẫn hoạt động. Work đã claim được finish, nhưng không được claim vòng sau.
3. **Đợi điểm an toàn**: đếm active agent/script/shell/action/job/cron/hook/dispatcher/outbox, chờ hoàn tất với deadline đề xuất 5 phút. Quest đang durable wait/human approval/retry future không bắt chờ người dùng; giữ wait bindings, offsets/leases/deadlines/idempotency keys, không chuyển thành failed/completed. Kiểm đối chiếu job worker + dispatcher, không chỉ nhìn quest display status.
4. **Timeout**: mặc định abort **trước swap**, gỡ maintenance và tái khởi động intake/timers đúng trạng thái trước đó. Cần API pause/resume mới vì `AutomationService.quiesce()` hiện không đảo ngược. Không gọi global STOP để giả drain; giữ nguyên STOP trước upgrade. Không có `--force` kill-running-work trong đợt đầu.
5. **Stop xác nhận**: flush in-flight writes, đóng DB/runtime/process, worker chờ process exit + DB ownership lock release thật sự; không dựa pidfile bị xóa sớm hay timeout 5 giây. Hợp nhất timeout shutdown và quiesce; không SIGKILL rồi coi là drained. Foreground terminal đóng/đổi stdout không được làm worker chết.
6. **Backup bắt buộc trước mutation**: sau khi mọi writer dừng, tạo `$ARISE_HOME/backups/upgrades/<id>/` mới. Snapshot whole home trừ chính `backups/`, staging/updater transient và caches/assets có thể sinh lại; manifest liệt kê chính xác included/excluded/external paths. Bao gồm DB nhất quán, config/.env/registries/secrets/state auth/STOP, pack locks/installed contents và private OpenCode data để không bỏ quên DB thứ hai. Không follow symlink ra ngoài; workdirs/external repos không được updater sửa và có cảnh báo backup riêng.
7. **Hoàn tất snapshot**: core store cung cấp API generic checkpoint/snapshot/integrity để mọi SQL nằm trong store, worker/server không tự query SQLite. Khi process đều đóng có thể copy file tree, nhưng DB snapshot phải xác nhận WAL đã được gộp hoặc giữ bộ DB/WAL/SHM nhất quán. Hash inventory + snapshot complete marker, test restore đọc được; backup failure/disk full hủy trước swap và khởi động lại bản cũ. Giữ backup upgrade riêng với retention automatic migration để không bị prune năm file.
8. **Swap atomic**: giữ binary cũ bất biến trong operation; candidate rename cùng filesystem vào canonical destination, fsync directory. Không ghi đè inode đang chạy hoặc xóa old binary. Recheck destination identity/permissions ngay trước rename. Project `.arise/` không bị updater sửa nên không restore đè project edits; future config migration project phải có transaction riêng và consent riêng.
9. **Boot candidate maintenance**: đúng home/ports/cwd/environment, không token rotation. Migrate bằng API khởi động hiện có; migration backups append-only vẫn giữ nguyên. Không reconcile/start recovery/cron/watch/channels/modules có side-effect trước commit. Candidate schema/API/config support phải khớp signed metadata; không hỗ trợ config thì block, không “sửa configVersion cho hợp lệ”.
10. **Validate**: authenticated readiness riêng xác nhận operation nonce, boot/build/version, target schema và DB integrity, registry/pack validation delta, assets/static smoke; public health 200 không đủ. Phân biệt warning có sẵn (ví dụ OpenCode chưa cài) với failure do upgrade; không bắt buộc gọi model/provider/GitHub hoặc chạy job test thật để đạt readiness.
11. **Commit**: ghi durable decision, candidate ACK, cho phép intake/recovery/automation chạy đúng một lần, giữ STOP cũ. Sau ranh giới enable-work không tự restore snapshot nữa. Readiness sau commit và một health window hữu hạn (đề xuất 30 giây) là quan sát vận hành: nếu lỗi sau khi nhận việc thì maintenance + recovery guidance, không âm thầm rollback mất dữ liệu. Apply được coi thành công khi commit/ready; giải thích rõ giới hạn automatic rollback.
12. **Rollback trước commit**: stop candidate và toàn bộ children, xác nhận writer đã dừng; giữ failed DB + WAL/SHM/logs vào recovery evidence, restore snapshot bằng staging và rename khi offline, không để sidecars của candidate cạnh DB restore. Khôi phục binary/config/state đã được transaction sửa, boot old maintenance, validate rồi resume theo trạng thái cũ. Báo `rolled-back` chứ không báo success. Nếu old health/restore cũng lỗi: giữ maintenance, không lặp vô hạn, không xóa snapshot hay failed state.

### 3.6 Downgrade và pack compatibility

- Mặc định từ chối target semver thấp hơn current; cùng version là no-op, không “reinstall” âm thầm. RC → stable cùng base là upgrade. Đợt đầu không có public `--allow-downgrade`: restore đúng transaction chưa commit là cơ chế recovery riêng.
- Không chạy binary cũ lên DB schema mới chỉ vì API version giống nhau. Tương lai downgrade phải có signed schema/config compatibility và backup compatible hoặc explicit restore với xác nhận mất dữ liệu; giữ nguyên guard newer schema.
- Preflight đọc installed packs ở user và **mọi project đã đăng ký**, kể cả disabled/invalid/shadowed; ghi scope và hiệu lực. Dùng `target.apiVersion` từ signed release, giữ semantics `satisfies(targetApi + ".0.0", manifest.arise)` hiện tại. Active pack không tương thích là blocker; disabled/invalid pack là warning cần được thấy trước confirm. Không auto update/disable/remove packs.
- Bundled packs phải được validate với candidate assets; pack lock/config drift giữa inspect và apply làm inspection hết hạn. API range không chứng minh product-level compatibility; thêm candidate registry/schema validation và regression fixtures. Nếu cần minimum product version của pack, đề xuất field mới riêng trong PR tương lai; không tái định nghĩa `arise`.

### 3.7 HTTP API, auth và progress

Tên endpoint đề xuất, strict schemas, không nhận đường dẫn cài/backup/URL/shell command từ client:

- `GET /api/version`: identity/capability hiện tại; authenticated, health public vẫn tối thiểu. Ship từ PR A để UI hiển thị current version trước khi apply sẵn sàng; không phụ thuộc release catalog, GitHub token hay kết nối Internet. Capability trả `canApply`, machine-readable reason và hướng dẫn manual có cấu trúc cho installation không hỗ trợ; không nhận lệnh/path tùy ý từ client.
- `GET /api/upgrade/check?channel=stable`: catalog/cache/current/latest hoặc typed unknown; manual refresh có rate limit.
- `POST /api/upgrade/inspect {target?,channel}`: tạo review token TTL hữu hạn, target digest/fingerprint, effects/risks/blockers/backup estimate. Một mode preview read-only dùng cho `--dry-run`, không tạo durable operation/stage. Check không thay config.
- `POST /api/upgrade/apply {inspectionToken,confirm,idempotencyKey}`: confirm đúng review digest; revalidate, trả **202** `{operationId}` trước khi daemon xuống, handoff chạy độc lập. Nếu response mất, retry cùng idempotency key trả lại operation cũ, không tạo upgrade thứ hai.
- `GET /api/upgrade/operations/:id`: snapshot suy ra từ bounded events + sequence/checkpoints, target/result/error/recovery. Giới hạn số operation giữ và số event/request.
- `GET /api/upgrade/operations/:id/events?after=<seq>`: authenticated SSE, hỗ trợ Last-Event-ID và replay có hạn; gap thì trả snapshot marker để reconcile. Byte progress throttle/batch, không journal từng byte.
- `POST /api/upgrade/operations/:id/cancel`: chỉ trước destructive handoff/stop; sau đó 409 + hướng dẫn chờ recovery. Mọi write cạnh tranh nhận 409/423 hoặc maintenance 503 theo tài liệu.
- Dùng bearer/session + Host guard + allowed Origin hiện có (`http/auth.ts:5-16`); cookie writes cần Origin. UI không lấy bearer, không đưa token vào SSE query; auth failures 401/403 khác network restart. Có audit actor là loại credential/session, không hứa user RBAC vì hiện credential có full access.
- Chỉ một operation/installation/home; `409 busy`, `409 stale-inspection`, `422 unsupported-target|incompatible-packs`, `503 release-unavailable` có machine codes. Full-privilege API hiện là trust boundary; thêm server policy `upgradeEnabled` mặc định opt-in cho apply trên host expose remote. Không dùng loopback của proxy làm bằng chứng đủ quyền cài software.

### 3.8 Dashboard và desktop

- Luôn hiển thị **current Arise daemon version** trong `AriseSection` ở `pages/Settings.tsx` và một vị trí dễ thấy trong app shell như sidebar footer; trên mobile/sidebar thu gọn vẫn có version trong About/menu tương đương. Lấy từ `GET /api/version`, không lấy local CLI version, browser preferences hay latest release. Version display ship sớm ở PR F1 sau PR A, không phải đợi apply. Khi daemon mất kết nối, giữ last-known version với nhãn disconnected/stale; chưa từng lấy được thì hiện “Version unavailable”, không bịa version hoặc ẩn cả vị trí hiển thị.
- `AriseSection` có current/target/channel, install kind/destination, last checked/offline/auth/unavailable, release notes link và hai nút rõ ràng **“Check for updates”** và **“Upgrade”**. “Check for updates” chỉ refresh check; “Upgrade” chạy cùng flow server với CLI: review → confirm → progress → reload sau xác nhận committed/build. Banner nhẹ chỉ khi check đáng tin báo có bản mới; dismiss theo target version, không biến unknown thành badge “Latest”.
- Không ẩn “Upgrade” khi `canApply:false` (source/desktop/externally-managed/unknown). Nút vẫn cho mở panel giải thích lý do, version/destination bị ảnh hưởng và manual steps đúng install kind; không gọi apply. Source hướng dẫn pull/install/build/restart như docs; desktop hướng dẫn tải asset chính thức, quit app rồi thay package; không suy diễn lệnh cài cho manager không nhận diện được. Trường hợp chưa check/up-to-date/offline phải có trạng thái và lời giải thích rõ, không cho submit apply khi thiếu target hợp lệ.
- Review modal: ảnh hưởng toàn daemon (không phụ thuộc scope user/project đang chọn), downtime, hoạt động cần drain, packs bị chặn, backup scope/retention, security verification, giới hạn rollback. Confirm explicit; double click/two tabs không tạo operation thứ hai.
- Progress panel theo operation id: download/verify/drain/backup/restart/validate/result từ journal projection; không dùng quest status. Khi SSE mất trong expected restart: “Daemon restarting; reconnecting”, backoff có jitter/deadline, giữ id local cho reconnect, không lưu secret. Reconnect đọc operation snapshot trước khi kết luận; wrong boot/version trả cảnh báo chứ không coi health OK là success.
- Session còn hợp lệ với token cũ được reuse; 401 → login UI, không retry write vô hạn. Chỉ reload assets sau confirmed target build/committed hoặc rollback về build cũ; cảnh báo draft chưa lưu trước apply. Sau reconnect invalidate query families cần thiết một lần, không remount/refetch cả app mỗi tick.
- Bounded UI: shared query cho version/banner/Settings; check TTL thay vì poll GitHub; một progress stream, batch bursts, tối đa 200 log rows render và paging history/search projections an toàn. Test fixture 10.000 events và hàng trăm pack, giữ freshness/page-find theo `docs/insights/bounded-ui-work.md:20-47,64-68,93-98`.
- Desktop phase 1: Settings/check vẫn hoạt động, apply báo “Update the desktop app” với link asset chính thức đúng platform; quit app rồi thay package thủ công. Không dùng standalone tarball thay sidecar. Desktop attach tới standalone daemon có thể quản lý daemon đó nếu provenance cho phép, nhưng hiển thị rõ shell version ≠ daemon version và không nói shell đã được nâng.
- Phase sau riêng: Tauri updater signed artifacts/plugin, app-owner orchestration + app relaunch + DB snapshot/maintenance protocol; Linux deb dùng package manager, AppImage cần kiểm quyền và packaging. Không sửa app bundle hoặc sudo qua daemon HTTP. Version-ordering RC1 Debian phải giữ hướng dẫn transition (`docs/setup.md:285`, `CHANGELOG.md:39-41`).

## 4. Phân lớp và file dự kiến

- `server/src/upgrade/{identity,releases,metadata,compatibility,installation,inspection,coordinator,journal,backup,swap,worker}.ts` chia nhỏ theo trách nhiệm, sibling tests. Tránh manager khổng lồ; mỗi file <500 dòng, hàm ≤80 dòng/4 tham số/complexity 15. Runtime paths/config do server env modules cấp, không đọc `process.env` rải rác.
- `server/src/boot/{main,daemon,assets}.ts` và entry dispatcher mới: maintenance/worker handoff/ownership/readiness. Server export entrypoint có chủ đích, không tạo barrel nội bộ. `scripts/embed-assets.ts`, `build-binary.ts` nhúng worker dispatcher đúng layering.
- `server/src/app/{automation-service,quest-service,requests,jobs}.ts` và ingress routes: maintenance barrier/counts/idle/resume; triển khai gate chung thay vì quên một ingress. Không đẩy release/GitHub/install logic vào core.
- `core/src/store/` chỉ thêm primitive backup/metadata/lock-state generic khi thực sự cần; không SQL ngoài store. Không tạo DB upgrade-operation tables nếu journal server đã đủ. Không sửa migration lịch sử; nếu thật sự cần schema mới thì append migration với SQL ở store và test. SDK chỉ thêm generic contracts nếu có consumer thật, không imports ngược/lẫn git terms.
- `http/routes-upgrade.ts`, `http/app.ts`, `http/routes-system.ts`: typed endpoints, readiness/auth. `@arise/client` chỉ import sdk và type `AppType`; CLI/dashboard types suy từ API, không copy server implementation.
- `cli/src/{main,api,upgrade-command,upgrade-format}.ts`: HTTP/format/confirmation/reconnect only. `dashboard/src/{api,sse}.ts`, `pages/Settings.tsx`, app shell/sidebar footer hoặc About/menu responsive, `components/settings/AriseSection.tsx`, `components/upgrade/*`, hook/model thuần cho version/reconnect/progress.
- `scripts/upgrade-manifest.ts`, signature/inventory tests, `.github/workflows/release.yml`, release config/notes scripts và docs. YAML chỉ orchestration/config, metadata tính bởi script.
- Desktop phase 1 không thêm phụ thuộc arise vào shell; phase sau Rust vẫn chỉ HTTP và gate `desktop:check`.

## 5. Chia PR theo thứ tự, files/tests/acceptance

### PR A — identity và release metadata có chữ ký

- Files: server `upgrade/identity.ts`, `metadata.ts`, `http/routes-system.ts`; `scripts/upgrade-manifest.ts`, release workflow/config, release tag tests, build/embed metadata. Bổ sung `GET /api/version`.
- Tests: root/package/build/manifest identity khớp; schema/API/config tách biệt; signature đúng/sai/key không biết/metadata tamper; asset inventory thiếu; stable/RC; route auth; output local `arise version` không đổi.
- Acceptance: offline đọc current đúng qua `GET /api/version` dù thiếu GitHub token hoặc catalog; identity endpoint ship độc lập trước apply để PR F1 dùng ngay. Metadata sinh deterministic từ build, không dựa latest main; releases chưa ký không thể apply; khóa ký được quản lý ngoài repo. Gate signing phải có trước PR apply, không hoãn thành “hardening”.

### PR B — catalog, compatibility, inspect và check/dry-run API

- Files: server `releases.ts`, `installation.ts`, `compatibility.ts`, `inspection.ts`, `routes-upgrade.ts`, env modules; cli API types.
- Tests: fake release server/transport fixtures cho private auth, 401/403/404/429, offline/timeouts/ETag/cache, draft/stable/RC/semver order, unavailable Linux asset, bad redirect/URL, size cap; pack range so API không so product, all scopes/drift; unsupported source/desktop/symlink/provenance. Assert capability reason/manual steps để UI vẫn hiển thị “Upgrade” cho source/desktop mà không gửi apply.
- Acceptance: check/preview không stage/backup/stop/mutate config; unknown không thành up-to-date; inspection pin digest, no arbitrary URL/path; dry-run không tạo durable operation. API có machine codes và auth đúng; `canApply:false` không chặn đọc current version/check/preview và trả được giải thích/manual guidance.

### PR C — maintenance barrier, singleton và drain có thể hủy

- Files: boot identity/home lock/pidfile integration; app automation/quest service/jobs/requests; webhooks/channels/cron/watches/modules/outbox ingress; tests tại các lớp liên quan.
- Tests: request tới cùng lúc barrier; active script/agent/shell/job/outbox/hook/cron, long wait/retry/human approval, timers/watchdog không claim thêm; drain deadline abort khôi phục intake; STOP ban đầu giữ nguyên; singleton startup race và PID tái sử dụng.
- Acceptance: chứng minh không còn writer/producer trước backup; không force-kill work; không mất webhook đã ACK; không lặp side-effect khi resume. Sửa timeout 5s/10s bằng test tái hiện, không chỉ tăng hằng số. Maintenance candidate không auto-recover.

### PR D — backup, atomic swap, worker/journal và rollback

- Files: server `backup.ts`, `swap.ts`, `worker.ts`, `journal.ts`, `coordinator.ts`; boot dispatcher/main/daemon; generic store snapshot APIs nếu cần; compiled entry scripts/tests.
- Tests: temporary fake home/install cùng filesystem, tuyệt đối không home thật; DB WAL + OpenCode fixture + config/env/locks snapshot, failed backup/disk full/perms/EXDEV/tar traversal; kill injected tại mọi checkpoint, worker chết, machine-restart simulation, two homes/one executable; partial migrations, newer schema, old health fail; stale WAL restore; assets prune rồi old binary extract.
- Acceptance: swap chỉ sau snapshot complete + writer exit; failure trước commit restore được old binary/data và health; lỗi rollback fail closed, giữ evidence. Không tự restore khi đã nhận việc sau commit. Worker vẫn sống khi CLI/browser/daemon cũ biến mất. Fault matrix là gate, không chỉ happy path.

### PR E — apply/progress HTTP và CLI

- Files: routes-upgrade/app, `cli/src/upgrade-command.ts`, `upgrade-format.ts`, api/main; client event parser chỉ mở rộng nếu cần.
- Tests: 202-before-shutdown ACK, idempotency sau mất response, stale inspection, cancel boundary, two callers, bearer/session/Origin/Host/SSE auth; CLI check/--dry-run/--json/--to/channel/--yes/no-tty, wrong local CLI vs daemon identity, daemon down/old endpoint, progress disconnect/reconnect/timeout/rollback.
- Acceptance: CLI chỉ HTTP; stdout JSON parse được và exit codes đúng; resume operation sau restart không tạo apply mới; public health không leak version/operation. CLI và nút UI dùng chung inspect/confirm/apply/progress contract, không có UI-only apply bypass. Disabled apply policy không thể vượt qua bằng route khác.

### PR F — dashboard Settings/banner/review/progress

- **PR F1 — version display, ship ngay sau PR A:** Files: api/version query/hook, Settings/AriseSection, app shell/sidebar footer hoặc About/menu responsive. Tests: version đúng ở Settings và vị trí luôn dễ truy cập trên desktop/mobile, dùng chung query, GitHub offline/token missing không mất current version, daemon disconnect hiện last-known/stale và chưa có data hiện unavailable. Acceptance: người dùng xem được current daemon version trước khi apply được triển khai; không hiển thị latest/local CLI thay current, không phụ thuộc PR B–E.
- **PR F2 — check/review/progress, sau PR B và E:** Files: mở rộng AriseSection, UpgradeBanner/UpgradeReview/UpgradeProgress/ManualUpgrade panel, model/hook, api/sse, page-find integration.
- Tests F2: nút “Check for updates” gọi check nhưng không apply; nút “Upgrade” đi review → confirm → progress → reload đúng build; check offline/stale/auth/rate-limit, update available/unavailable, unsupported desktop/source vẫn có nút mở lý do/manual steps và không gọi apply, blockers, double submit/multi-tab, SSE replay gap, expected downtime/wrong version/401/timeout/rollback, unsaved draft; burst 10.000 events, bounded rendering và cleanup subscription.
- Acceptance F2: current version luôn có ở Settings và app shell; có cả hai nút “Check for updates” và “Upgrade”, không giấu upgrade khi unsupported. Reviewer thấy target/destination/backup/rollback limits trước confirm; mất kết nối không hiển thị failed sớm; target committed mới reload assets và refresh current version; no bearer/browser secret; check Arise không trigger pack update. Không phụ thuộc plan 03 đã merge; nếu Extensions đã có thì chỉ thêm link hỗ trợ, không đổi ownership.

### PR G — regression end-to-end, docs và release bootstrap

- Files: `tests/upgrade*.test.ts`, fixture release catalog/artifacts có signing test keys, binary smoke extension; `docs/setup.md`, `docs/api.md`, `docs/recovery.md`, `docs/desktop.md`, `docs/release-checklist.md`, `CHANGELOG.md`.
- Tests: compiled old fixture → new fixture bằng fake release server trong CI isolated home/ports; fake scripts/agents, không network install/real provider. Upgrade success, migration failure restore, process death/relaunch, dashboard reconnect, wrong build on port, missing private auth, Linux asset unavailable. Native Darwin/Linux acceptance theo actual inventory, không coi cross-compile là native pass.
- Acceptance: hướng dẫn source/standalone/desktop/package-manager riêng; sửa docs session-vs-restart và stable-vs-RC ví dụ; runbook preserve failed DB/WAL, recovery-required, retention và post-commit no-auto-restore. Release bootstrap/first signed target documented. Không claim live-agent recovery/GUI/native platforms đã test nếu chỉ fixtures.

Thứ tự: A → B; F1 chỉ phụ thuộc identity endpoint của A và có thể ship trước apply; C có thể phát triển sau khi contracts A ổn; D phụ thuộc A,C; E phụ thuộc B,D; F2 phụ thuộc B,E và dùng version display của F1; G chốt exact revision. Ước lượng 12–18 ngày công cho standalone an toàn, chưa gồm signing infrastructure hoặc Tauri updater; không ghép toàn bộ thành một PR.

## 6. Gate kiểm chứng

- Mỗi PR chạy `bun run check:fast`, tests hồi quy đúng behavior và `bun run denylist` trước commit; không tắt rule hay hạ coverage. Core/sdk changed lines ≥90%, phần khác ≥70%, file/hàm/layering theo AGENTS. Mọi test có `expect`; bug fix có test fail trên hành vi cũ.
- Full `bun run check` trên exact revision ở CI trước merge, giữ toàn bộ tests/floors; `bun run desktop:check` nếu đổi Rust/shell. Fake release server chỉ serve fixture local, test signing key riêng, transport injected; không dùng repo credentials hoặc mạng production.
- Matrix bắt buộc: before/after download, lock, drain, snapshot complete, rename, từng migration, candidate readiness, commit decision/enable-work và rollback. Assert dữ liệu/lock/binary/automation ownership, không chỉ thông báo thành công.
- Bản kế hoạch này chưa chạy test runtime, release/signature checks hay GUI. Review độc lập/human review về crash-consistency và signing trước PR D được coi là điều kiện triển khai, không phải kết quả đã có.

## 7. Rủi ro và phần chưa xác minh

1. Automatic rollback sau khi candidate recover có thể lặp script/external effects hoặc mất data. Maintenance-before-recovery và ranh giới commit là bắt buộc; không quảng cáo rollback vô điều kiện.
2. Server current shutdown có timeout khác nhau và pidfile bị gỡ trước drain; cần singleton/writer lock thật. Chưa chứng minh mọi producer/child process đều quiesce đúng, đặc biệt module service và private OpenCode.
3. Chưa biết thực tế người dùng cài path nào, symlink/package manager/service nào, foreground terminal/environment nào; capability unknown phải block apply. Restart standalone sau handoff cần log destination bền thay vì phụ thuộc pipe terminal.
4. Snapshot whole home có thể rất lớn, chứa secrets và external symlink; cần estimate quota/retention và manifest exclusions rõ. Không thay snapshot đầy đủ bằng automatic migration backup rồi gọi đó là whole-home backup.
5. Multi-home cùng binary và external supervisor có thể restart process giữa swap/restore. Lock scope kép và explicit manager detection cần fault tests; unknown supervisor không được hỗ trợ apply đợt đầu.
6. Signed manifest/key distribution chưa có; private repo credentials cũng chưa có contract dành riêng upgrade. Đây là blocker apply, không phải đã được giải quyết bởi SHA256SUMS.
7. Metadata schema/protocol cần tương thích updater cũ; nếu target yêu cầu protocol mới thì phải hướng dẫn intermediate version/manual, không tự chạy candidate không được kiểm.
8. API-auth doc đang lệch source; revocation map hiện in-memory nên không mở rộng hứa hẹn bảo mật session. Không thay đổi semantics auth/revocation trong cùng feature nếu chưa có review riêng.
9. Pack `arise` range hiện là API gate, không phát hiện mọi thay đổi builtins/product. Cần validation delta và tests; compatibility preflight không đảm bảo mọi script tùy biến sẽ chạy đúng.
10. Release artifact/publication và acceptance thực tế chưa truy cập/xác nhận; giữ inventory từ release API và signed manifest, không hard-code mọi platform đều tải được.

## 8. Quyết định cần người dùng chốt

Các lựa chọn dưới đây được giữ để truy vết đề xuất ban đầu; người dùng đã chọn toàn bộ khuyến nghị. Mục “Quyết định đã chốt” cuối tài liệu là quyết định hiện hành, không còn chờ xác nhận các lựa chọn này.

1. **Phạm vi apply đợt đầu:** standalone user-owned binary hay cả source/desktop/services? Khuyến nghị standalone; các loại khác check/dry-run/manual. Tauri updater là dự án tiếp theo, không sửa sidecar tại chỗ.
2. **Trust release:** bắt buộc signed manifest hay chấp nhận checksum-only private preview? Khuyến nghị bắt buộc chữ ký trước apply, không có `--insecure`; chấp nhận bootstrap/manual cho release cũ.
3. **Credential private GitHub:** dedicated read-only token từ env/secrets hay tái sử dụng `gh`? Khuyến nghị token riêng phía daemon, scope repository/read-only; không mặc định token tích hợp khác. Cần tên env/config và hướng dẫn rotation; không expose credential qua API.
4. **Channel mặc định:** stable cho mọi installation hay RC tiếp tục RC? Khuyến nghị stable, RC chỉ opt-in per operation; không auto-switch channel vì current là RC. Nếu muốn preference, lưu server-owned setting ngoài source tree, không YAML chứa kết quả version check.
5. **Busy workloads:** chờ drain bao lâu và có force không? Khuyến nghị 5 phút configurable bởi operator, abort/resume nếu hết hạn, không force ở đợt đầu; durable waits không chặn.
6. **Backup scope/retention:** whole home trừ regenerable/transient hay snapshot nhỏ? Khuyến nghị whole home theo inventory nêu trên, giữ tối thiểu hai upgrade snapshots hoàn chỉnh + bản rollback đang active, thêm quota không được xóa snapshot đang cần phục hồi; disk không đủ thì block. External repos/workdirs cần backup riêng và UI cảnh báo.
7. **Rollback boundary:** có muốn auto-restore sau khi nhận việc mới không? Khuyến nghị **không**; tự rollback chỉ trước commit/enable-work. Sau commit lỗi thì maintenance + hướng dẫn phục hồi có xác nhận mất dữ liệu.
8. **Downgrade:** cho phép `--to` thấp hơn ngay hay chỉ manual restore? Khuyến nghị block downgrade public ở phiên bản đầu; không bỏ newer-schema guard.
9. **Pack blockers:** auto-disable pack không tương thích hay chặn? Khuyến nghị chặn active packs ở mọi registered scope, warning disabled/invalid; người dùng tự giải quyết, không auto-update pack.
10. **Remote API apply và daemon offline:** có cho remote operator upgrade/CLI tự bootstrap không? Khuyến nghị apply server-policy opt-in trên exposed hosts, daemon phải đang chạy và có endpoint; offline/old daemon dùng manual bootstrap. Đây là hệ quả cố ý của CLI HTTP-only, không là missing local self-update fallback.
11. **Product-version requirement của pack:** đổi `arise` range sang product hay thêm field mới? Khuyến nghị giữ API semantics trong feature này, mở proposal field riêng nếu thật sự cần; không phá pack cũ.
12. **Mức kiểm tra trước enable-work:** chỉ DB/version hay cả registry/static/pack delta? Khuyến nghị kiểm đầy đủ local như mục 3.5, không gọi provider/network workflow; readiness tối đa 60 giây configurable, health window sau commit 30 giây chỉ quan sát, không tự restore data.

## Quyết định đã chốt

Người dùng đã chọn toàn bộ phương án khuyến nghị ở mục 8. Các quyết định sau là yêu cầu triển khai và tiêu chí nghiệm thu, không còn là câu hỏi mở:

1. **Phạm vi:** apply chỉ cho standalone user-owned binary đủ capability. Source, desktop sidecar, externally-managed và unknown chỉ check/dry-run/manual; không sửa sidecar tại chỗ.
2. **Trust release:** signed manifest bắt buộc trước apply; không có `--insecure`, không fallback checksum-only. Release cũ cần bootstrap/manual.
3. **Private GitHub:** dedicated read-only repository token do operator cấu hình phía daemon qua env/secrets; không tự dùng `gh`, token tích hợp khác hay API bearer; không expose credential qua API/UI/log. Tên env cụ thể và runbook rotation là chi tiết triển khai của PR B.
4. **Channel:** stable mặc định, RC chỉ opt-in theo operation; current RC không tự chuyển default sang prerelease.
5. **Drain:** mặc định 5 phút, operator cấu hình được; timeout thì abort trước swap và resume trạng thái cũ. Không force; durable waits không chặn.
6. **Backup:** whole-home snapshot theo included/excluded inventory ở mục 3.5, giữ tối thiểu hai snapshot upgrade hoàn chỉnh **cộng snapshot đang bảo vệ operation/rollback active**; không prune snapshot cần phục hồi. Thiếu dung lượng thì block, không bỏ backup; external repos/workdirs có cảnh báo backup riêng.
7. **Rollback:** tự động chỉ trước commit/enable-work. Sau khi nhận việc mới không tự restore data; chuyển maintenance và hướng dẫn recovery với xác nhận mất dữ liệu.
8. **Downgrade:** block public downgrade và giữ newer-schema guard; recovery transaction chưa commit là ngoại lệ nội bộ, không là tính năng downgrade.
9. **Packs:** active pack không tương thích ở bất kỳ registered scope nào chặn upgrade; disabled/invalid là warning. Không tự update/disable/remove pack.
10. **Remote/offline:** apply trên exposed hosts cần server-policy opt-in; daemon phải đang chạy và có endpoint. Daemon offline/quá cũ dùng manual bootstrap; CLI vẫn HTTP-only.
11. **Pack range:** giữ `arise` là API-version range, không đổi sang product-version range. Product requirement mới nếu cần là proposal riêng.
12. **Readiness:** kiểm đầy đủ local DB/version/schema, registry/static/pack delta; không chạy provider/network workflow. Readiness tối đa mặc định 60 giây, operator cấu hình được; health window sau commit 30 giây chỉ quan sát, không tự restore data.
13. **UI bắt buộc:** luôn có current Arise daemon version trong Settings và vị trí dễ thấy như sidebar footer/About responsive, kể cả chưa có release mới hay chưa hỗ trợ apply. Ship version display từ PR F1 sau endpoint PR A, không đợi apply.
14. **Nút UI bắt buộc:** có “Check for updates” và “Upgrade”; cùng flow review → confirm → progress → reload với API dùng bởi CLI. Với source/desktop hoặc capability không hỗ trợ, không giấu “Upgrade”: bấm mở lý do và manual steps đúng loại cài đặt, tuyệt đối không gọi apply. Khi disconnected giữ last-known version có nhãn stale; không có data thì hiện unavailable rõ ràng.
