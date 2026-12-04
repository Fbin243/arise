#!/usr/bin/env bash
set -euo pipefail

artifact=$1
triple=$2
bundle="packages/desktop/src-tauri/target/$triple/release/bundle"

record() {
  git rev-parse HEAD
  shasum -a 256 -- "$@"
}

sidecar_smoke() {
  test -x "$1"
  "$1" version
  bun run binary:smoke --no-build --binary="$1" --idle=5
}

case "$artifact" in
  linux-cli)
    record dist/arise-linux-x64
    bun run binary:smoke --no-build --binary=dist/arise-linux-x64 --idle=60
    ;;
  intel-dmg)
    set -- "$bundle"/dmg/*.dmg
    test "$#" = 1
    test -f "$1"
    record "$1"
    bun scripts/size-budget.ts 150 "$1"
    mount=$(mktemp -d "$RUNNER_TEMP/arise-dmg.XXXXXX")
    trap 'rmdir "$mount"' EXIT
    hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$1"
    trap 'hdiutil detach "$mount" -force; rmdir "$mount"' EXIT
    sidecar_smoke "$mount/Arise.app/Contents/MacOS/arise"
    ;;
  linux-appimage)
    set -- "$bundle"/appimage/*.AppImage
    test "$#" = 1
    test -f "$1"
    record "$1"
    bun scripts/size-budget.ts 150 "$1"
    appimage="$PWD/$1"
    chmod +x "$appimage"
    extract=$(mktemp -d "$RUNNER_TEMP/arise-appimage.XXXXXX")
    trap 'rm -rf "$extract"' EXIT
    (cd "$extract" && "$appimage" --appimage-extract >/dev/null)
    sidecar_smoke "$extract/squashfs-root/usr/bin/arise"
    ;;
  *) exit 2 ;;
esac
